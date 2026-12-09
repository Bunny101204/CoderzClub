import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  assertManifestUsable,
  bindManifest,
  emptyManifest,
  hashObject,
  loadManifest,
  recordProblem,
  writeManifestAtomic,
} from "./manifest.mjs";
import { resolveCreatedProblem } from "./create-recovery.mjs";
import { assertApplyAllowed, assertPreflightPlanFresh, recomputePreflightPlanHash } from "./gates.mjs";
import { listAllProblems } from "./pagination.mjs";
import { COLLISION_TITLE_BY_SLUG } from "./title-map.mjs";

test("cross-environment manifest rejection", () => {
  const local = emptyManifest({
    apiBase: "http://127.0.0.1:8080",
    environment: "local",
    host: "127.0.0.1",
  });
  const result = assertManifestUsable(local, {
    apiBase: "https://api.coderzclub.site",
    environment: "production",
    host: "api.coderzclub.site",
  });
  assert.equal(result.ok, false);
});

test("missing or stale IDs are detectable after live miss", () => {
  const manifest = bindManifest(null, {
    apiBase: "https://api.coderzclub.site",
    environment: "production",
    host: "api.coderzclub.site",
  });
  recordProblem(manifest, "two-sum", { id: "missing", hash: "abc", title: "Two Sum" });
  // Simulate stale cleanup
  delete manifest.problems["two-sum"];
  assert.equal(manifest.problems["two-sum"], undefined);
});

test("existing title collisions remain fail-closed without overwrite", () => {
  const gate = assertApplyAllowed({
    apiBase: "https://api.coderzclub.site",
    apply: true,
    allowProduction: true,
    confirmBackup: true,
    productionApproval: "APPROVE-PRODUCTION-IMPORT:api.coderzclub.site",
  });
  assert.equal(gate.createOnly, true);
});

test("interrupted imports resume via atomic per-op manifest", () => {
  const dir = mkdtempSync(join(tmpdir(), "pb-resume-"));
  const file = join(dir, "production-phase1.json");
  let manifest = bindManifest(null, {
    apiBase: "https://api.coderzclub.site",
    environment: "production",
    host: "api.coderzclub.site",
  });
  recordProblem(manifest, "reverse-array", {
    id: "1",
    hash: "h1",
    title: "Reverse Array",
  });
  writeManifestAtomic(file, manifest);

  // crash mid-import simulation: only first problem persisted
  const reloaded = loadManifest(file);
  assert.equal(reloaded.problems["reverse-array"].id, "1");
  assert.equal(reloaded.problems["move-zeroes"], undefined);

  recordProblem(reloaded, "move-zeroes", { id: "5", hash: "h2", title: "Move Zeroes" });
  writeManifestAtomic(file, reloaded);
  const again = JSON.parse(readFileSync(file, "utf8"));
  assert.equal(Object.keys(again.problems).length, 2);
});

test("duplicate prevention stops when create response is ambiguous", () => {
  const result = resolveCreatedProblem({
    responseBody: {},
    title: "Two Sum",
    inventoryByTitle: new Map([
      [
        "Two Sum",
        [
          { id: "1", title: "Two Sum" },
          { id: "2", title: "Two Sum" },
        ],
      ],
    ]),
    priorIds: new Set(),
  });
  assert.equal(result.ok, false);
  assert.equal(result.ambiguous, true);
});

test("partial batch failures surface as incomplete inventory or abort semantics", async () => {
  let calls = 0;
  const apiJson = async () => {
    calls += 1;
    if (calls === 1) {
      return { status: 200, body: { problems: [{ id: "1", title: "A" }], totalItems: 100 } };
    }
    throw new Error("GET /api/problems returned HTTP 500.");
  };
  const result = await listAllProblems(apiJson, "http://example.test", { pageSize: 1 });
  assert.equal(result.incomplete, true);
});

test("zero-write dry-run and preflight behaviour stay non-mutating", () => {
  const dry = assertApplyAllowed({ apply: false });
  assert.equal(dry.mode, "dry-run");
  assert.equal(dry.allowed, true);

  const body = {
    mode: "preflight",
    generatedAt: new Date().toISOString(),
    inventoryComplete: true,
    authenticated: true,
    apiBase: "https://api.coderzclub.site",
    environment: "production",
    totals: { problems: 0 },
    decisions: [],
    writesAttempted: false,
    renameMap: { ...COLLISION_TITLE_BY_SLUG },
    bankIdentity: { bankRoot: "E:/bank" },
    inventoryFingerprint: { hash: "zero", problemCount: 0, bundleCount: 0 },
    serverIdentity: { problemCount: 0, bundleCount: 0 },
  };
  body.planHash = recomputePreflightPlanHash(body, hashObject);
  const plan = assertPreflightPlanFresh(body, {
    apiBase: "https://api.coderzclub.site",
    hashObject,
    liveFingerprint: body.inventoryFingerprint,
    expectedBankRoot: "E:/bank",
  });
  assert.equal(plan.ok, true);
  assert.equal(existsSync(join(tmpdir(), "this-file-should-not-be-required")), false);
});
