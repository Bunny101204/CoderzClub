package com.coderzclub.controller;

import com.coderzclub.config.JwtUtil;
import com.coderzclub.dto.JwtResponse;
import com.coderzclub.dto.LoginRequest;
import com.coderzclub.model.User;
import com.coderzclub.service.AuthEmailRateLimiter;
import com.coderzclub.service.EmailService;
import com.coderzclub.service.LoginAuthMetrics;
import com.coderzclub.service.LoginConcurrencyGate;
import com.coderzclub.service.LoginRateLimiter;
import com.coderzclub.service.TrustedClientIpResolver;
import com.coderzclub.service.UserService;
import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.http.ResponseEntity;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.test.util.ReflectionTestUtils;

import java.util.Map;
import java.util.Optional;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertInstanceOf;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

class AuthControllerLoginOverloadTest {

    private AuthController controller;
    private UserService userService;
    private LoginConcurrencyGate gate;
    private LoginAuthMetrics metrics;
    private JwtUtil jwtUtil;

    @BeforeEach
    void setUp() {
        controller = new AuthController();
        userService = mock(UserService.class);
        jwtUtil = mock(JwtUtil.class);
        gate = new LoginConcurrencyGate(1, 0);
        metrics = new LoginAuthMetrics(new SimpleMeterRegistry(), gate);
        ReflectionTestUtils.invokeMethod(metrics, "init");

        ReflectionTestUtils.setField(controller, "userService", userService);
        ReflectionTestUtils.setField(controller, "emailService", mock(EmailService.class));
        ReflectionTestUtils.setField(controller, "jwtUtil", jwtUtil);
        ReflectionTestUtils.setField(controller, "authEmailRateLimiter", mock(AuthEmailRateLimiter.class));
        ReflectionTestUtils.setField(controller, "loginConcurrencyGate", gate);
        ReflectionTestUtils.setField(controller, "loginRateLimiter",
            new LoginRateLimiter(null, true, true, 1000, 300, 1000, 300));
        ReflectionTestUtils.setField(controller, "loginAuthMetrics", metrics);
        ReflectionTestUtils.setField(controller, "trustedClientIpResolver", new TrustedClientIpResolver(false));
        ReflectionTestUtils.setField(controller, "loginOverloadRetryAfterSeconds", 1L);
    }

    @Test
    void overloadReturns503WithRetryAfterDistinctFromInvalidCredentials() throws Exception {
        User user = activeUser("alice");
        when(userService.findByUsernameOrEmail("alice")).thenReturn(Optional.of(user));
        CountDownLatch holding = new CountDownLatch(1);
        CountDownLatch started = new CountDownLatch(1);
        AtomicBoolean slowPath = new AtomicBoolean(false);

        when(userService.checkPassword(anyString(), eq(user.getPasswordHash()))).thenAnswer(inv -> {
            String password = inv.getArgument(0);
            if ("slow".equals(password)) {
                slowPath.set(true);
                started.countDown();
                holding.await(2, TimeUnit.SECONDS);
                return true;
            }
            return false;
        });
        when(jwtUtil.generateToken(user.getId(), user.getUsername(), user.getRole())).thenReturn("tok");

        ExecutorService pool = Executors.newSingleThreadExecutor();
        Future<?> holder = pool.submit(() -> {
            LoginRequest req = new LoginRequest("alice", "slow");
            return controller.login(req, new MockHttpServletRequest());
        });

        assertTrue(started.await(2, TimeUnit.SECONDS));
        ResponseEntity<?> overloaded = controller.login(
            new LoginRequest("alice", "anything"),
            new MockHttpServletRequest()
        );
        assertEquals(503, overloaded.getStatusCode().value());
        assertEquals("1", overloaded.getHeaders().getFirst("Retry-After"));
        @SuppressWarnings("unchecked")
        Map<String, String> body = (Map<String, String>) overloaded.getBody();
        assertEquals("LOGIN_OVERLOADED", body.get("code"));

        holding.countDown();
        holder.get(3, TimeUnit.SECONDS);
        pool.shutdownNow();
        assertTrue(slowPath.get());

        ResponseEntity<?> unauthorized = controller.login(
            new LoginRequest("alice", "bad"),
            new MockHttpServletRequest()
        );
        assertEquals(401, unauthorized.getStatusCode().value());
        assertEquals(1, gate.availablePermits());
        assertEquals(0, gate.getActiveCount());
    }

    @Test
    void overload503DoesNotConsumeRateLimitBudget() {
        // Account max 1: only admitted attempts consume. Many 503s must not exhaust budget.
        LoginRateLimiter limiter = new LoginRateLimiter(null, true, false, 1, 300, 1000, 300);
        gate = new LoginConcurrencyGate(1, 0);
        ReflectionTestUtils.setField(controller, "loginConcurrencyGate", gate);
        ReflectionTestUtils.setField(controller, "loginRateLimiter", limiter);
        when(userService.findByUsernameOrEmail("storm")).thenReturn(Optional.empty());

        CountDownLatch holding = new CountDownLatch(1);
        CountDownLatch started = new CountDownLatch(1);
        User user = activeUser("holder");
        when(userService.findByUsernameOrEmail("holder")).thenReturn(Optional.of(user));
        when(userService.checkPassword(eq("hold"), eq(user.getPasswordHash()))).thenAnswer(inv -> {
            started.countDown();
            holding.await(2, TimeUnit.SECONDS);
            return true;
        });
        when(jwtUtil.generateToken(anyString(), anyString(), anyString())).thenReturn("tok");

        ExecutorService pool = Executors.newSingleThreadExecutor();
        Future<?> holder = pool.submit(() ->
            controller.login(new LoginRequest("holder", "hold"), requestWithRemote("1.1.1.1")));
        assertTrue(awaitQuiet(started));

        for (int i = 0; i < 20; i++) {
            ResponseEntity<?> rejected = controller.login(
                new LoginRequest("storm", "x"),
                requestWithRemote("1.1.1.1")
            );
            assertEquals(503, rejected.getStatusCode().value());
        }

        holding.countDown();
        try {
            holder.get(3, TimeUnit.SECONDS);
        } catch (Exception e) {
            throw new AssertionError(e);
        }
        pool.shutdownNow();

        // After gate frees, first admitted attempt for storm still allowed (budget unused by 503s).
        ResponseEntity<?> first = controller.login(new LoginRequest("storm", "x"), requestWithRemote("1.1.1.1"));
        assertEquals(401, first.getStatusCode().value());
        ResponseEntity<?> second = controller.login(new LoginRequest("storm", "x"), requestWithRemote("1.1.1.1"));
        assertEquals(429, second.getStatusCode().value());
        assertEquals(1, gate.availablePermits());
    }

    @Test
    void rateLimitReturns429WithoutLeakingPermit() {
        ReflectionTestUtils.setField(controller, "loginRateLimiter",
            new LoginRateLimiter(null, true, false, 1, 300, 1000, 300));
        when(userService.findByUsernameOrEmail("bob")).thenReturn(Optional.empty());

        MockHttpServletRequest request = requestWithRemote("9.9.9.9");
        ResponseEntity<?> first = controller.login(new LoginRequest("bob", "x"), request);
        assertEquals(401, first.getStatusCode().value());

        ResponseEntity<?> second = controller.login(new LoginRequest("bob", "x"), requestWithRemote("9.9.9.9"));
        assertEquals(429, second.getStatusCode().value());
        @SuppressWarnings("unchecked")
        Map<String, String> body = (Map<String, String>) second.getBody();
        assertEquals("LOGIN_RATE_LIMITED", body.get("code"));
        assertEquals(1, gate.availablePermits());
        assertEquals(0, gate.getActiveCount());
    }

    @Test
    void usernameAndEmailShareOneAccountBudget() {
        User user = activeUser("alice");
        user.setEmail("alice@school.edu");
        when(userService.findByUsernameOrEmail("alice")).thenReturn(Optional.of(user));
        when(userService.findByUsernameOrEmail("Alice@School.edu")).thenReturn(Optional.of(user));
        when(userService.checkPassword(anyString(), eq(user.getPasswordHash()))).thenReturn(false);
        ReflectionTestUtils.setField(controller, "loginRateLimiter",
            new LoginRateLimiter(null, true, false, 1, 300, 1000, 300));

        ResponseEntity<?> first = controller.login(
            new LoginRequest("alice", "bad"),
            requestWithRemote("203.0.113.10")
        );
        assertEquals(401, first.getStatusCode().value());
        ResponseEntity<?> second = controller.login(
            new LoginRequest("Alice@School.edu", "bad"),
            requestWithRemote("203.0.113.10")
        );
        assertEquals(429, second.getStatusCode().value());
        assertEquals(1, gate.availablePermits());
    }

    @Test
    void unknownUsernameAndEmailDoNotShareABudget() {
        when(userService.findByUsernameOrEmail("ghost")).thenReturn(Optional.empty());
        when(userService.findByUsernameOrEmail("ghost@school.edu")).thenReturn(Optional.empty());
        ReflectionTestUtils.setField(controller, "loginRateLimiter",
            new LoginRateLimiter(null, true, false, 1, 300, 1000, 300));

        assertEquals(401, controller.login(
            new LoginRequest("ghost", "bad"),
            requestWithRemote("203.0.113.10")
        ).getStatusCode().value());
        assertEquals(401, controller.login(
            new LoginRequest("ghost@school.edu", "bad"),
            requestWithRemote("203.0.113.10")
        ).getStatusCode().value());
        assertEquals(429, controller.login(
            new LoginRequest("ghost", "bad"),
            requestWithRemote("203.0.113.10")
        ).getStatusCode().value());
    }

    @Test
    void successfulLoginReturnsJwtCompatibleResponse() {
        User user = activeUser("carol");
        when(userService.findByUsernameOrEmail("carol")).thenReturn(Optional.of(user));
        when(userService.checkPassword("Password1!", user.getPasswordHash())).thenReturn(true);
        when(jwtUtil.generateToken(user.getId(), user.getUsername(), user.getRole())).thenReturn("jwt-token");

        ResponseEntity<?> ok = controller.login(
            new LoginRequest("carol", "Password1!"),
            new MockHttpServletRequest()
        );
        assertEquals(200, ok.getStatusCode().value());
        assertInstanceOf(JwtResponse.class, ok.getBody());
        assertEquals("jwt-token", ((JwtResponse) ok.getBody()).getToken());
        assertEquals("USER", ((JwtResponse) ok.getBody()).getRole());
    }

    private static boolean awaitQuiet(CountDownLatch latch) {
        try {
            return latch.await(2, TimeUnit.SECONDS);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            return false;
        }
    }

    private static MockHttpServletRequest requestWithRemote(String ip) {
        MockHttpServletRequest request = new MockHttpServletRequest();
        request.setRemoteAddr(ip);
        return request;
    }

    private static User activeUser(String username) {
        User user = new User();
        user.setId("id-" + username);
        user.setUsername(username);
        user.setPasswordHash("$2a$10$abcdefghijklmnopqrstuv");
        user.setRole("USER");
        user.setEmailVerified(true);
        user.setAccountStatus("ACTIVE");
        return user;
    }
}
