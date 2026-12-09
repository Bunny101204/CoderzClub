const SECRET_KEY_RE =
  /(password|passwd|secret|token|authorization|credential|cookie|api[_-]?key|private[_-]?key)/i;
const HIDDEN_KEY_RE = /(hiddenTestCases|hidden_cases|referenceSolution|oracle|solutions)/i;

function scrubValue(key, value, depth) {
  if (depth > 12) return "[truncated]";
  if (SECRET_KEY_RE.test(String(key))) return "[redacted]";
  if (HIDDEN_KEY_RE.test(String(key))) {
    if (Array.isArray(value)) return { count: value.length, redacted: true };
    return "[redacted-private]";
  }
  if (Array.isArray(value)) return value.map((item, idx) => scrubValue(String(idx), item, depth + 1));
  if (value && typeof value === "object") {
    const out = {};
    for (const [k, v] of Object.entries(value)) out[k] = scrubValue(k, v, depth + 1);
    return out;
  }
  if (typeof value === "string" && value.length > 4000) {
    return `${value.slice(0, 200)}…[truncated ${value.length} chars]`;
  }
  return value;
}

/** Strip credentials, hidden cases, and reference solutions from reports. */
export function sanitizeReport(report) {
  return scrubValue("report", report, 0);
}

export function assertNoSecrets(report) {
  const json = JSON.stringify(report);
  if (/Bearer\s+[A-Za-z0-9\-._~+/]+=*/i.test(json)) {
    throw new Error("sanitized report still contains bearer token material");
  }
  if (/"password"\s*:\s*"(?!\[redacted\])[^"]+"/i.test(json)) {
    throw new Error("sanitized report still contains password material");
  }
  if (/"token"\s*:\s*"(?!\[redacted\])[^"]+"/i.test(json)) {
    throw new Error("sanitized report still contains token material");
  }
}
