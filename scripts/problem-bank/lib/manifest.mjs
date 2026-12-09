import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { createHash } from "node:crypto";

export const MANIFEST_VERSION = 2;

export function environmentLabel(classified) {
  if (!classified?.ok) return "unknown";
  if (classified.production) return "production";
  const host = String(classified.host || "").toLowerCase();
  if (host === "127.0.0.1" || host === "localhost" || host.endsWith(".local")) return "local";
  if (host.includes("staging") || host.includes("stg")) return "staging";
  return "remote";
}

export function emptyManifest({ apiBase, environment, host }) {
  const now = new Date().toISOString();
  return {
    version: MANIFEST_VERSION,
    apiBase: String(apiBase || "").replace(/\/$/, ""),
    environment,
    host,
    createdAt: now,
    updatedAt: now,
    problems: {},
    bundles: {},
  };
}

export function manifestPathFor(manifestsDir, { environment, phase }) {
  return resolve(manifestsDir, `${environment}-phase${phase}.json`);
}

export function loadManifest(filePath) {
  if (!existsSync(filePath)) return null;
  return JSON.parse(readFileSync(filePath, "utf8"));
}

/**
 * Fail-closed binding checks: reject cross-environment / wrong-host manifests.
 * Staging-shaped manifests (missing env metadata or env=staging) cannot target production.
 */
export function assertManifestUsable(manifest, { apiBase, environment, host, allowLegacy = false }) {
  const reasons = [];
  if (!manifest || typeof manifest !== "object") {
    return { ok: false, reasons: ["manifest missing or invalid"] };
  }

  const targetBase = String(apiBase || "").replace(/\/$/, "");
  const manifestBase = String(manifest.apiBase || "").replace(/\/$/, "");
  const manifestEnv = manifest.environment;
  const manifestHost = manifest.host;

  const looksLegacy = manifest.version == null && !manifestEnv && !manifestBase;
  if (looksLegacy) {
    if (environment === "production") {
      reasons.push("legacy/staging manifest lacks environment binding; refusing production use");
    } else if (!allowLegacy) {
      reasons.push("legacy manifest rejected; recreate with environment binding");
    }
  }

  if (manifestEnv && manifestEnv !== environment) {
    reasons.push(`manifest environment ${manifestEnv} does not match target ${environment}`);
  }
  if (environment === "production" && (manifestEnv === "staging" || manifestEnv === "local")) {
    reasons.push("staging/local manifest cannot be applied to production");
  }
  if (manifestBase && targetBase && manifestBase !== targetBase) {
    reasons.push(`manifest apiBase ${manifestBase} does not match target ${targetBase}`);
  }
  if (manifestHost && host && String(manifestHost).toLowerCase() !== String(host).toLowerCase()) {
    reasons.push(`manifest host ${manifestHost} does not match target ${host}`);
  }
  if (environment === "production" && !manifestEnv && !looksLegacy) {
    reasons.push("production target requires manifest.environment=production");
  }

  return { ok: reasons.length === 0, reasons, legacy: looksLegacy };
}

export function bindManifest(manifest, { apiBase, environment, host }) {
  const next = manifest && typeof manifest === "object" ? structuredClone(manifest) : emptyManifest({ apiBase, environment, host });
  next.version = MANIFEST_VERSION;
  next.apiBase = String(apiBase || "").replace(/\/$/, "");
  next.environment = environment;
  next.host = host;
  next.problems = next.problems || {};
  next.bundles = next.bundles || {};
  if (!next.createdAt) next.createdAt = new Date().toISOString();
  next.updatedAt = new Date().toISOString();
  return next;
}

/** Atomic replace: write temp then rename. */
export function writeManifestAtomic(filePath, manifest) {
  mkdirSync(dirname(filePath), { recursive: true });
  const tmp = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  const payload = JSON.stringify(manifest, null, 2);
  writeFileSync(tmp, payload, "utf8");
  try {
    renameSync(tmp, filePath);
  } catch (error) {
    try {
      unlinkSync(tmp);
    } catch {
      /* ignore */
    }
    throw error;
  }
}

export function recordProblem(manifest, slug, entry) {
  manifest.problems[slug] = { ...entry, updatedAt: new Date().toISOString() };
  manifest.updatedAt = new Date().toISOString();
}

export function recordBundle(manifest, category, entry) {
  manifest.bundles[category] = { ...entry, updatedAt: new Date().toISOString() };
  manifest.updatedAt = new Date().toISOString();
}

export function hashObject(value) {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}
