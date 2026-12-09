# Problem-bank production import (hardened importer)

This document describes the hardened importer on branch
`fix/problem-bank-production-import`. It does **not** authorize a production apply.

## Design guarantees

1. Environment-specific manifests (`<env>-phaseN.json`) bound to `apiBase` + host.
2. Staging/legacy manifests are rejected against production.
3. Recorded IDs are verified live before resume skips.
4. Content hashes must match before `skipped-unchanged`.
5. Atomic manifest + rollback persistence after each successful create/reuse.
6. Interrupt/resume via per-operation manifest updates.
7. Batch size clamped to 10–20.
8. Full catalog pagination (page/size and cursor/`nextCursor`).
9. Fail-closed on auth errors, incomplete inventory, ambiguous identity.
10. Ambiguous POST responses do not retry create; recovery is inventory-based and fail-closed.
11. Read-only preflight reconciles live titles with private definitions.
12. Production gates: `--allow-production`, `--confirm-backup`, `--production-approval`.
13. Preflight plan freshness/integrity required before production apply.
14. Bundle membership/order checked; no auto-repair on production.
15. Rollback files list only IDs created by the new import.
16. Sanitized reports omit credentials, hidden tests, and reference solutions.

## Production create-only policy

Production imports never automatic PATCH/overwrite/delete. Title collisions require
manual review or an intentional renamed create after preflight. Full judging-contract
REUSE cannot be proven from the public API (hidden cases are not exposed).

## Exactly-once limitation

The backend `POST /api/problems` does not return an idempotency key. If the HTTP
response is lost after insert, a naive retry can duplicate. This importer refuses
blind retries and fail-closes on ambiguous create responses instead of claiming
exactly-once creation.
