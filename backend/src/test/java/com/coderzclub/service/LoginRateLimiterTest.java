package com.coderzclub.service;

import com.coderzclub.model.User;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

class LoginRateLimiterTest {

    @Test
    void redisAbsentFailOpenAllowsTraffic() {
        LoginRateLimiter limiter = new LoginRateLimiter(
            null, true, true, 2, 60, 300, 60
        );
        for (int i = 0; i < 20; i++) {
            assertTrue(limiter.check("10.0.0.1", "student" + i).allowed());
        }
    }

    @Test
    void localFailClosedEnforcesAccountCapWithoutBlockingSharedIpNeighbors() {
        LoginRateLimiter limiter = new LoginRateLimiter(
            null, true, false, 3, 300, 1500, 300
        );
        String campusIp = "203.0.113.50";
        assertTrue(limiter.check(campusIp, "alice").allowed());
        assertTrue(limiter.check(campusIp, "alice").allowed());
        assertTrue(limiter.check(campusIp, "alice").allowed());
        LoginRateLimiter.Decision denied = limiter.check(campusIp, "alice");
        assertFalse(denied.allowed());
        assertTrue(denied.retryAfterSeconds() >= 1);

        // 200 distinct accounts behind the same NAT stay allowed under the campus IP budget.
        for (int i = 0; i < 200; i++) {
            assertTrue(limiter.check(campusIp, "student_" + i).allowed(),
                "shared IP must not lock out neighbors after one account exhausts");
        }
    }

    @Test
    void localFailClosedEnforcesIpCapAcrossAccounts() {
        LoginRateLimiter limiter = new LoginRateLimiter(
            null, true, false, 100, 300, 5, 300
        );
        String ip = "198.51.100.9";
        for (int i = 0; i < 5; i++) {
            assertTrue(limiter.check(ip, "u" + i).allowed());
        }
        assertFalse(limiter.check(ip, "u_extra").allowed());
    }

    @Test
    void identityHashIsCaseInsensitiveAndNotPlaintext() {
        String a = LoginRateLimiter.hashIdentity("Admin@Example.com");
        String b = LoginRateLimiter.hashIdentity("admin@example.com");
        assertEquals(a, b);
        assertNotEquals("admin@example.com", a);
        assertEquals(64, a.length());
    }

    @Test
    void localFallbackStaysBoundedAndDropsExpiredWindows() {
        LoginRateLimiter limiter = new LoginRateLimiter(null, true, false, 100, 1, 100, 1, 3);
        assertTrue(limiter.check("203.0.113.8", "seed").allowed());
        boolean denied = false;
        for (int i = 0; i < 20; i++) {
            if (!limiter.check("203.0.113.8", "user" + i).allowed()) {
                denied = true;
                break;
            }
        }
        assertTrue(denied);
        assertTrue(limiter.localWindowCount() <= 3);
        limiter.evictExpired(System.currentTimeMillis() + 60_000L);
        assertEquals(0, limiter.localWindowCount());
    }

    @Test
    void knownAliasesShareOneKeyAndCannotCollideWithUnknownSubmissions() {
        User user = new User();
        user.setId("507f1f77bcf86cd799439011");
        String usernameKey = LoginRateLimiter.accountRedisKey(user, "alice");
        String emailKey = LoginRateLimiter.accountRedisKey(user, "alice@school.edu");
        assertEquals(usernameKey, emailKey);
        assertEquals(usernameKey, LoginRateLimiter.accountRedisKey(user, "ALICE@school.edu"));
        assertTrue(usernameKey.startsWith("login:rl:acct:uid:"));

        String typedUid = LoginRateLimiter.accountRedisKey(null, "uid:" + user.getId());
        String typedRawId = LoginRateLimiter.accountRedisKey(null, user.getId());
        assertTrue(typedUid.startsWith("login:rl:acct:sub:"));
        assertNotEquals(usernameKey, typedUid);
        assertNotEquals(usernameKey, typedRawId);
        assertNotEquals(typedUid, typedRawId);
    }

    @Test
    void repeatedLocalDenialsDoNotExtendTheWindow() {
        LoginRateLimiter limiter = new LoginRateLimiter(null, true, false, 1, 60, 100, 60, 32);
        assertTrue(limiter.check("203.0.113.40", "locked-user").allowed());
        String accountKey = LoginRateLimiter.accountRedisKey(null, "locked-user");
        Long expiry = limiter.localWindowExpiry(accountKey);
        assertFalse(limiter.check("203.0.113.40", "locked-user").allowed());
        assertFalse(limiter.check("203.0.113.40", "locked-user").allowed());
        assertEquals(expiry, limiter.localWindowExpiry(accountKey));
    }

    @Test
    void disabledLimiterAlwaysAllows() {
        LoginRateLimiter limiter = new LoginRateLimiter(
            null, false, false, 1, 60, 1, 60
        );
        for (int i = 0; i < 10; i++) {
            assertTrue(limiter.check("1.2.3.4", "same").allowed());
        }
    }
}
