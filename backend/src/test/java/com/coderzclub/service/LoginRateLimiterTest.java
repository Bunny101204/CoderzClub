package com.coderzclub.service;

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
    void disabledLimiterAlwaysAllows() {
        LoginRateLimiter limiter = new LoginRateLimiter(
            null, false, false, 1, 60, 1, 60
        );
        for (int i = 0; i < 10; i++) {
            assertTrue(limiter.check("1.2.3.4", "same").allowed());
        }
    }
}
