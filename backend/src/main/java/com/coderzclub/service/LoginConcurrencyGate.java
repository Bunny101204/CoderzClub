package com.coderzclub.service;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;

import java.util.concurrent.Semaphore;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicLong;

/**
 * Bounds in-flight password verification so login storms cannot pin every Tomcat
 * worker on BCrypt. Short bounded acquire waits are allowed; never unbounded queues.
 */
@Service
public class LoginConcurrencyGate {

    private final Semaphore semaphore;
    private final long acquireTimeoutMs;
    private final int maxInFlight;
    private final AtomicInteger active = new AtomicInteger();
    private final AtomicInteger rejected = new AtomicInteger();
    private final AtomicLong waitNanosTotal = new AtomicLong();
    private final AtomicLong acquireAttempts = new AtomicLong();

    public LoginConcurrencyGate(
        @Value("${app.login.concurrency.max-in-flight:3}") int maxInFlight,
        @Value("${app.login.concurrency.acquire-timeout-ms:250}") long acquireTimeoutMs
    ) {
        this.maxInFlight = Math.max(1, maxInFlight);
        // Cap wait so Tomcat workers never block for long on admission.
        this.acquireTimeoutMs = Math.min(500L, Math.max(0L, acquireTimeoutMs));
        this.semaphore = new Semaphore(this.maxInFlight, true);
    }

    /**
     * @return true if a permit was acquired; caller must {@link #release()} in finally
     */
    public boolean tryAcquire() {
        acquireAttempts.incrementAndGet();
        long started = System.nanoTime();
        try {
            boolean ok;
            if (acquireTimeoutMs == 0L) {
                ok = semaphore.tryAcquire();
            } else {
                ok = semaphore.tryAcquire(acquireTimeoutMs, TimeUnit.MILLISECONDS);
            }
            waitNanosTotal.addAndGet(System.nanoTime() - started);
            if (ok) {
                active.incrementAndGet();
                return true;
            }
            rejected.incrementAndGet();
            return false;
        } catch (InterruptedException interrupted) {
            waitNanosTotal.addAndGet(System.nanoTime() - started);
            Thread.currentThread().interrupt();
            rejected.incrementAndGet();
            return false;
        }
    }

    public void release() {
        active.decrementAndGet();
        semaphore.release();
    }

    public int getMaxInFlight() {
        return maxInFlight;
    }

    public long getAcquireTimeoutMs() {
        return acquireTimeoutMs;
    }

    public int getActiveCount() {
        return Math.max(0, active.get());
    }

    public int getRejectedCount() {
        return rejected.get();
    }

    public int availablePermits() {
        return semaphore.availablePermits();
    }

    /** Average acquire wait in milliseconds (includes successful waits). */
    public double getAverageWaitMs() {
        long attempts = acquireAttempts.get();
        if (attempts <= 0L) {
            return 0.0;
        }
        return (waitNanosTotal.get() / (double) attempts) / 1_000_000.0;
    }
}
