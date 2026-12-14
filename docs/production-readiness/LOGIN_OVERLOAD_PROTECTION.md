# Login overload protection — deployment notes

This is operational guidance for the bounded login gate. It does **not** authorize a production deploy, a production config change, or enabling forwarded-header trust.

## Retained configuration

| Setting | Default |
|---|---|
| `APP_LOGIN_CONCURRENCY_MAX` | 3 |
| `APP_LOGIN_CONCURRENCY_ACQUIRE_TIMEOUT_MS` | 250 (code caps at 500) |
| `APP_LOGIN_OVERLOAD_RETRY_AFTER_SECONDS` | 1 |
| `APP_LOGIN_RATE_LIMIT_ACCOUNT_MAX` / window | 20 / 300s |
| `APP_LOGIN_RATE_LIMIT_IP_MAX` / window | 2000 / 300s |
| `APP_LOGIN_RATE_LIMIT_REDIS_FAIL_OPEN` | true |
| `APP_LOGIN_TRUST_FORWARDED_HEADERS` | **false** |
| BCrypt | cost 10 (unchanged password hashes) |
| Frontend overload retries | 2 extra attempts, full Retry-After plus jitter, 6s total wait |

`max=4` was slower than `max=3` on successful logins/sec on the same 1-vCPU host. Do not raise the permit count to chase lower 503 latency. Rejected requests are not successful authentications.

## Cloudflare client-IP trust

Login throttling uses `TrustedClientIpResolver`.

With the default (`false`), `CF-Connecting-IP`, `X-Forwarded-For`, and `X-Real-IP` are ignored. The key is Tomcat's TCP peer, and only after it parses as an IP literal. Clients cannot rotate a fake IP to dodge the budget or pin another address.

The public API is reached through Cloudflare Tunnel (`cloudflared`), not nginx or Caddy. While trust stays false, every login shares that tunnel peer, so the 2000/300s IP budget is **one global bucket**. Per-account limits still apply. Leave production on the default until the checks below pass. Do not enable trust as part of merging this change.

Set `APP_LOGIN_TRUST_FORWARDED_HEADERS=true` only when all of the following hold:

1. Untrusted clients cannot open a TCP connection to the API except through that cloudflared process. A VPC peer, a second tunnel, or a directly published API port can send its own `CF-Connecting-IP` and bypass or exhaust an IP budget.
2. Set `APP_LOGIN_TRUSTED_PROXIES` to the CIDR of that tunnel peer. The default is loopback only (`127.0.0.0/8,::1/128`). A forwarded header is ignored unless the TCP peer falls inside that list.
3. cloudflared **replaces** client-supplied forwarding headers and sets `CF-Connecting-IP` to one client IP literal. That header is the only forwarded value read. `X-Forwarded-For` and `X-Real-IP` are not fallbacks. Values that are not a single IP literal are ignored.
4. An isolated (non-production) request through the real tunnel shows a client or campus-NAT address, not the tunnel peer.
5. The code default for trust stays false. Only the checked environment sets the variable.
6. A campus NAT still shares one public IP. The 2000/300s IP budget is that shared budget. Do not shrink it to a single-user limit.

Until those checks pass, account limits are the meaningful per-user control. The global IP bucket can 429 the whole site once 2000 admitted attempts occur in 300 seconds.

## Redis failure

`redis-fail-open=true` is the tested default. If Redis is missing or errors, admitted logins proceed. The concurrency gate still limits BCrypt to 3 in flight. Tradeoff: during a Redis outage, invalid-credential throttling is only the CPU gate, not 20 attempts per account.

`redis-fail-open=false` uses process-local windows. Those windows are not shared across API instances. The table is capped (8192 entries); expired windows are removed, and new keys are rejected while the table is full. Do not switch production to fail-closed without accepting that behavior. There is no permanent lockout in either mode.

Admitted wrong passwords consume the account window. HTTP 503 overload is returned **before** the Redis increment, so a capacity rejection does not burn account or IP budget. HTTP 429 is only for an admitted attempt that exceeded a window.

## Backend and frontend together

- Ship the API and the web client in the same release. The client retries only `429` / `503` (`LOGIN_RATE_LIMITED`, `LOGIN_OVERLOADED`). It never retries `401`. A server `Retry-After` is never shortened. Jitter is added above that minimum. If `Retry-After` does not fit in the remaining 6 second budget, automatic retry stops.
- After retries are exhausted, sign-in shows the response `error` text: "Authentication service is busy. Please retry." or "Too many login attempts. Please try again shortly." It does not substitute "Invalid credentials" for those statuses. `401` still shows "Invalid credentials".
- CORS exposes `Retry-After` next to `Authorization`. Without that, the browser cannot read the header and falls back to jittered delays.
- The global API client does not retry `POST /api/login`. Only `loginWithOverloadRetry` does, and only for overload.
- Backend-first is safe: an older client shows the busy message once and does not auto-retry. Frontend-first is also safe against the current API (no 503/429 overload codes, so no extra retries) but does not add protection until the API is updated.
- Do not lower BCrypt cost. Do not enable forwarded-header trust until the checks above pass.
