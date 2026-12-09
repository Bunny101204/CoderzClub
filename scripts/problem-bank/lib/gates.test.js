import test from "node:test";
import assert from "node:assert/strict";
import {
  assertApplyAllowed,
  assertPreflightPlanFresh,
  classifyApiBase,
  clampBatchSize,
  difficultyCaseMinimums,
  recomputePreflightPlanHash,
} from "./gates.mjs";
import { hashObject } from "./manifest.mjs";
import { COLLISION_TITLE_BY_SLUG } from "./title-map.mjs";

function freshPlan(overrides = {}) {
  const plan = {
    mode: "preflight",
    generatedAt: new Date().toISOString(),
    inventoryComplete: true,
    authenticated: true,
    apiBase: "https://api.coderzclub.site",
    environment: "production",
    host: "api.coderzclub.site",
    totals: { problems: 187, bundles: 17 },
    decisions: [],
    renameMap: { ...COLLISION_TITLE_BY_SLUG },
    bankIdentity: { bankRoot: "E:/bank" },
    inventoryFingerprint: {
      hash: "fp-1",
      problemCount: 27,
      bundleCount: 8,
      problemIds: ["1"],
      bundleIds: ["b1"],
    },
    serverIdentity: { problemCount: 27, bundleCount: 8 },
    writesAttempted: false,
    ...overrides,
  };
  plan.planHash = recomputePreflightPlanHash(plan, hashObject);
  return plan;
}

test("classifies local staging as non-production", () => {
  const local = classifyApiBase("http://127.0.0.1:8080");
  assert.equal(local.ok, true);
  assert.equal(local.production, false);
});

test("classifies production API as production", () => {
  const prod = classifyApiBase("https://api.coderzclub.site");
  assert.equal(prod.ok, true);
  assert.equal(prod.production, true);
});

test("apply refuses production without explicit allow", () => {
  const blocked = assertApplyAllowed({
    apiBase: "https://api.coderzclub.site",
    apply: true,
    allowProduction: false,
  });
  assert.equal(blocked.allowed, false);
});

test("missing production authorization fails closed", () => {
  const blocked = assertApplyAllowed({
    apiBase: "https://api.coderzclub.site",
    apply: true,
    allowProduction: true,
    confirmBackup: true,
    productionApproval: null,
  });
  assert.equal(blocked.allowed, false);
  assert.ok(blocked.reasons.some((r) => /production-approval/i.test(r)));
});

test("missing backup confirmation fails closed", () => {
  const blocked = assertApplyAllowed({
    apiBase: "https://api.coderzclub.site",
    apply: true,
    allowProduction: true,
    confirmBackup: false,
    productionApproval: "APPROVE-PRODUCTION-IMPORT:api.coderzclub.site",
  });
  assert.equal(blocked.allowed, false);
  assert.ok(blocked.reasons.some((r) => /confirm-backup/i.test(r)));
});

test("apply allows production only with full gates", () => {
  const allowed = assertApplyAllowed({
    apiBase: "https://api.coderzclub.site",
    apply: true,
    allowProduction: true,
    confirmBackup: true,
    productionApproval: "APPROVE-PRODUCTION-IMPORT:api.coderzclub.site",
  });
  assert.equal(allowed.allowed, true);
  assert.equal(allowed.production, true);
  assert.equal(allowed.createOnly, true);
});

test("dry-run is always allowed without api-base", () => {
  const dry = assertApplyAllowed({ apply: false });
  assert.equal(dry.allowed, true);
  assert.equal(dry.mode, "dry-run");
});

test("difficulty minima match curriculum", () => {
  assert.deepEqual(difficultyCaseMinimums("EASY"), { public: 2, hidden: 6 });
  assert.deepEqual(difficultyCaseMinimums("MEDIUM"), { public: 2, hidden: 12 });
  assert.deepEqual(difficultyCaseMinimums("HARD"), { public: 3, hidden: 20 });
});

test("batch size clamps to 10-20", () => {
  assert.equal(clampBatchSize(1), 10);
  assert.equal(clampBatchSize(15), 15);
  assert.equal(clampBatchSize(50), 20);
});

test("invalid or stale preflight plans fail closed", () => {
  const base = freshPlan();
  assert.equal(
    assertPreflightPlanFresh(
      { ...base, generatedAt: "2020-01-01T00:00:00.000Z" },
      {
        apiBase: base.apiBase,
        hashObject,
        liveFingerprint: base.inventoryFingerprint,
        expectedBankRoot: "E:/bank",
      },
    ).ok,
    false,
  );

  assert.equal(
    assertPreflightPlanFresh(base, {
      apiBase: "http://127.0.0.1:8080",
      hashObject,
      liveFingerprint: base.inventoryFingerprint,
      expectedBankRoot: "E:/bank",
    }).ok,
    false,
  );

  assert.equal(
    assertPreflightPlanFresh(
      { ...base, inventoryComplete: false, planHash: recomputePreflightPlanHash({ ...base, inventoryComplete: false }, hashObject) },
      {
        apiBase: base.apiBase,
        hashObject,
        liveFingerprint: base.inventoryFingerprint,
        expectedBankRoot: "E:/bank",
      },
    ).ok,
    false,
  );

  assert.equal(
    assertPreflightPlanFresh(
      { ...base, planHash: "tampered" },
      {
        apiBase: base.apiBase,
        hashObject,
        liveFingerprint: base.inventoryFingerprint,
        expectedBankRoot: "E:/bank",
      },
    ).ok,
    false,
  );
});

test("same-count inventory ID changes invalidate preflight fingerprint", () => {
  const plan = freshPlan();
  const ok = assertPreflightPlanFresh(plan, {
    apiBase: plan.apiBase,
    hashObject,
    liveFingerprint: { hash: "fp-different-same-count", problemCount: 27, bundleCount: 8 },
    expectedBankRoot: "E:/bank",
  });
  assert.equal(ok.ok, false);
  assert.ok(ok.reasons.some((r) => /fingerprint mismatch/i.test(r)));
});

test("fresh preflight required after bounded write", () => {
  const plan = freshPlan({
    generatedAt: "2026-01-01T00:00:00.000Z",
  });
  plan.planHash = recomputePreflightPlanHash(plan, hashObject);
  const result = assertPreflightPlanFresh(plan, {
    apiBase: plan.apiBase,
    hashObject,
    liveFingerprint: plan.inventoryFingerprint,
    expectedBankRoot: "E:/bank",
    lastWriteAt: "2026-01-01T01:00:00.000Z",
    now: Date.parse("2026-01-01T02:00:00.000Z"),
  });
  assert.equal(result.ok, false);
  assert.ok(result.reasons.some((r) => /older than the last bounded write/i.test(r)));
});
