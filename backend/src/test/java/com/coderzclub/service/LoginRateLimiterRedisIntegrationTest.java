package com.coderzclub.service;

import com.coderzclub.model.User;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.data.redis.connection.lettuce.LettuceConnectionFactory;
import org.springframework.data.redis.core.StringRedisTemplate;

import java.util.UUID;
import java.util.concurrent.TimeUnit;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

/**
 * Talks to the local Redis from CI or the isolated dev container on 127.0.0.1:6379.
 * Keys are unique and deleted afterward.
 */
class LoginRateLimiterRedisIntegrationTest {

    private LettuceConnectionFactory factory;
    private StringRedisTemplate redis;

    @BeforeEach
    void connect() {
        factory = new LettuceConnectionFactory("127.0.0.1", 6379);
        factory.afterPropertiesSet();
        redis = new StringRedisTemplate(factory);
        redis.afterPropertiesSet();
    }

    @AfterEach
    void close() {
        if (factory != null) {
            factory.destroy();
        }
    }

    @Test
    void knownAccountBudgetIsSharedAndIsolatedFromUnknownUidStrings() {
        String ip = "203.0.113." + (20 + Math.floorMod(UUID.randomUUID().hashCode(), 200));
        User user = new User();
        user.setId("507f1f77bcf86cd799439011");
        String spoof = "uid:" + user.getId();
        LoginRateLimiter limiter = new LoginRateLimiter(redis, true, false, 2, 60, 50, 60, 64);
        try {
            assertTrue(limiter.check(ip, null, spoof).allowed());
            assertTrue(limiter.check(ip, null, spoof).allowed());
            assertFalse(limiter.check(ip, null, spoof).allowed());

            assertTrue(limiter.check(ip, user, "alice").allowed());
            assertTrue(limiter.check(ip, user, "alice@school.edu").allowed());
            assertFalse(limiter.check(ip, user, "alice").allowed());

            assertNotEquals(
                LoginRateLimiter.accountRedisKey(user, "alice"),
                LoginRateLimiter.accountRedisKey(null, spoof)
            );
        } finally {
            redis.delete(LoginRateLimiter.accountRedisKey(null, spoof));
            redis.delete(LoginRateLimiter.accountRedisKey(user, "alice"));
            redis.delete("login:rl:ip:" + ip);
        }
    }

    @Test
    void repeatedDenialsDoNotRefreshTheRedisWindow() throws Exception {
        String ip = "198.51.100." + (10 + Math.floorMod(UUID.randomUUID().hashCode(), 200));
        String name = "ttl-" + UUID.randomUUID();
        LoginRateLimiter limiter = new LoginRateLimiter(redis, true, false, 1, 60, 50, 60, 64);
        String accountKey = LoginRateLimiter.accountRedisKey(null, name);
        try {
            assertTrue(limiter.check(ip, name).allowed());
            Long ttlBefore = redis.getExpire(accountKey, TimeUnit.SECONDS);
            assertNotNull(ttlBefore);
            assertTrue(ttlBefore > 1 && ttlBefore <= 60);
            Thread.sleep(1100L);
            assertFalse(limiter.check(ip, name).allowed());
            assertFalse(limiter.check(ip, name).allowed());
            Long ttlAfter = redis.getExpire(accountKey, TimeUnit.SECONDS);
            assertNotNull(ttlAfter);
            assertTrue(ttlAfter < ttlBefore, "ttl refreshed: before=" + ttlBefore + " after=" + ttlAfter);
            assertEquals(3L, redis.opsForValue().get(accountKey) == null
                ? -1L
                : Long.parseLong(redis.opsForValue().get(accountKey)));
        } finally {
            redis.delete(accountKey);
            redis.delete("login:rl:ip:" + ip);
        }
    }
}
