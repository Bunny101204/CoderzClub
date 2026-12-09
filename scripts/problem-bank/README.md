# DSA problem-bank seeder (hardened)

Safe authenticated import for the curated curriculum in
`docs/problem-bank-curriculum.md`.

## Layout

- Public curriculum + this CLI live in the repository.
- Private oracles / hidden cases live in an **external** gitignored bank
  (`PROBLEM_BANK_ROOT`, default `<repo>/.local/problem-bank`).
- Generated manifests, reports, preflight plans, and rollback files live in
  `PROBLEM_BANK_STATE_DIR` (default `<repo>/.local/problem-bank-state`).

Optional worktree path file (gitignored): `.local/problem-bank-paths.env`

```
PROBLEM_BANK_ROOT=E:\Hustle\CoderzClub\.local\problem-bank
PROBLEM_BANK_STATE_DIR=E:\Hustle\CoderzClub-problem-bank-import\.local\problem-bank-state
```

## Safety model

- Production hosts refused unless `--allow-production`, `--confirm-backup`, and
  `--production-approval APPROVE-PRODUCTION-IMPORT:<host>` are all supplied.
- `--confirm-backup` is an **operator acknowledgement**, not independently verified
  backup evidence.
- Production apply also requires a fresh `--preflight-plan` whose `planHash` and
  inventory fingerprint still match the live catalog (regenerate after each phase).
- Environment-bound manifests; staging/legacy manifests are rejected for production.
- Production default is **create-only** (no automatic PATCH/overwrite/delete).
- Manifests persist atomically after each successful create/reuse; a lockfile
  prevents concurrent writers on the same phase manifest.
- `--batch-size` only chunks/abort-groups work inside one phase apply.
  Use `--max-writes N` to bound creates per invocation.
- Collision titles use a stable slug map (not a generic suffix). Private bank
  definitions stay unchanged; the importer posts mapped titles.
- `skipped-unchanged` requires admin detail with hidden-test equivalence.
- Orphans are never auto-adopted; use explicit `--adopt-orphan slug=id` after
  manual verification (`rollbackEligible=false`).
- Regenerate **authenticated** preflight after every bounded write.
- Reports are sanitized (no credentials, hidden tests, or reference solutions).
- Rollback files list created IDs only and do **not** auto-delete. See
  `docs/problem-bank-rollback-safety.md`.
- Separate backend issue (out of scope here): `POST /api/bundles` is covered by
  a broad `permitAll` matcher in `SecurityConfig` and can return HTTP 500 for
  unauthenticated callers instead of 401/403.

## Commands

```powershell
# Guard + hardening unit tests (mocked)
npm run test:problem-bank:guards

# Offline oracle verification for one phase
$env:PROBLEM_BANK_ROOT="E:\Hustle\CoderzClub\.local\problem-bank"
npm run problem-bank:verify -- --phase 1

# Dry-run plan (default; no writes)
npm run problem-bank:seed -- --phase 1

# Read-only production preflight (no writes)
npm run problem-bank:preflight -- --api-base https://api.coderzclub.site --all-phases

# Apply to isolated staging only
$env:PROBLEM_BANK_CREDENTIALS_FILE="C:\secure\staging-admin.json"
npm run problem-bank:seed -- --apply --api-base http://127.0.0.1:8080 --phase 1 --batch-size 10
```

### Production apply (NOT authorized in this session — do not run)

```powershell
npm run problem-bank:seed -- --apply --api-base https://api.coderzclub.site --phase 1 `
  --allow-production --confirm-backup `
  --production-approval APPROVE-PRODUCTION-IMPORT:api.coderzclub.site `
  --preflight-plan .local/problem-bank-state/preflight/production-preflight-all.json `
  --batch-size 10
```
