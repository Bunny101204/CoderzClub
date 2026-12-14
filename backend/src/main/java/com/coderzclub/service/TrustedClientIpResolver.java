package com.coderzclub.service;

import jakarta.servlet.http.HttpServletRequest;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

import java.net.InetAddress;
import java.net.UnknownHostException;
import java.util.ArrayList;
import java.util.List;

/**
 * Resolves the client IP used for login throttling.
 * <p>
 * Forwarded headers are ignored unless trust is enabled <em>and</em> the TCP peer
 * falls inside {@code app.login.trusted-proxies}. The only forwarded value read is a
 * single validated {@code CF-Connecting-IP} literal. {@code X-Forwarded-For} and
 * {@code X-Real-IP} are never used. The default trust flag stays false.
 */
@Component
public class TrustedClientIpResolver {

    static final String DEFAULT_TRUSTED_PROXIES = "127.0.0.0/8,::1/128";

    private final boolean trustForwardedHeaders;
    private final List<Cidr> trustedProxies;

    public TrustedClientIpResolver(boolean trustForwardedHeaders) {
        this(trustForwardedHeaders, DEFAULT_TRUSTED_PROXIES);
    }

    @Autowired
    public TrustedClientIpResolver(
        @Value("${app.login.trust-forwarded-headers:false}") boolean trustForwardedHeaders,
        @Value("${app.login.trusted-proxies:127.0.0.0/8,::1/128}") String trustedProxies
    ) {
        this.trustForwardedHeaders = trustForwardedHeaders;
        this.trustedProxies = parseCidrs(trustedProxies);
    }

    public boolean isTrustForwardedHeaders() {
        return trustForwardedHeaders;
    }

    public String resolve(HttpServletRequest request) {
        if (request == null) {
            return "unknown";
        }
        String remote = canonicalizeIpLiteral(request.getRemoteAddr());
        if (!trustForwardedHeaders || remote == null || !isTrustedProxy(remote)) {
            return remote != null ? remote : "unknown";
        }
        String cloudflare = canonicalizeIpLiteral(request.getHeader("CF-Connecting-IP"));
        if (cloudflare != null) {
            return cloudflare;
        }
        return remote;
    }

    private boolean isTrustedProxy(String canonicalIp) {
        byte[] address = parseIpLiteral(canonicalIp);
        if (address == null) {
            return false;
        }
        for (Cidr cidr : trustedProxies) {
            if (cidr.contains(address)) {
                return true;
            }
        }
        return false;
    }

    /**
     * @return canonical IP text, or null when {@code raw} is not one IP literal
     */
    static String canonicalizeIpLiteral(String raw) {
        byte[] parsed = parseIpLiteral(raw);
        if (parsed == null) {
            return null;
        }
        try {
            return InetAddress.getByAddress(parsed).getHostAddress();
        } catch (UnknownHostException ex) {
            return null;
        }
    }

    static byte[] parseIpLiteral(String raw) {
        if (raw == null) {
            return null;
        }
        String value = raw.trim();
        if (value.isEmpty() || value.length() > 64) {
            return null;
        }
        if (value.indexOf('/') >= 0 || value.indexOf('%') >= 0 || value.indexOf(',') >= 0
            || value.indexOf(' ') >= 0) {
            return null;
        }
        if (value.startsWith("[") && value.endsWith("]") && value.length() > 2) {
            value = value.substring(1, value.length() - 1);
        }
        if (value.indexOf(':') >= 0) {
            return parseIpv6(value);
        }
        return parseIpv4(value);
    }

    private static byte[] parseIpv4(String value) {
        String[] parts = value.split("\\.", -1);
        if (parts.length != 4) {
            return null;
        }
        byte[] out = new byte[4];
        for (int i = 0; i < 4; i++) {
            String part = parts[i];
            if (part.isEmpty() || part.length() > 3) {
                return null;
            }
            if (part.length() > 1 && part.charAt(0) == '0') {
                return null;
            }
            int octet = 0;
            for (int c = 0; c < part.length(); c++) {
                char ch = part.charAt(c);
                if (ch < '0' || ch > '9') {
                    return null;
                }
                octet = octet * 10 + (ch - '0');
            }
            if (octet > 255) {
                return null;
            }
            out[i] = (byte) octet;
        }
        return out;
    }

    private static byte[] parseIpv6(String value) {
        String[] halves = value.split("::", -1);
        if (halves.length > 2) {
            return null;
        }
        if (halves.length == 1) {
            return ipv6Groups(halves[0], 8, true);
        }
        byte[] left = halves[0].isEmpty() ? new byte[0] : ipv6Groups(halves[0], 7, false);
        byte[] right = halves[1].isEmpty() ? new byte[0] : ipv6Groups(halves[1], 7, false);
        if (left == null || right == null || left.length + right.length >= 16) {
            return null;
        }
        byte[] out = new byte[16];
        System.arraycopy(left, 0, out, 0, left.length);
        System.arraycopy(right, 0, out, 16 - right.length, right.length);
        return out;
    }

    private static byte[] ipv6Groups(String part, int maxGroups, boolean exact) {
        if (part.isEmpty()) {
            return null;
        }
        String[] groups = part.split(":", -1);
        if (groups.length == 0 || groups.length > maxGroups) {
            return null;
        }
        byte[] out = new byte[groups.length * 2 + 2];
        int written = 0;
        int groupCount = 0;
        for (int i = 0; i < groups.length; i++) {
            String group = groups[i];
            if (group.isEmpty()) {
                return null;
            }
            if (group.indexOf('.') >= 0) {
                if (i != groups.length - 1) {
                    return null;
                }
                byte[] v4 = parseIpv4(group);
                if (v4 == null) {
                    return null;
                }
                System.arraycopy(v4, 0, out, written, 4);
                written += 4;
                groupCount += 2;
            } else {
                if (group.length() > 4) {
                    return null;
                }
                int parsed = 0;
                for (int c = 0; c < group.length(); c++) {
                    int digit = Character.digit(group.charAt(c), 16);
                    if (digit < 0) {
                        return null;
                    }
                    parsed = (parsed << 4) | digit;
                }
                out[written++] = (byte) (parsed >> 8);
                out[written++] = (byte) parsed;
                groupCount += 1;
            }
        }
        if (groupCount > maxGroups || (exact && groupCount != 8)) {
            return null;
        }
        byte[] exactBytes = new byte[written];
        System.arraycopy(out, 0, exactBytes, 0, written);
        return exactBytes;
    }

    private static List<Cidr> parseCidrs(String raw) {
        List<Cidr> cidrs = new ArrayList<>();
        if (raw == null || raw.isBlank()) {
            return cidrs;
        }
        for (String token : raw.split(",")) {
            String item = token.trim();
            if (item.isEmpty()) {
                continue;
            }
            int slash = item.indexOf('/');
            if (slash <= 0 || slash == item.length() - 1) {
                continue;
            }
            byte[] network = parseIpLiteral(item.substring(0, slash).trim());
            if (network == null) {
                continue;
            }
            int prefix;
            try {
                prefix = Integer.parseInt(item.substring(slash + 1).trim());
            } catch (NumberFormatException ex) {
                continue;
            }
            int maxPrefix = network.length * 8;
            if (prefix < 0 || prefix > maxPrefix) {
                continue;
            }
            cidrs.add(new Cidr(network, prefix));
        }
        return List.copyOf(cidrs);
    }

    private record Cidr(byte[] network, int prefix) {
        private boolean contains(byte[] address) {
            if (address == null || network.length != address.length) {
                return false;
            }
            int fullBytes = prefix / 8;
            int remainder = prefix % 8;
            for (int i = 0; i < fullBytes; i++) {
                if (network[i] != address[i]) {
                    return false;
                }
            }
            if (remainder == 0) {
                return true;
            }
            int mask = (0xFF << (8 - remainder)) & 0xFF;
            return (network[fullBytes] & mask) == (address[fullBytes] & mask);
        }
    }
}
