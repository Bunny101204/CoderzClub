import {
  adminJudgingHash,
  canonicalizeProblem,
  fullContentHash,
  mapCases,
  normText,
  publicContentHash,
  stable,
} from "./canonicalize.mjs";

export { publicContentHash, fullContentHash, adminJudgingHash };

export function softPublicFingerprint(problem) {
  return {
    title: normText(problem.title),
    difficulty: String(problem.difficulty || "").toUpperCase(),
    points: Number(problem.points),
    executionMode: String(problem.executionMode || "STANDARD_PER_CASE"),
    inputFormat: normText(problem.inputFormat),
    outputFormat: normText(problem.outputFormat),
    constraints: normText(problem.constraints),
    statement: normText(problem.statement),
    publicCaseCount: (problem.publicTestCases || []).length,
    publicCases: mapCases(problem.publicTestCases),
  };
}

/**
 * Compare curriculum definition vs live public problem detail.
 * Hidden cases require admin detail for judging-contract equivalence.
 */
export function classifyTitleCollision({ curriculum, live }) {
  if (!curriculum || !live) {
    return {
      decision: "MANUAL REVIEW",
      reason: "missing curriculum or live problem payload",
      canReuse: false,
    };
  }

  const cur = softPublicFingerprint(curriculum);
  const liv = softPublicFingerprint(live);
  const mismatches = [];

  if (cur.difficulty !== liv.difficulty) mismatches.push("difficulty");
  if (cur.points !== liv.points) mismatches.push("points");
  if (cur.executionMode !== liv.executionMode) mismatches.push("executionMode");
  if (cur.inputFormat !== liv.inputFormat) mismatches.push("inputFormat");
  if (cur.outputFormat !== liv.outputFormat) mismatches.push("outputFormat");
  if (cur.constraints !== liv.constraints) mismatches.push("constraints");
  if (cur.statement !== liv.statement) mismatches.push("statement");
  if (cur.publicCaseCount !== liv.publicCaseCount) mismatches.push("publicCaseCount");

  const curCases = JSON.stringify(stable(cur.publicCases));
  const livCases = JSON.stringify(stable(liv.publicCases));
  if (curCases !== livCases) mismatches.push("publicTestCases");

  const publicHashMatch = publicContentHash(curriculum) === publicContentHash(live);

  if (mismatches.length === 0 && publicHashMatch) {
    return {
      decision: "MANUAL REVIEW",
      reason:
        "public fields match, but hidden tests / reference solutions require admin verification; cannot prove judging-contract equivalence from public API alone",
      canReuse: false,
      publicEquivalent: true,
      mismatches,
    };
  }

  if (mismatches.includes("statement") || mismatches.includes("publicTestCases") || mismatches.includes("constraints")) {
    return {
      decision: "RENAME NEW",
      reason: `meaningfully different public contract (${mismatches.join(", ")})`,
      canReuse: false,
      publicEquivalent: false,
      mismatches,
    };
  }

  return {
    decision: "MANUAL REVIEW",
    reason: `partial public mismatch (${mismatches.join(", ") || "unknown"}); hidden cases unverified`,
    canReuse: false,
    publicEquivalent: false,
    mismatches,
  };
}

export function bundlesEqualOrdered(expectedIds, actualIds) {
  const a = (expectedIds || []).map(String);
  const b = (actualIds || []).map(String);
  if (a.length !== b.length) return false;
  return a.every((id, idx) => id === b[idx]);
}

/** Field-level judging mismatches without exposing hidden case bodies. */
export function listJudgingMismatches(expected, live, { titleOverride } = {}) {
  const title = titleOverride ?? live?.title;
  const exp = canonicalizeProblem(expected, {
    titleOverride: title,
    includeHidden: true,
    adminContract: true,
  });
  const liv = canonicalizeProblem(live, {
    titleOverride: live?.title,
    includeHidden: true,
    adminContract: true,
  });
  const fields = [
    "title",
    "statement",
    "difficulty",
    "category",
    "tags",
    "inputFormat",
    "outputFormat",
    "constraints",
    "exampleInput",
    "exampleOutput",
    "exampleExplanation",
    "points",
    "estimatedTime",
    "availability",
    "executionMode",
    "testcaseVersion",
  ];
  const mismatches = [];
  for (const field of fields) {
    if (JSON.stringify(stable(exp[field])) !== JSON.stringify(stable(liv[field]))) {
      mismatches.push(field);
    }
  }
  if (JSON.stringify(stable(exp.publicTestCases)) !== JSON.stringify(stable(liv.publicTestCases))) {
    mismatches.push("publicTestCases");
  }
  if (JSON.stringify(stable(exp.hiddenTestCases)) !== JSON.stringify(stable(liv.hiddenTestCases))) {
    mismatches.push("hiddenTestCases");
  }
  return mismatches;
}

/**
 * Authorized live vs expected judging-contract comparison (admin detail).
 * Uses adminContract hashing (includes hidden tests; excludes hints not returned by admin API).
 * requireHidden: missing hiddenTestCases ⇒ unverifiable (blocked, not unchanged).
 */
export function compareLiveContent({ expected, live, requireHidden = true }) {
  if (!expected || !live) {
    return {
      ok: false,
      unverifiable: true,
      reason: "missing expected or live payload",
      mismatchedFields: [],
    };
  }
  const liveHasHidden = Array.isArray(live.hiddenTestCases);
  if (requireHidden && !liveHasHidden) {
    return {
      ok: false,
      unverifiable: true,
      reason: "hidden test cases not present on live payload; admin detail required",
      mismatchedFields: [],
    };
  }
  if (!requireHidden) {
    const pubOk =
      publicContentHash(expected, { titleOverride: live.title, adminContract: true }) ===
      publicContentHash(live, { adminContract: true });
    return {
      ok: false,
      unverifiable: true,
      reason: pubOk
        ? "public match only; hidden equivalence not verified"
        : "public content mismatch; hidden equivalence not verified",
      mismatchedFields: listJudgingMismatches(expected, { ...live, hiddenTestCases: live.hiddenTestCases || [] }),
    };
  }
  const expectedHash = adminJudgingHash(expected, { titleOverride: live.title });
  const liveHash = adminJudgingHash(live);
  if (expectedHash === liveHash) {
    return { ok: true, unverifiable: false, reason: null, hash: expectedHash, mismatchedFields: [] };
  }
  return {
    ok: false,
    unverifiable: false,
    reason: "live content hash mismatch",
    expectedHash,
    liveHash,
    mismatchedFields: listJudgingMismatches(expected, live),
  };
}
