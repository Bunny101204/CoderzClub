package com.coderzclub.service;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.data.redis.core.script.DefaultRedisScript;
import org.springframework.stereotype.Service;
import org.springframework.util.StringUtils;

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
 * while in-process concurrency gating still protects CPU.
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
        if accountCount == 1 then
          redis.call('EXPIRE', accountKey, accountTtl)
        end
        local ipCount = redis.call('INCR', ipKey)
        if ipCount == 1 then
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
    private final ConcurrentHashMap<String, LocalWindow> localWindows = new ConcurrentHashMap<>();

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
        this.redis = redis;
        this.enabled = enabled;
        this.redisFailOpen = redisFailOpen;
        this.accountMaxAttempts = Math.max(1, accountMaxAttempts);
        this.accountWindowSeconds = Math.max(30, accountWindowSeconds);
        this.ipMaxAttempts = Math.max(1, ipMaxAttempts);
        this.ipWindowSeconds = Math.max(30, ipWindowSeconds);
        this.script = new DefaultRedisScript<>();
        this.script.setScriptText(LUA);
        this.script.setResultType(List.class);
    }

    public Decision check(String clientIp, String usernameOrEmail) {
        if (!enabled) {
            return Decision.allow();
        }
        String accountKey = "login:rl:acct:" + hashIdentity(usernameOrEmail);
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
        long now = System.currentTimeMillis();
        if (!allowLocal(accountKey, now, accountMaxAttempts, accountWindowSeconds * 1000L)
            || !allowLocal(ipKey, now, ipMaxAttempts, ipWindowSeconds * 1000L)) {
            return Decision.deny(Math.max(1, accountWindowSeconds / 10));
        }
        return Decision.allow();
    }

    private boolean allowLocal(String key, long now, int max, long windowMs) {
        LocalWindow window = localWindows.compute(key, (ignored, existing) -> {
            if (existing == null || now - existing.startedAtMs >= windowMs) {
                return new LocalWindow(now);
            }
            existing.count.incrementAndGet();
            return existing;
        });
        return window.count.get() <= max;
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
        private final long startedAtMs;
        private final AtomicInteger count = new AtomicInteger(1);

        private LocalWindow(long startedAtMs) {
            this.startedAtMs = startedAtMs;
        }
    }
}
