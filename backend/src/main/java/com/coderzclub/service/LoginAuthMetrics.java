package com.coderzclub.service;

import io.micrometer.core.instrument.Counter;
import io.micrometer.core.instrument.MeterRegistry;
import io.micrometer.core.instrument.Timer;
import jakarta.annotation.PostConstruct;
import org.springframework.stereotype.Service;

import java.util.concurrent.TimeUnit;

/**
 * Low-overhead login metrics. Labels never include credentials, tokens, or raw usernames.
 */
@Service
public class LoginAuthMetrics {

    private final MeterRegistry registry;
    private final LoginConcurrencyGate gate;
    private Counter attempts;
    private Counter successes;
    private Counter failures;
    private Counter overloadRejected;
    private Counter rateLimited;
    private Counter legacyLookup;
    private Timer passwordVerify;

    public LoginAuthMetrics(MeterRegistry registry, LoginConcurrencyGate gate) {
        this.registry = registry;
        this.gate = gate;
    }

    @PostConstruct
    void init() {
        attempts = Counter.builder("auth.login.attempts").register(registry);
        successes = Counter.builder("auth.login.successes").register(registry);
        failures = Counter.builder("auth.login.failures").register(registry);
        overloadRejected = Counter.builder("auth.login.rejected.overload").register(registry);
        rateLimited = Counter.builder("auth.login.rejected.rate_limit").register(registry);
        legacyLookup = Counter.builder("auth.login.legacy_lookup").register(registry);
        passwordVerify = Timer.builder("auth.login.password_verify").register(registry);
        registry.gauge("auth.login.concurrency.active", gate, LoginConcurrencyGate::getActiveCount);
        registry.gauge("auth.login.concurrency.max", gate, LoginConcurrencyGate::getMaxInFlight);
        registry.gauge("auth.login.concurrency.rejected_total", gate, g -> (double) g.getRejectedCount());
        registry.gauge("auth.login.concurrency.acquire_wait_ms_avg", gate, LoginConcurrencyGate::getAverageWaitMs);
    }

    public void attempt() {
        attempts.increment();
    }

    public void success() {
        successes.increment();
    }

    public void failure() {
        failures.increment();
    }

    public void overload() {
        overloadRejected.increment();
    }

    public void rateLimited() {
        rateLimited.increment();
    }

    public void legacyLookup() {
        legacyLookup.increment();
    }

    public void passwordVerify(long nanos) {
        passwordVerify.record(nanos, TimeUnit.NANOSECONDS);
    }
}
