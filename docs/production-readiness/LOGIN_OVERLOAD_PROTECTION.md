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

Admitted wrong passwords consume the account window. HTTP 503 overload is returned **before** the Redis increment, so a capacity rejection does not burn account or IP budget. HTTP 429 is only for an admitted attempt that exceeded a window. Redis sets a key TTL only when the key has none. Further denials do not refresh that TTL, so a client cannot keep a lockout alive by continuing to send attempts. The same rule applies to the process-local fallback.

## Account namespaces and residual risk

A found account is counted under `login:rl:acct:uid:` plus a hash of the account id only. Username and email for that account share the bucket. An unknown submission is counted under `login:rl:acct:sub:` plus a hash of the submitted string. Typing `uid:<id>` or the raw id does not select the known-account key.

Residual risks that remain after that split:

- Twenty admitted wrong passwords on a real username or email still pause that account until the original 300 second window ends. That is the intended throttle. It is not permanent, and repeating the 429 does not move the deadline.
- After that shared budget is exhausted, the other alias also returns 429. A caller who already knows both identifiers can see that they belong to one account. The first failed attempt on either alias still returns `Invalid credentials`. Missing, deleted, and wrong-password responses stay that same text.
- During a Redis outage with fail-open, this throttle is absent and only the 3-permit gate remains.

## Ingress isolation plan

Read-only inspection of `coderzclub-api-1` on 14 Dec 2026. Nothing in this section has been applied.

| Path | What it can reach |
|---|---|
| Host `cloudflared tunnel run` (token file only; ingress lives in Cloudflare) | Origin configured in the dashboard. The API is published on `10.20.0.4:8080`. |
| `coderzclub-preview-tunnel` | Host network, explicit origin `http://10.20.0.4:8080`. Not required for student traffic. |
| `docker-proxy` | Listens on `10.20.0.4:8080` and `:8081`, forwards to container `172.17.0.2`. `docker0` is `172.17.0.1/16`. |
| VPC `10.20.0.0/24` | Firewall `coderzclub-allow-internal` allows every protocol, including 8080 and 8081. |
| IAP `35.235.240.0/20` | Firewall `coderzclub-allow-iap-api-8080` allows TCP 8080. |
| Public internet | No allow rule for 8080 or 8081. |

Legitimate need: production cloudflared must reach the login port. Operators need the management port 8081 for readiness. The preview tunnel, other VPC guests, and IAP do not need to open login. Because `docker-proxy` terminates the connection, Tomcat's peer for all of those clients is `172.17.0.1`, not cloudflared's identity. Trusting that address would honor `CF-Connecting-IP` from any of them.

Smallest reversible boundary, for a later approved window:

1. Leave `APP_LOGIN_TRUST_FORWARDED_HEADERS=false`.
2. Put the API and the production cloudflared process on a dedicated Docker bridge. Do not publish 8080 on the host. Publish 8081 only on `10.20.0.4` for readiness.
3. Set the tunnel origin to the API container's address on that bridge. Do not attach `coderzclub-preview-tunnel`.
4. After a spoof attempt from a container outside that bridge fails to connect, the trusted-proxy CIDR may be set to the cloudflared container address `/32`. Do not use `172.17.0.0/16` or `10.20.0.0/24`.
5. Republishing 8080 on `127.0.0.1` alone stops VPC and IAP clients, but `docker-proxy` still hides the source, so it is not a sufficient trust boundary by itself.

Record the Cloudflare tunnel origin before changing it. The host has only a token file, so the origin is not in `/etc/cloudflared`.

Validation after that future change, still with trust left false:

```bash
curl -fsS http://10.20.0.4:8081/actuator/health/readiness
# from a container that is not on the new bridge:
curl -m 3 -H 'CF-Connecting-IP: 203.0.113.9' "http://<api-bridge-ip>:8080/api/login"
```

The second command must fail to connect. A 401 from that address means the boundary is not in place.

Rollback of that future change: start the parked API container with the current `10.20.0.4:8080-8081` publish, restore the tunnel origin recorded before the change, and leave trust false. Remove the extra bridge only after readiness is UP.

## Coordinated release

Merging PR #13 publishes the production Worker. The current `main` commit already has a production Workers Build, version `f473fe23-7dda-4566-8e3c-33edb0e018f5`. GitHub Actions builds an image with `push: false` and does not deploy the API. Preview builds for this branch do not replace that production version.

Pause production promotion without deleting the Worker: in Settings, Builds, set the production deploy command to `npx wrangler versions upload`. Pushes then save a version and do not make it the active deployment. Resume by setting the command back to `npx wrangler deploy`. Disconnecting Builds also leaves the current deployment in place. Do neither until the release is approved.

The Java worker does not serve login. Do not replace it for this change. Roll back the API to image `429091c7d969` and the frontend to Worker version `f473fe23-7dda-4566-8e3c-33edb0e018f5`.

Atlas free tier has no snapshot product. Before any API swap, and only in an approved window, take a logical dump with the same tool used for the staging drill:

```bash
mongodump --uri "$MONGODB_URI" --gzip --archive="coderzclub-post-import-$(date -u +%Y%m%dT%H%M%SZ).archive.gz"
```

Do not print the URI. Restore only into an isolated database:

```bash
mongorestore --uri "mongodb://127.0.0.1:27017" --gzip --archive="$ARCHIVE" \
  --nsFrom="coderzclub.*" --nsTo="coderzclub_restore_drill.*"
```

Compare `users`, `problems`, `problem_bundles`, `organizations`, and `submissions` counts, then `getIndexes()` on those collections, against the live database. `users` must still have unique indexes on `username` and `email`. Drop the scratch database afterward. Do not restore over `coderzclub`. This login change does not rewrite documents, so an application rollback does not restore Mongo.

Smoke after both sides of an approved window are live, before calling the release done:

- `GET http://10.20.0.4:8081/actuator/health/readiness` returns UP.
- `POST /api/login` with an unknown username returns 401 and `Invalid credentials`.
- The production sign-in page accepts one known account and shows the busy or rate-limit text, not an invalid-credentials message, if the API returns 503 or 429.
- A student page that does not log in still loads.

If either check fails, put the parked API container `429091c7d969` back on `10.20.0.4:8080-8081` and run `npx wrangler rollback f473fe23-7dda-4566-8e3c-33edb0e018f5 --name coderzclub`. Leave trust false. Do not restore Mongo.

## Backend and frontend together

- Ship the API and the web client in the same release. The client retries only `429` / `503` (`LOGIN_RATE_LIMITED`, `LOGIN_OVERLOADED`). It never retries `401`. A server `Retry-After` is never shortened. Jitter is added above that minimum. If `Retry-After` does not fit in the remaining 6 second budget, automatic retry stops.
- After retries are exhausted, sign-in shows the response `error` text: "Authentication service is busy. Please retry." or "Too many login attempts. Please try again shortly." It does not substitute "Invalid credentials" for those statuses. `401` still shows "Invalid credentials".
- CORS exposes `Retry-After` next to `Authorization`. Without that, the browser cannot read the header and falls back to jittered delays.
- The global API client does not retry `POST /api/login`. Only `loginWithOverloadRetry` does, and only for overload.
- Backend-first is safe: an older client shows the busy message once and does not auto-retry. Frontend-first is also safe against the current API (no 503/429 overload codes, so no extra retries) but does not add protection until the API is updated.
- Do not lower BCrypt cost. Do not enable forwarded-header trust until the ingress plan above has been applied and a spoof test from outside that bridge has failed.
