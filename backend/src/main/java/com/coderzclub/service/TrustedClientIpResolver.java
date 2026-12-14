package com.coderzclub.service;

import jakarta.servlet.http.HttpServletRequest;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;
import org.springframework.util.StringUtils;

/**
 * Resolves client IP for login throttling.
 * <p>
 * Production sits behind Cloudflare. When {@code trust-forwarded-headers=true}, prefer
 * {@code CF-Connecting-IP} (single hop set by Cloudflare), then the first
 * {@code X-Forwarded-For} hop, then {@code X-Real-IP}. Keep the default {@code false}
 * until the edge is confirmed to strip client-supplied spoof headers; otherwise attackers
 * can rotate claimed IPs and bypass per-IP budgets or induce lockouts.
 */
@Component
public class TrustedClientIpResolver {

    private final boolean trustForwardedHeaders;

    public TrustedClientIpResolver(
        @Value("${app.login.trust-forwarded-headers:false}") boolean trustForwardedHeaders
    ) {
        this.trustForwardedHeaders = trustForwardedHeaders;
    }

    public boolean isTrustForwardedHeaders() {
        return trustForwardedHeaders;
    }

    public String resolve(HttpServletRequest request) {
        if (request == null) {
            return "unknown";
        }
        if (trustForwardedHeaders) {
            String cf = trimToNull(request.getHeader("CF-Connecting-IP"));
            if (cf != null) {
                return cf;
            }
            String forwarded = firstHop(request.getHeader("X-Forwarded-For"));
            if (forwarded != null) {
                return forwarded;
            }
            String realIp = trimToNull(request.getHeader("X-Real-IP"));
            if (realIp != null) {
                return realIp;
            }
        }
        String remote = trimToNull(request.getRemoteAddr());
        return remote != null ? remote : "unknown";
    }

    private static String firstHop(String forwardedFor) {
        if (!StringUtils.hasText(forwardedFor)) {
            return null;
        }
        String first = forwardedFor.split(",")[0].trim();
        return first.isEmpty() ? null : first;
    }

    private static String trimToNull(String value) {
        if (!StringUtils.hasText(value)) {
            return null;
        }
        String trimmed = value.trim();
        return trimmed.isEmpty() ? null : trimmed;
    }
}
