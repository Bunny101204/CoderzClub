import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  assertManifestUsable,
  bindManifest,
  emptyManifest,
  writeManifestAtomic,
  MANIFEST_VERSION,
} from "./manifest.mjs";

test("rejects staging manifest against production", () => {
  const staging = emptyManifest({
    apiBase: "http://127.0.0.1:8080",
    environment: "staging",
    host: "127.0.0.1",
  });
  const result = assertManifestUsable(staging, {
    apiBase: "https://api.coderzclub.site",
    environment: "production",
    host: "api.coderzclub.site",
  });
  assert.equal(result.ok, false);
  assert.ok(result.reasons.some((r) => /staging|environment/i.test(r)));
});

test("rejects legacy unbound manifests on production", () => {
  const legacy = { problems: { a: { id: "1" } }, bundles: {} };
  const result = assertManifestUsable(legacy, {
    apiBase: "https://api.coderzclub.site",
    environment: "production",
    host: "api.coderzclub.site",
  });
  assert.equal(result.ok, false);
});

test("accepts matching production manifest", () => {
  const manifest = emptyManifest({
    apiBase: "https://api.coderzclub.site",
    environment: "production",
    host: "api.coderzclub.site",
  });
  const result = assertManifestUsable(manifest, {
    apiBase: "https://api.coderzclub.site",
    environment: "production",
    host: "api.coderzclub.site",
  });
  assert.equal(result.ok, true);
  assert.equal(manifest.version, MANIFEST_VERSION);
});

test("atomic manifest persistence replaces file contents", () => {
  const dir = mkdtempSync(join(tmpdir(), "pb-manifest-"));
  const file = join(dir, "production-phase1.json");
  const first = bindManifest(null, {
    apiBase: "https://api.coderzclub.site",
    environment: "production",
    host: "api.coderzclub.site",
  });
  first.problems.demo = { id: "abc", hash: "1" };
  writeManifestAtomic(file, first);
  assert.equal(existsSync(file), true);

  const second = bindManifest(first, {
    apiBase: "https://api.coderzclub.site",
    environment: "production",
    host: "api.coderzclub.site",
  });
  second.problems.demo = { id: "abc", hash: "2" };
  writeManifestAtomic(file, second);
  const loaded = JSON.parse(readFileSync(file, "utf8"));
  assert.equal(loaded.problems.demo.hash, "2");
  assert.equal(loaded.environment, "production");
});
