package com.coderzclub.service;

import org.junit.jupiter.api.Test;

import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

class LoginConcurrencyGateTest {

    @Test
    void boundsInFlightAndReleasesPermitsAfterSuccessAndFailurePaths() throws Exception {
        LoginConcurrencyGate gate = new LoginConcurrencyGate(2, 0);
        assertTrue(gate.tryAcquire());
        assertTrue(gate.tryAcquire());
        assertFalse(gate.tryAcquire());
        assertEquals(2, gate.getActiveCount());
        assertEquals(0, gate.availablePermits());

        gate.release();
        assertEquals(1, gate.getActiveCount());
        assertTrue(gate.tryAcquire());
        gate.release();
        gate.release();
        assertEquals(0, gate.getActiveCount());
        assertEquals(2, gate.availablePermits());
    }

    @Test
    void concurrentAcquireReleaseDoesNotLeakPermits() throws Exception {
        LoginConcurrencyGate gate = new LoginConcurrencyGate(3, 0);
        int threads = 48;
        ExecutorService pool = Executors.newFixedThreadPool(threads);
        CountDownLatch start = new CountDownLatch(1);
        AtomicInteger acquired = new AtomicInteger();
        AtomicInteger rejected = new AtomicInteger();
        List<Future<?>> futures = new ArrayList<>();
        for (int i = 0; i < threads; i++) {
            futures.add(pool.submit(() -> {
                try {
                    start.await(5, TimeUnit.SECONDS);
                    if (gate.tryAcquire()) {
                        acquired.incrementAndGet();
                        try {
                            Thread.sleep(5);
                        } finally {
                            gate.release();
                        }
                    } else {
                        rejected.incrementAndGet();
                    }
                } catch (InterruptedException e) {
                    Thread.currentThread().interrupt();
                }
            }));
        }
        start.countDown();
        for (Future<?> f : futures) {
            f.get(10, TimeUnit.SECONDS);
        }
        pool.shutdown();
        assertTrue(pool.awaitTermination(5, TimeUnit.SECONDS));
        assertEquals(threads, acquired.get() + rejected.get());
        assertEquals(0, gate.getActiveCount());
        assertEquals(3, gate.availablePermits());
        assertTrue(rejected.get() > 0);
    }

    @Test
    void interruptedAcquireCountsAsRejectedWithoutPermitLeak() {
        LoginConcurrencyGate gate = new LoginConcurrencyGate(1, 50);
        assertTrue(gate.tryAcquire());
        Thread.currentThread().interrupt();
        assertFalse(gate.tryAcquire());
        assertTrue(Thread.interrupted());
        gate.release();
        assertEquals(1, gate.availablePermits());
        assertEquals(0, gate.getActiveCount());
    }
}
