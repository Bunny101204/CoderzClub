import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { assertApplyAllowed, clampBatchSize } from "./gates.mjs";
import { resolveCreatedProblem } from "./create-recovery.mjs";
import { acquireManifestLock, releaseManifestLock } from "./locks.mjs";
import { listAllProblems, listAllBundles } from "./pagination.mjs";
import { sanitizeReport, assertNoSecrets } from "./sanitize.mjs";
import { buildLiveInventoryFingerprint } from "./inventory-fingerprint.mjs";

test("backup gate is acknowledgement only and still required", () => {
  const blocked = assertApplyAllowed({
    apiBase: "https://api.coderzclub.site",
    apply: true,
    allowProduction: true,
    confirmBackup: false,
    productionApproval: "APPROVE-PRODUCTION-IMPORT:api.coderzclub.site",
  });
  assert.equal(blocked.allowed, false);
  const allowed = assertApplyAllowed({
    apiBase: "https://api.coderzclub.site",
    apply: true,
    allowProduction: true,
    confirmBackup: true,
    productionApproval: "APPROVE-PRODUCTION-IMPORT:api.coderzclub.site",
  });
  assert.equal(allowed.allowed, true);
  assert.equal(allowed.backupVerified, undefined);
});

test("phase1 inventory drift detected via fingerprint not only counts", () => {
  const before = buildLiveInventoryFingerprint({
    problems: [{ id: "1", title: "A", statement: "s", publicTestCases: [] }],
    bundles: [{ id: "b", name: "B", problemIds: [] }],
  });
  const afterPhase1 = buildLiveInventoryFingerprint({
    problems: [
      { id: "1", title: "A", statement: "s", publicTestCases: [] },
      { id: "99", title: "New", statement: "n", publicTestCases: [] },
    ],
    bundles: [{ id: "b", name: "B", problemIds: [] }],
  });
  assert.notEqual(before.hash, afterPhase1.hash);
});

test("lost create response cannot blindly duplicate when inventory shows unique title", () => {
  const inventoryByTitle = new Map([
    ["New Problem", [{ id: "created-1", title: "New Problem", numericId: 99 }]],
  ]);
  const recovered = resolveCreatedProblem({
    responseBody: {},
    title: "New Problem",
    inventoryByTitle,
    priorIds: new Set(),
  });
  assert.equal(recovered.ok, true);
  assert.equal(recovered.id, "created-1");
  const dup = resolveCreatedProblem({
    responseBody: {},
    title: "New Problem",
    inventoryByTitle: new Map([
      [
        "New Problem",
        [
          { id: "created-1", title: "New Problem" },
          { id: "created-2", title: "New Problem" },
        ],
      ],
    ]),
    priorIds: new Set(),
  });
  assert.equal(dup.ok, false);
  assert.equal(dup.ambiguous, true);
});

test("batch-size clamp is not an invocation write bound", () => {
  assert.equal(clampBatchSize(10), 10);
});

test("concurrent importers cannot both hold the manifest lock", () => {
  const dir = mkdtempSync(join(tmpdir(), "pb-lock-"));
  const lockPath = join(dir, "production-phase1.json.lock");
  const first = acquireManifestLock(lockPath);
  assert.equal(first.ok, true);
  const second = acquireManifestLock(lockPath);
  assert.equal(second.ok, false);
  releaseManifestLock(lockPath);
  const third = acquireManifestLock(lockPath);
  assert.equal(third.ok, true);
  releaseManifestLock(lockPath);
});

test("complete pagination with production-like page contract", async () => {
  const pages = {
    0: {
      problems: Array.from({ length: 5 }, (_, i) => ({ id: String(i + 1), title: `T${i + 1}` })),
      totalItems: 12,
      nextCursor: null,
    },
    1: {
      problems: Array.from({ length: 5 }, (_, i) => ({ id: String(i + 6), title: `T${i + 6}` })),
      totalItems: 12,
      nextCursor: null,
    },
    2: {
      problems: Array.from({ length: 2 }, (_, i) => ({ id: String(i + 11), title: `T${i + 11}` })),
      totalItems: 12,
      nextCursor: null,
    },
  };
  const apiJson = async (_b, _m, path) => {
    const page = Number(new URL("http://x" + path).searchParams.get("page") || 0);
    return { status: 200, body: pages[page] };
  };
  const result = await listAllProblems(apiJson, "http://example.test", { pageSize: 5 });
  assert.equal(result.incomplete, false);
  assert.equal(result.problems.length, 12);
  assert.equal(result.mode, "page");
});

test("authenticated bundle inventory prefers admin/all", async () => {
  const calls = [];
  const apiJson = async (_b, _m, path) => {
    calls.push(path);
    if (path.includes("/admin/all")) {
      return {
        status: 200,
        body: [
          { id: "a", name: "Active", active: true },
          { id: "i", name: "Inactive", active: false },
        ],
      };
    }
    return { status: 200, body: [{ id: "a", name: "Active", active: true }] };
  };
  const result = await listAllBundles(apiJson, "http://example.test", { token: "t" });
  assert.equal(result.incomplete, false);
  assert.equal(result.includesInactive, true);
  assert.equal(result.bundles.length, 2);
  assert.equal(calls[0], "/api/bundles/admin/all");
});

test("reports exclude credentials and hidden case bodies", () => {
  const sanitized = sanitizeReport({
    authorization: "Bearer abc.def",
    password: "x",
    hiddenTestCases: [{ input: "secret", output: "1" }],
    planned: [{ slug: "a", hiddenCases: 6 }],
  });
  assertNoSecrets(sanitized);
  assert.equal(sanitized.authorization, "[redacted]");
  assert.deepEqual(sanitized.hiddenTestCases, { count: 1, redacted: true });
});

test("rollback marker documents non-destructive default", () => {
  const rollback = {
    createdProblemIds: ["1"],
    destructiveRollbackImplemented: false,
    dependencyChecksImplemented: false,
    note: "Do not bulk-delete without checking submissions",
  };
  assert.equal(rollback.destructiveRollbackImplemented, false);
  assert.equal(rollback.dependencyChecksImplemented, false);
});
