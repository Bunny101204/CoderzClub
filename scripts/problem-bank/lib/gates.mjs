import { buildPreflightIntegrityPayload } from "./inventory-fingerprint.mjs";
import { COLLISION_TITLE_BY_SLUG } from "./title-map.mjs";

const PRODUCTION_HOST_RE =
  /(^|\.)coderzclub\.site$|(^|\.)mongodb\.net$|mongodb\+srv:\/\//i;

export function classifyApiBase(apiBase) {
  if (!apiBase || typeof apiBase !== "string") {
    return { ok: false, reason: "api-base is required for apply" };
  }
  let url;
  try {
    url = new URL(apiBase);
  } catch {
    return { ok: false, reason: "api-base is not a valid URL" };
  }
  if (!["http:", "https:"].includes(url.protocol)) {
    return { ok: false, reason: "api-base must be http(s)" };
  }
  const host = url.hostname.toLowerCase();
  const production =
    host === "api.coderzclub.site" ||
    host === "coderzclub.site" ||
    host === "www.coderzclub.site" ||
    PRODUCTION_HOST_RE.test(apiBase);
  return { ok: true, url: url.toString().replace(/\/$/, ""), production, host };
}

export function assertApplyAllowed({
  apiBase,
  allowProduction = false,
  apply = false,
  confirmBackup = false,
  productionApproval = null,
  allowProductionOverwrite = false,
}) {
  if (!apply) return { allowed: true, mode: "dry-run" };
  const classified = classifyApiBase(apiBase);
  if (!classified.ok) {
    return { allowed: false, reasons: [classified.reason] };
  }
  const reasons = [];
  if (classified.production && !allowProduction) {
    reasons.push(
      `refusing production api-base ${classified.host}; pass --allow-production only after backup and owner approval`,
    );
  }
  if (classified.production && allowProduction && !confirmBackup) {
    reasons.push("production apply requires --confirm-backup after a verified database backup");
  }
  if (classified.production && allowProduction) {
    const expected = `APPROVE-PRODUCTION-IMPORT:${classified.host}`;
    if (productionApproval !== expected) {
      reasons.push(`production apply requires --production-approval ${expected}`);
    }
  }
  if (classified.production && allowProductionOverwrite) {
    reasons.push(
      "production overwrite/PATCH is not authorized by default; refuse --allow-production-overwrite",
    );
  }
  if (reasons.length) {
    return { allowed: false, reasons };
  }
  return {
    allowed: true,
    mode: "apply",
    apiBase: classified.url,
    production: classified.production,
    host: classified.host,
    createOnly: classified.production ? true : !allowProductionOverwrite,
  };
}

export function difficultyCaseMinimums(difficulty) {
  const d = String(difficulty || "").toUpperCase();
  if (d === "HARD") return { public: 3, hidden: 20 };
  if (d === "MEDIUM") return { public: 2, hidden: 12 };
  return { public: 2, hidden: 6 };
}

export function clampBatchSize(value, { min = 10, max = 20, fallback = 10 } = {}) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.trunc(n)));
}

export function recomputePreflightPlanHash(plan, hashObject) {
  return hashObject(buildPreflightIntegrityPayload(plan));
}

/**
 * Freshness + integrity checks for preflight plans.
 * liveFingerprint.hash must match plan.inventoryFingerprint.hash (same-count ID swaps fail).
 * confirmBackup remains acknowledgement-only.
 * requireFreshAfterWrites: plans used after a bounded write must be newer than lastWriteAt.
 */
export function assertPreflightPlanFresh(
  plan,
  {
    now = Date.now(),
    maxAgeMs = 24 * 60 * 60 * 1000,
    apiBase,
    liveInventory = null,
    liveFingerprint = null,
    hashObject = null,
    lastWriteAt = null,
    expectedRenameMap = COLLISION_TITLE_BY_SLUG,
    expectedBankRoot = null,
  } = {},
) {
  const reasons = [];
  if (!plan || typeof plan !== "object") {
    return { ok: false, reasons: ["preflight plan missing"] };
  }
  if (!plan.generatedAt) reasons.push("preflight plan missing generatedAt");
  const generated = Date.parse(plan.generatedAt);
  if (!Number.isFinite(generated)) reasons.push("preflight plan generatedAt is invalid");
  else if (now - generated > maxAgeMs) reasons.push("preflight plan is stale");
  if (plan.inventoryComplete !== true) reasons.push("preflight plan inventory is incomplete");
  if (plan.mode && plan.mode !== "preflight") reasons.push("plan mode must be preflight");
  if (plan.authenticated !== true) {
    reasons.push("preflight must be generated with authenticated admin access");
  }
  const target = String(apiBase || "").replace(/\/$/, "");
  const planBase = String(plan.apiBase || "").replace(/\/$/, "");
  if (target && planBase && target !== planBase) {
    reasons.push(`preflight plan apiBase ${planBase} does not match apply target ${target}`);
  }
  if (!plan.planHash) reasons.push("preflight plan missing planHash");
  if (plan.writesAttempted) reasons.push("preflight plan claims writes; refuse");
  if (!plan.inventoryFingerprint?.hash) {
    reasons.push("preflight plan missing inventoryFingerprint.hash");
  }
  if (typeof hashObject === "function" && plan.planHash) {
    const expected = recomputePreflightPlanHash(plan, hashObject);
    if (expected !== plan.planHash) {
      reasons.push("preflight planHash does not match plan contents (integrity failure)");
    }
  }
  if (liveFingerprint?.hash && plan.inventoryFingerprint?.hash) {
    if (liveFingerprint.hash !== plan.inventoryFingerprint.hash) {
      reasons.push(
        "preflight inventory fingerprint mismatch versus live catalog (IDs/content/visibility changed); regenerate authenticated preflight",
      );
    }
  } else if (liveInventory) {
    // Backward-compatible count check only when fingerprint absent on live side.
    const plannedProblems = plan.serverIdentity?.problemCount;
    const plannedBundles = plan.serverIdentity?.bundleCount;
    if (
      Number.isFinite(plannedProblems) &&
      Number(plannedProblems) !== Number(liveInventory.problemCount)
    ) {
      reasons.push(
        `preflight inventory fingerprint stale: plan problemCount=${plannedProblems} live=${liveInventory.problemCount}`,
      );
    }
    if (
      Number.isFinite(plannedBundles) &&
      Number(plannedBundles) !== Number(liveInventory.bundleCount)
    ) {
      reasons.push(
        `preflight inventory fingerprint stale: plan bundleCount=${plannedBundles} live=${liveInventory.bundleCount}`,
      );
    }
  }
  if (lastWriteAt) {
    const lastWrite = Date.parse(lastWriteAt);
    if (Number.isFinite(lastWrite) && Number.isFinite(generated) && generated <= lastWrite) {
      reasons.push(
        "preflight is older than the last bounded write; regenerate authenticated preflight before resuming",
      );
    }
  }
  const planMap = plan.renameMap || {};
  for (const [slug, title] of Object.entries(expectedRenameMap)) {
    if (planMap[slug] !== title) {
      reasons.push(`preflight renameMap mismatch for slug ${slug}`);
      break;
    }
  }
  if (expectedBankRoot && plan.bankIdentity?.bankRoot && plan.bankIdentity.bankRoot !== expectedBankRoot) {
    reasons.push("preflight bankIdentity.bankRoot does not match PROBLEM_BANK_ROOT");
  }
  if (plan.environment && target) {
    // environment binding already implied by apiBase; keep explicit host check when present
  }
  return { ok: reasons.length === 0, reasons };
}
