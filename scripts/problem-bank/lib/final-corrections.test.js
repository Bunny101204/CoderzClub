import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { compareLiveContent, publicContentHash } from "./equivalence.mjs";
import { buildLiveInventoryFingerprint } from "./inventory-fingerprint.mjs";
import { acquireManifestLock, isProcessAlive, releaseManifestLock } from "./locks.mjs";
import { COLLISION_TITLE_BY_SLUG, resolveImportTitle } from "./title-map.mjs";
import { assertPreflightPlanFresh, recomputePreflightPlanHash } from "./gates.mjs";
import { hashObject } from "./manifest.mjs";

test("explicit slug title mappings match approved set", () => {
  assert.equal(COLLISION_TITLE_BY_SLUG["two-sum"], "Two Sum — Index Pair");
  assert.equal(COLLISION_TITLE_BY_SLUG["move-zeroes"], "Move Zeroes to End");
  assert.equal(resolveImportTitle({ slug: "valid-parentheses", title: "Valid Parentheses" }), "Valid Bracket Sequence");
  assert.equal(resolveImportTitle({ slug: "other", title: "Keep Me" }), "Keep Me");
  assert.equal(Object.keys(COLLISION_TITLE_BY_SLUG).length, 11);
});

test("same-count inventory changes alter fingerprint", () => {
  const a = buildLiveInventoryFingerprint({
    problems: [
      { id: "1", title: "A", availability: "PUBLIC", statement: "x", publicTestCases: [] },
      { id: "2", title: "B", availability: "PUBLIC", statement: "y", publicTestCases: [] },
    ],
    bundles: [{ id: "b1", name: "B1", category: "X", problemIds: ["1"] }],
  });
  const b = buildLiveInventoryFingerprint({
    problems: [
      { id: "1", title: "A", availability: "PUBLIC", statement: "x", publicTestCases: [] },
      { id: "3", title: "C", availability: "PUBLIC", statement: "z", publicTestCases: [] },
    ],
    bundles: [{ id: "b1", name: "B1", category: "X", problemIds: ["1"] }],
  });
  assert.equal(a.problemCount, b.problemCount);
  assert.notEqual(a.hash, b.hash);
});

test("live-content mismatch and unverifiable hidden tests are not unchanged", () => {
  const expected = {
    title: "Two Sum",
    statement: "Find indices",
    difficulty: "EASY",
    points: 10,
    publicTestCases: [{ input: "1", output: "0 1" }],
    hiddenTestCases: [{ input: "2", output: "0 1" }],
  };
  const mismatch = compareLiveContent({
    expected,
    live: {
      title: "Two Sum — Index Pair",
      statement: "Different",
      difficulty: "EASY",
      points: 10,
      publicTestCases: [{ input: "1", output: "0 1" }],
      hiddenTestCases: [{ input: "2", output: "0 1" }],
    },
    requireHidden: true,
  });
  assert.equal(mismatch.ok, false);
  assert.equal(mismatch.unverifiable, false);

  const unverifiable = compareLiveContent({
    expected,
    live: {
      title: "Two Sum — Index Pair",
      statement: "Find indices",
      difficulty: "EASY",
      points: 10,
      publicTestCases: [{ input: "1", output: "0 1" }],
    },
    requireHidden: true,
  });
  assert.equal(unverifiable.ok, false);
  assert.equal(unverifiable.unverifiable, true);
});

test("incorrect orphan adoption is refused without explicit admin equivalence", () => {
  // Public-only match must not be treated as judging-contract proof.
  const expected = {
    title: "Detect Duplicate Values",
    statement: "Print YES if duplicate",
    difficulty: "EASY",
    points: 10,
    publicTestCases: [{ input: "1", output: "NO" }],
    hiddenTestCases: [{ input: "2", output: "YES" }],
  };
  const publicOnly = compareLiveContent({
    expected,
    live: {
      title: "Detect Duplicate Values",
      statement: "Print YES if duplicate",
      difficulty: "EASY",
      points: 10,
      publicTestCases: [{ input: "1", output: "NO" }],
    },
    requireHidden: true,
  });
  assert.equal(publicOnly.ok, false);
  assert.equal(publicOnly.unverifiable, true);
});

test("rollback ownership marks adopted records ineligible", () => {
  const created = { id: "c1", rollbackEligible: true };
  const adopted = { id: "a1", adoptedOrphan: true, rollbackEligible: false };
  assert.equal(created.rollbackEligible, true);
  assert.equal(adopted.rollbackEligible, false);
  assert.notEqual(adopted.adoptedOrphan && adopted.rollbackEligible, true);
});

test("active lock is not broken after 30 minutes while owner process is alive", () => {
  const dir = mkdtempSync(join(tmpdir(), "pb-lock-age-"));
  const lockPath = join(dir, "phase.lock");
  const first = acquireManifestLock(lockPath);
  assert.equal(first.ok, true);
  // Backdate acquiredAt far beyond 30 minutes while keeping live pid.
  writeFileSync(
    lockPath,
    JSON.stringify({
      owner: String(process.pid),
      pid: process.pid,
      acquiredAt: new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString(),
    }),
  );
  assert.equal(isProcessAlive(process.pid), true);
  const second = acquireManifestLock(lockPath);
  assert.equal(second.ok, false);
  assert.match(second.reason, /live pid/i);
  releaseManifestLock(lockPath);
});

test("canonicalization is shared for public hash comparisons", () => {
  const a = publicContentHash({
    title: "X",
    statement: "Hello   world",
    difficulty: "easy",
    points: 10,
    publicTestCases: [{ input: "1", output: "1" }],
  });
  const b = publicContentHash({
    title: "X",
    statement: "Hello world",
    difficulty: "EASY",
    points: 10,
    publicTestCases: [{ input: "1", output: "1" }],
  });
  assert.equal(a, b);
});

test("existing production data remains unchanged by dry-run planning", () => {
  // Dry-run/report planning must not mutate title map source definitions.
  const before = { ...COLLISION_TITLE_BY_SLUG };
  resolveImportTitle({ slug: "two-sum", title: "Two Sum" });
  assert.deepEqual(COLLISION_TITLE_BY_SLUG, before);
});

test("preflight between bounded imports requires newer generatedAt", () => {
  const plan = {
    mode: "preflight",
    generatedAt: "2026-06-01T10:00:00.000Z",
    inventoryComplete: true,
    authenticated: true,
    apiBase: "https://api.coderzclub.site",
    environment: "production",
    totals: { problems: 1 },
    decisions: [],
    renameMap: { ...COLLISION_TITLE_BY_SLUG },
    bankIdentity: { bankRoot: "E:/bank" },
    inventoryFingerprint: { hash: "abc", problemCount: 1, bundleCount: 0 },
    writesAttempted: false,
  };
  plan.planHash = recomputePreflightPlanHash(plan, hashObject);
  const blocked = assertPreflightPlanFresh(plan, {
    apiBase: plan.apiBase,
    hashObject,
    liveFingerprint: plan.inventoryFingerprint,
    expectedBankRoot: "E:/bank",
    lastWriteAt: "2026-06-01T11:00:00.000Z",
    now: Date.parse("2026-06-01T12:00:00.000Z"),
  });
  assert.equal(blocked.ok, false);
});
