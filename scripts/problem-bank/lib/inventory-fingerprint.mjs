import { createHash } from "node:crypto";
import { publicContentHash, stable } from "./canonicalize.mjs";
import { COLLISION_TITLE_BY_SLUG } from "./title-map.mjs";

function digest(value) {
  return createHash("sha256").update(JSON.stringify(stable(value))).digest("hex");
}

/**
 * Stable fingerprint of live catalog identity + visibility.
 * Same aggregate counts with different IDs/content produce different fingerprints.
 */
export function buildLiveInventoryFingerprint({ problems = [], bundles = [] } = {}) {
  const problemRows = [...problems]
    .map((p) => ({
      id: String(p.id),
      title: String(p.title || ""),
      availability: String(p.availability || "PUBLIC"),
      organizationId: p.organizationId == null ? null : String(p.organizationId),
      publicHash: publicContentHash(p),
    }))
    .sort((a, b) => a.id.localeCompare(b.id));

  const bundleRows = [...bundles]
    .map((b) => ({
      id: String(b.id),
      name: String(b.name || ""),
      category: String(b.category || ""),
      active: b.active !== false && b.isActive !== false,
      visibility: String(b.visibility || "PUBLIC"),
      problemIds: (b.problemIds || []).map(String),
    }))
    .sort((a, b) => a.id.localeCompare(b.id));

  const payload = {
    problemIds: problemRows.map((r) => r.id),
    bundleIds: bundleRows.map((r) => r.id),
    problems: problemRows,
    bundles: bundleRows,
  };
  return {
    algorithm: "sha256-v1",
    hash: digest(payload),
    problemCount: problemRows.length,
    bundleCount: bundleRows.length,
    problemIds: payload.problemIds,
    bundleIds: payload.bundleIds,
  };
}

export function buildBankIdentity({ bankRoot, phases, phaseSummaries }) {
  return {
    bankRoot,
    phases: [...phases],
    phaseSummaries,
    renameMap: { ...COLLISION_TITLE_BY_SLUG },
  };
}

export function buildPreflightIntegrityPayload(plan) {
  return {
    apiBase: plan.apiBase,
    environment: plan.environment,
    host: plan.host,
    totals: plan.totals,
    decisions: plan.decisions,
    renameMap: plan.renameMap || COLLISION_TITLE_BY_SLUG,
    bankIdentity: plan.bankIdentity || null,
    inventoryFingerprint: plan.inventoryFingerprint || null,
  };
}
