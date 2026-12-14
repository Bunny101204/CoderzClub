package com.coderzclub.service;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.data.redis.core.script.DefaultRedisScript;
import org.springframework.stereotype.Service;
import org.springframework.util.StringUtils;

import com.coderzclub.model.User;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.HexFormat;
import java.util.List;
import java.util.Locale;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicInteger;

/**
 * Atomic login attempt throttling by hashed account identity and client IP.
 * Defaults favor campus NAT (generous IP budget) with tighter per-account caps.
 * Redis failures follow {@code redis-fail-open} (default true) so auth stays available
 * while in-process concurrency gating still protects CPU. The fail-closed local
 * table is capped and expired entries are removed.
 */
@Service
public class LoginRateLimiter {
    private static final Logger log = LoggerFactory.getLogger(LoginRateLimiter.class);

    private static final String LUA = """
        local accountKey = KEYS[1]
        local ipKey = KEYS[2]
        local accountMax = tonumber(ARGV[1])
        local accountTtl = tonumber(ARGV[2])
        local ipMax = tonumber(ARGV[3])
        local ipTtl = tonumber(ARGV[4])
        local accountCount = redis.call('INCR', accountKey)
        -- Set a TTL only when the key has none. Never refresh a live TTL, so
        -- repeated denials cannot slide the lockout window forward.
        if redis.call('TTL', accountKey) < 0 then
          redis.call('EXPIRE', accountKey, accountTtl)
        end
        local ipCount = redis.call('INCR', ipKey)
        if redis.call('TTL', ipKey) < 0 then
          redis.call('EXPIRE', ipKey, ipTtl)
        end
        if accountCount > accountMax then
          local ttl = redis.call('TTL', accountKey)
          if ttl < 1 then ttl = accountTtl end
          return {0, ttl, accountCount, ipCount}
        end
        if ipCount > ipMax then
          local ttl = redis.call('TTL', ipKey)
          if ttl < 1 then ttl = ipTtl end
          return {0, ttl, accountCount, ipCount}
        end
        return {1, 0, accountCount, ipCount}
        """;

    private final boolean enabled;
    private final boolean redisFailOpen;
    private final int accountMaxAttempts;
    private final int accountWindowSeconds;
    private final int ipMaxAttempts;
    private final int ipWindowSeconds;
    private final StringRedisTemplate redis;
    private final DefaultRedisScript<List> script;
    private final int maxLocalWindows;
    private final ConcurrentHashMap<String, LocalWindow> localWindows = new ConcurrentHashMap<>();

    /** Cap for the process-local fallback so a Redis outage cannot grow without bound. */
    static final int MAX_LOCAL_WINDOWS = 8192;

    @Autowired
    public LoginRateLimiter(
        @Autowired(required = false) StringRedisTemplate redis,
        @Value("${app.login.rate-limit.enabled:true}") boolean enabled,
        @Value("${app.login.rate-limit.redis-fail-open:true}") boolean redisFailOpen,
        @Value("${app.login.rate-limit.account-max-attempts:20}") int accountMaxAttempts,
        @Value("${app.login.rate-limit.account-window-seconds:300}") int accountWindowSeconds,
        @Value("${app.login.rate-limit.ip-max-attempts:2000}") int ipMaxAttempts,
        @Value("${app.login.rate-limit.ip-window-seconds:300}") int ipWindowSeconds
    ) {
        this(
            redis,
            enabled,
            redisFailOpen,
            Math.max(1, accountMaxAttempts),
            Math.max(30, accountWindowSeconds),
            Math.max(1, ipMaxAttempts),
            Math.max(30, ipWindowSeconds),
            MAX_LOCAL_WINDOWS
        );
    }

    LoginRateLimiter(
        StringRedisTemplate redis,
        boolean enabled,
        boolean redisFailOpen,
        int accountMaxAttempts,
        int accountWindowSeconds,
        int ipMaxAttempts,
        int ipWindowSeconds,
        int maxLocalWindows
    ) {
        this.redis = redis;
        this.enabled = enabled;
        this.redisFailOpen = redisFailOpen;
        this.accountMaxAttempts = Math.max(1, accountMaxAttempts);
        this.accountWindowSeconds = Math.max(1, accountWindowSeconds);
        this.ipMaxAttempts = Math.max(1, ipMaxAttempts);
        this.ipWindowSeconds = Math.max(1, ipWindowSeconds);
        this.maxLocalWindows = Math.max(2, maxLocalWindows);
        this.script = new DefaultRedisScript<>();
        this.script.setScriptText(LUA);
        this.script.setResultType(List.class);
    }

    /**
     * Known accounts share one Redis key derived only from the account id.
     * Unknown submissions use a different key prefix, so a caller cannot
     * choose the known-account namespace by typing {@code uid:<id>}.
     */
    public static String accountRedisKey(User user, String submitted) {
        if (user != null && StringUtils.hasText(user.getId())) {
            return "login:rl:acct:uid:" + hashIdentity(user.getId());
        }
        return "login:rl:acct:sub:" + hashIdentity(submitted);
    }

    public Decision check(String clientIp, String submitted) {
        return check(clientIp, null, submitted);
    }

    public Decision check(String clientIp, User user, String submitted) {
        if (!enabled) {
            return Decision.allow();
        }
        String accountKey = accountRedisKey(user, submitted);
        String ipKey = "login:rl:ip:" + normalizeIp(clientIp);

        if (redis == null) {
            // Without Redis: fail-open leaves CPU protection to LoginConcurrencyGate;
            // fail-closed uses process-local windows (single-node degraded mode / tests).
            return redisFailOpen ? Decision.allow() : fallbackLocal(accountKey, ipKey);
        }
        try {
            @SuppressWarnings("unchecked")
            List<Object> result = redis.execute(
                script,
                List.of(accountKey, ipKey),
                String.valueOf(accountMaxAttempts),
                String.valueOf(accountWindowSeconds),
                String.valueOf(ipMaxAttempts),
                String.valueOf(ipWindowSeconds)
            );
            if (result == null || result.isEmpty()) {
                return redisFailOpen ? Decision.allow() : fallbackLocal(accountKey, ipKey);
            }
            long allowed = ((Number) result.get(0)).longValue();
            if (allowed == 1L) {
                return Decision.allow();
            }
            long retryAfter = result.size() > 1
                ? Math.max(1L, ((Number) result.get(1)).longValue())
                : accountWindowSeconds;
            return Decision.deny(retryAfter);
        } catch (Exception ex) {
            log.warn("Login rate-limit Redis unavailable; using fail-open={} path", redisFailOpen);
            return redisFailOpen ? Decision.allow() : fallbackLocal(accountKey, ipKey);
        }
    }

    private Decision fallbackLocal(String accountKey, String ipKey) {
        synchronized (localWindows) {
            long now = System.currentTimeMillis();
            evictExpired(now);
            boolean accountOk = allowLocalLocked(accountKey, now, accountMaxAttempts, accountWindowSeconds * 1000L);
            boolean ipOk = allowLocalLocked(ipKey, now, ipMaxAttempts, ipWindowSeconds * 1000L);
            if (!accountOk || !ipOk) {
                return Decision.deny(Math.max(1, accountWindowSeconds / 10));
            }
            return Decision.allow();
        }
    }

    /**
     * Drop expired windows. When the table is still full, new keys are rejected
     * instead of evicting live counters or growing the map.
     */
    void evictExpired(long now) {
        localWindows.entrySet().removeIf(entry -> now >= entry.getValue().expiresAtMs);
    }

    int localWindowCount() {
        return localWindows.size();
    }

    /** Expiry of a process-local window, or null when that key is absent. */
    Long localWindowExpiry(String key) {
        synchronized (localWindows) {
            LocalWindow window = localWindows.get(key);
            return window == null ? null : window.expiresAtMs;
        }
    }

    private boolean allowLocalLocked(String key, long now, int max, long windowMs) {
        LocalWindow current = localWindows.get(key);
        if (current == null || now >= current.expiresAtMs) {
            localWindows.remove(key);
            if (localWindows.size() >= maxLocalWindows) {
                return false;
            }
            localWindows.put(key, new LocalWindow(now + windowMs));
            return true;
        }
        return current.count.incrementAndGet() <= max;
    }

    static String hashIdentity(String usernameOrEmail) {
        String normalized = usernameOrEmail == null ? "" : usernameOrEmail.trim().toLowerCase(Locale.ROOT);
        if (normalized.isEmpty()) {
            normalized = "anonymous";
        }
        try {
            MessageDigest digest = MessageDigest.getInstance("SHA-256");
            byte[] hashed = digest.digest(normalized.getBytes(StandardCharsets.UTF_8));
            return HexFormat.of().formatHex(hashed);
        } catch (NoSuchAlgorithmException e) {
            return Integer.toHexString(normalized.hashCode());
        }
    }

    private static String normalizeIp(String clientIp) {
        if (!StringUtils.hasText(clientIp)) {
            return "unknown";
        }
        return clientIp.trim();
    }

    public record Decision(boolean allowed, long retryAfterSeconds) {
        public static Decision allow() {
            return new Decision(true, 0);
        }

        public static Decision deny(long retryAfterSeconds) {
            return new Decision(false, Math.max(1L, retryAfterSeconds));
        }
    }

    private static final class LocalWindow {
        private final long expiresAtMs;
        private final AtomicInteger count = new AtomicInteger(1);

        private LocalWindow(long expiresAtMs) {
            this.expiresAtMs = expiresAtMs;
        }
    }
}
