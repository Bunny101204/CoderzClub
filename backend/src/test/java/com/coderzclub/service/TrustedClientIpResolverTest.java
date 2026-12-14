package com.coderzclub.service;

import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockHttpServletRequest;

import static org.junit.jupiter.api.Assertions.assertEquals;

class TrustedClientIpResolverTest {

    @Test
    void untrustedModeIgnoresSpoofedForwardedHeaders() {
        TrustedClientIpResolver resolver = new TrustedClientIpResolver(false);
        MockHttpServletRequest request = new MockHttpServletRequest();
        request.setRemoteAddr("10.1.2.3");
        request.addHeader("X-Forwarded-For", "203.0.113.9, 10.0.0.1");
        request.addHeader("X-Real-IP", "198.51.100.7");
        request.addHeader("CF-Connecting-IP", "203.0.113.9");
        assertEquals("10.1.2.3", resolver.resolve(request));
    }

    @Test
    void trustedModePrefersCloudflareConnectingIp() {
        TrustedClientIpResolver resolver = new TrustedClientIpResolver(true);
        MockHttpServletRequest request = new MockHttpServletRequest();
        request.setRemoteAddr("10.1.2.3");
        request.addHeader("CF-Connecting-IP", "198.51.100.44");
        request.addHeader("X-Forwarded-For", "203.0.113.9, 10.0.0.1");
        assertEquals("198.51.100.44", resolver.resolve(request));
    }

    @Test
    void trustedModeUsesFirstForwardedHopWhenCfMissing() {
        TrustedClientIpResolver resolver = new TrustedClientIpResolver(true);
        MockHttpServletRequest request = new MockHttpServletRequest();
        request.setRemoteAddr("10.1.2.3");
        request.addHeader("X-Forwarded-For", "203.0.113.9, 10.0.0.1");
        assertEquals("203.0.113.9", resolver.resolve(request));
    }
}
