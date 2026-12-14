package com.coderzclub.service;

import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockHttpServletRequest;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;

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
    void trustedModeUsesCfConnectingIpOnlyFromATrustedProxy() {
        TrustedClientIpResolver resolver = new TrustedClientIpResolver(true);
        MockHttpServletRequest request = new MockHttpServletRequest();
        request.setRemoteAddr("127.0.0.1");
        request.addHeader("CF-Connecting-IP", "198.51.100.44");
        request.addHeader("X-Forwarded-For", "203.0.113.9, 10.0.0.1");
        request.addHeader("X-Real-IP", "203.0.113.50");
        assertEquals("198.51.100.44", resolver.resolve(request));
    }

    @Test
    void trustedModeIgnoresForwardedHeadersFromAnUnverifiedPeer() {
        TrustedClientIpResolver resolver = new TrustedClientIpResolver(true);
        MockHttpServletRequest request = new MockHttpServletRequest();
        request.setRemoteAddr("10.1.2.3");
        request.addHeader("CF-Connecting-IP", "198.51.100.44");
        request.addHeader("X-Forwarded-For", "203.0.113.9");
        assertEquals("10.1.2.3", resolver.resolve(request));
    }

    @Test
    void trustedModeDoesNotFallBackToForwardedOrRealIpHeaders() {
        TrustedClientIpResolver resolver = new TrustedClientIpResolver(true);
        MockHttpServletRequest request = new MockHttpServletRequest();
        request.setRemoteAddr("127.0.0.1");
        request.addHeader("X-Forwarded-For", "203.0.113.9, 10.0.0.1");
        request.addHeader("X-Real-IP", "198.51.100.7");
        assertEquals("127.0.0.1", resolver.resolve(request));
    }

    @Test
    void invalidClientIpLiteralsAreRejected() {
        TrustedClientIpResolver resolver = new TrustedClientIpResolver(true, "10.0.0.0/8");
        MockHttpServletRequest request = new MockHttpServletRequest();
        request.setRemoteAddr("10.1.2.3");
        request.addHeader("CF-Connecting-IP", "203.0.113.9, 198.51.100.1");
        assertEquals("10.1.2.3", resolver.resolve(request));

        request = new MockHttpServletRequest();
        request.setRemoteAddr("10.1.2.3");
        request.addHeader("CF-Connecting-IP", "01.2.3.4");
        assertEquals("10.1.2.3", resolver.resolve(request));

        request = new MockHttpServletRequest();
        request.setRemoteAddr("10.9.9.9");
        request.addHeader("CF-Connecting-IP", "not-an-ip");
        assertEquals("10.9.9.9", resolver.resolve(request));
        assertNull(TrustedClientIpResolver.canonicalizeIpLiteral("203.0.113.9 extra"));
    }

    @Test
    void ipv6LiteralsCanonicalizeToOneKey() {
        TrustedClientIpResolver resolver = new TrustedClientIpResolver(true);
        MockHttpServletRequest expanded = new MockHttpServletRequest();
        expanded.setRemoteAddr("::1");
        expanded.addHeader("CF-Connecting-IP", "2001:0db8:0000:0000:0000:0000:0000:0001");
        MockHttpServletRequest compressed = new MockHttpServletRequest();
        compressed.setRemoteAddr("[::1]");
        compressed.addHeader("CF-Connecting-IP", "2001:db8::1");
        assertEquals(resolver.resolve(expanded), resolver.resolve(compressed));
    }
}
