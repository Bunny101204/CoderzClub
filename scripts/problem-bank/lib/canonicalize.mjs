import { createHash } from "node:crypto";

export function stable(value) {
  if (Array.isArray(value)) return value.map(stable);
  if (value && typeof value === "object") {
    return Object.keys(value)
      .sort()
      .reduce((acc, key) => {
        acc[key] = stable(value[key]);
        return acc;
      }, {});
  }
  return value;
}

/** Normalize textual fields consistently for equivalence / hashing. */
export function normText(value) {
  return String(value ?? "")
    .replace(/\r\n/g, "\n")
    .replace(/[ \t]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function mapCases(cases) {
  return (cases || []).map((tc) => ({
    input: String(tc.input ?? ""),
    output: String(tc.output ?? ""),
  }));
}

/**
 * Canonical problem payload.
 * adminContract: fields available on GET /api/problems/{id}/admin (excludes hints,
 * which are not returned by AdminProblemResponse and are not part of judging).
 */
export function canonicalizeProblem(
  problem,
  { titleOverride, includeHidden = true, adminContract = false } = {},
) {
  const executionMode =
    problem.executionMode == null
      ? "STANDARD_PER_CASE"
      : typeof problem.executionMode === "string"
        ? problem.executionMode
        : String(problem.executionMode);
  const payload = {
    title: titleOverride || problem.title,
    statement: normText(problem.statement),
    difficulty: String(problem.difficulty || "").toUpperCase(),
    category: String(problem.category || ""),
    tags: [...(problem.tags || [])].map(String).sort(),
    inputFormat: normText(problem.inputFormat),
    outputFormat: normText(problem.outputFormat),
    constraints: normText(problem.constraints),
    exampleInput: normText(problem.exampleInput),
    exampleOutput: normText(problem.exampleOutput),
    exampleExplanation: normText(problem.exampleExplanation),
    points: Number(problem.points),
    estimatedTime: Number(problem.estimatedTime),
    availability: String(problem.availability || "PUBLIC").toUpperCase(),
    executionMode,
    testcaseVersion: String(problem.testcaseVersion || "v1"),
    publicTestCases: mapCases(problem.publicTestCases),
  };
  if (!adminContract) {
    payload.hints = (problem.hints || []).map((h) => normText(h));
  }
  if (includeHidden) {
    payload.hiddenTestCases = mapCases(problem.hiddenTestCases);
  }
  return payload;
}

export function hashCanonical(payload) {
  return createHash("sha256").update(JSON.stringify(stable(payload))).digest("hex");
}

export function fullContentHash(problem, options = {}) {
  return hashCanonical(canonicalizeProblem(problem, { ...options, includeHidden: true }));
}

export function publicContentHash(problem, options = {}) {
  return hashCanonical(canonicalizeProblem(problem, { ...options, includeHidden: false }));
}

/** Judging-contract hash aligned with admin problem detail (includes hidden cases). */
export function adminJudgingHash(problem, options = {}) {
  return hashCanonical(
    canonicalizeProblem(problem, {
      ...options,
      includeHidden: true,
      adminContract: true,
    }),
  );
}
