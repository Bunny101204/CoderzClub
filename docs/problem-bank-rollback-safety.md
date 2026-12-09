# Problem-bank rollback safety

Automatic destructive rollback is **not implemented**.

Rollback files under `PROBLEM_BANK_STATE_DIR/rollback/` list IDs created by an import
attempt. They are evidence for operators, not a delete script.

## Required checks before any deletion

Do not delete a problem or bundle ID unless each dependency class is verified empty
or explicitly accepted by the owner:

1. Student submissions referencing the problem
2. Solved-problem / progress records
3. Rewards and points ledgers
4. Bundle membership (other bundles pointing at the problem)
5. Contest problem references / snapshots
6. Institutional assignments / grants

If any check cannot be performed reliably against the target environment, **block deletion**.

## Forward correction (preferred)

- Leave mistakenly created rows unpublished / inactive when the product supports it
- Create correctly titled curriculum rows without overwriting existing production IDs
- Re-link bundles only under explicit authorization

## Rollback eligibility

- `rollbackEligible: true` — created by this importer run and not adopted/reused
- `rollbackEligible: false` — adopted orphans, reused existing rows, or otherwise not
  safe automatic deletion candidates

Filesystem import locks protect the shared state directory only. They are not a
distributed server-side lock on the API or database.
