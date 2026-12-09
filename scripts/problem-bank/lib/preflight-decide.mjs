import { compareLiveContent, publicContentHash, bundlesEqualOrdered } from "./equivalence.mjs";
import { contentHash } from "./hash.mjs";
import { COLLISION_TITLE_BY_SLUG, resolveImportTitle } from "./title-map.mjs";

/**
 * Decide one curriculum problem against live inventory + admin detail fetcher.
 * Rename mappings apply only when the original-title live row is a genuinely
 * different judging contract (or absent with no equivalent mapped title).
 */
export async function decideProblemPreflight({
  problem,
  phase,
  inventoryByTitle,
  fetchAdminDetail,
}) {
  const importTitle = resolveImportTitle(problem);
  const mappedTitle = COLLISION_TITLE_BY_SLUG[problem.slug] || null;
  const matchesOriginal = inventoryByTitle.get(problem.title) || [];
  const matchesMapped =
    mappedTitle && mappedTitle !== problem.title ? inventoryByTitle.get(mappedTitle) || [] : [];

  const base = {
    phase,
    slug: problem.slug,
    title: problem.title,
    importTitle,
    mappedTitle,
    rollbackEligible: false,
    contentHash: contentHash(problem, { titleOverride: problem.title }),
    publicHash: publicContentHash(problem, { titleOverride: problem.title, adminContract: true }),
  };

  if (matchesOriginal.length > 1 || matchesMapped.length > 1) {
    return {
      ...base,
      decision: "MANUAL REVIEW",
      action: "block",
      reason: "ambiguous title collision (multiple live rows)",
      liveIds: [...matchesOriginal, ...matchesMapped].map((m) => m.id),
    };
  }

  async function verifyMatch(match, titleUsed) {
    const detail = await fetchAdminDetail(match.id);
    if (detail.status === 401 || detail.status === 403) {
      return {
        ...base,
        decision: "MANUAL REVIEW",
        action: "block",
        reason: `unauthorized admin detail HTTP ${detail.status}`,
        liveId: String(match.id),
        liveNumericId: match.numericId,
      };
    }
    if (detail.status === 404 || !detail.body) {
      return {
        ...base,
        decision: "MANUAL REVIEW",
        action: "block",
        reason: detail.status === 404 ? "admin detail missing" : "admin detail unavailable",
        liveId: String(match.id),
        liveNumericId: match.numericId,
        httpStatus: detail.status,
      };
    }
    const cmp = compareLiveContent({
      expected: problem,
      live: detail.body,
      requireHidden: true,
    });
    if (cmp.ok) {
      return {
        ...base,
        decision: "EQUIVALENT",
        action: "reuse-equivalent",
        reason: "admin judging-contract equivalence verified (including hidden tests)",
        liveId: String(match.id),
        liveNumericId: match.numericId ?? detail.body.numericId,
        liveTitle: detail.body.title,
        titleUsed,
        rollbackEligible: false,
        ownership: "existing-record",
        hash: cmp.hash,
        mismatchedFields: [],
      };
    }
    return {
      ...base,
      decision: cmp.unverifiable ? "UNVERIFIABLE" : "CONFLICT",
      action: "block",
      reason: cmp.reason,
      liveId: String(match.id),
      liveNumericId: match.numericId ?? detail.body.numericId,
      liveTitle: detail.body.title,
      titleUsed,
      mismatchedFields: cmp.mismatchedFields || [],
      unverifiable: Boolean(cmp.unverifiable),
    };
  }

  // 1) Prefer verifying the original curriculum title first.
  if (matchesOriginal.length === 1) {
    const verified = await verifyMatch(matchesOriginal[0], "original");
    if (verified.action === "reuse-equivalent") {
      return verified;
    }
    // Original title exists but is a different problem → mapped create only if mapping exists
    // and mapped title is free / not already equivalent elsewhere.
    if (mappedTitle && mappedTitle !== problem.title) {
      if (matchesMapped.length === 1) {
        const mappedVerified = await verifyMatch(matchesMapped[0], "mapped");
        if (mappedVerified.action === "reuse-equivalent") {
          return mappedVerified;
        }
        return {
          ...mappedVerified,
          decision: "MANUAL REVIEW",
          action: "block",
          reason: `original title conflicts and mapped title also not equivalent (${mappedVerified.reason})`,
          mismatchedFields: [
            ...new Set([...(verified.mismatchedFields || []), ...(mappedVerified.mismatchedFields || [])]),
          ],
        };
      }
      if (matchesMapped.length === 0 && !verified.unverifiable) {
        return {
          ...base,
          decision: "RENAME NEW",
          action: "create-with-mapped-title",
          reason: `original title belongs to a different judging contract (${(verified.mismatchedFields || []).join(", ") || verified.reason})`,
          collidingLiveId: String(matchesOriginal[0].id),
          importTitle: mappedTitle,
          contentHash: contentHash(problem, { titleOverride: mappedTitle }),
          publicHash: publicContentHash(problem, {
            titleOverride: mappedTitle,
            adminContract: true,
          }),
          mismatchedFields: verified.mismatchedFields || [],
        };
      }
    }
    return verified;
  }

  // 2) No original title match — check mapped title if present.
  if (matchesMapped.length === 1) {
    return verifyMatch(matchesMapped[0], "mapped");
  }

  // 3) Nothing matched — create under curriculum title (mapping unused until collision).
  return {
    ...base,
    decision: "CREATE",
    action: "create",
    reason: "no live title match",
    importTitle: problem.title,
  };
}

/**
 * Bundle preflight against live bundles using resolved slug→id map from problem decisions.
 */
export function decideBundlePreflight({
  bundle,
  phase,
  slugToLiveId,
  liveBundles,
}) {
  const expectedIds = bundle.problemSlugs.map((slug) => slugToLiveId.get(slug)).filter(Boolean);
  const base = {
    phase,
    kind: "bundle",
    name: bundle.name,
    category: bundle.category,
    expectedSlugs: bundle.problemSlugs,
    rollbackEligible: false,
  };

  if (expectedIds.length !== bundle.problemSlugs.length) {
    const missing = bundle.problemSlugs.filter((slug) => !slugToLiveId.has(slug));
    return {
      ...base,
      decision: "BLOCKED",
      action: "block",
      reason: "bundle membership incomplete because some problems are not reuse-equivalent yet",
      missingSlugs: missing,
    };
  }

  const byName = liveBundles.filter((b) => String(b.name) === String(bundle.name));
  const byCategory = liveBundles.filter((b) => String(b.category) === String(bundle.category));
  const candidates = byName.length ? byName : byCategory.filter((b) => String(b.name) === String(bundle.name));
  const match =
    liveBundles.find((b) => String(b.name) === String(bundle.name) && String(b.category) === String(bundle.category)) ||
    (byName.length === 1 ? byName[0] : null);

  if (!match) {
    if (byName.length > 1) {
      return {
        ...base,
        decision: "MANUAL REVIEW",
        action: "block",
        reason: "ambiguous live bundle name matches",
        liveIds: byName.map((b) => b.id),
      };
    }
    return {
      ...base,
      decision: "CREATE",
      action: "create-if-missing",
      reason: "no equivalent live bundle by name+category",
    };
  }

  const liveOrder = (match.problemIds || []).map(String);
  const orderOk = bundlesEqualOrdered(expectedIds.map(String), liveOrder);
  if (!orderOk) {
    return {
      ...base,
      decision: "CONFLICT",
      action: "block",
      reason: "bundle membership or ordering mismatch",
      liveId: String(match.id),
      expectedCount: expectedIds.length,
      liveCount: liveOrder.length,
      ownership: "existing-record",
      rollbackEligible: false,
    };
  }

  return {
    ...base,
    decision: "EQUIVALENT",
    action: "reuse-equivalent",
    reason: "bundle name/category and ordered membership match",
    liveId: String(match.id),
    ownership: "existing-record",
    rollbackEligible: false,
  };
}
