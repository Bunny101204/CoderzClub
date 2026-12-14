/**
 * Parse k6 v2 summary exports for login overload A/B.
 * Usage: node perf/scripts/parse-login-overload-summaries.mjs E:/Hustle/CoderzClub-backups/login-overload-bench
 */
import { readdirSync, readFileSync, writeFileSync, statSync } from "node:fs";
import { join } from "node:path";

const root = process.argv[2];
if (!root) {
  console.error("Usage: node parse-login-overload-summaries.mjs <out-root>");
  process.exit(2);
}

function metric(summary, name, field = "count") {
  const m = summary?.metrics?.[name];
  if (!m) return null;
  const v = m.values || m;
  if (field === "rate") return v.rate ?? null;
  if (field === "p95") return v["p(95)"] ?? v.p95 ?? null;
  if (field === "p99") return v["p(99)"] ?? v.p99 ?? null;
  if (field === "avg") return v.avg ?? null;
  if (field === "med") return v.med ?? null;
  return v.count ?? v.value ?? null;
}

function parseFile(path) {
  const summary = JSON.parse(readFileSync(path, "utf8"));
  const iterations = metric(summary, "iterations") ?? 0;
  const iterRate = metric(summary, "iterations", "rate");
  const durSec = iterRate && iterations ? iterations / iterRate : 30;
  const success = metric(summary, "login_success")
    ?? metric(summary, "login_status_200")
    ?? 0;
  const s429 = metric(summary, "login_status_429") ?? 0;
  const s503 = metric(summary, "login_status_503") ?? metric(summary, "login_overload_reject") ?? 0;
  const s0 = metric(summary, "login_status_0") ?? metric(summary, "login_timeout") ?? 0;
  const s401 = metric(summary, "login_status_401") ?? 0;
  const s5xxOther = metric(summary, "login_status_5xx_other") ?? metric(summary, "login_status_5xx") ?? 0;
  const attempts = metric(summary, "login_http_attempts") ?? metric(summary, "http_reqs");
  const latP95 = metric(summary, "login_latency", "p95");
  const latP99 = metric(summary, "login_latency", "p99");
  const latMed = metric(summary, "login_latency", "med");
  const browseP95 = metric(summary, "mixed_browse_latency", "p95");
  const browseP99 = metric(summary, "mixed_browse_latency", "p99");
  const browseOk = metric(summary, "mixed_browse_200") ?? 0;
  return {
    file: path,
    success,
    overload503: s503,
    rateLimited429: s429,
    timeouts: s0,
    unauthorized401: s401,
    other5xx: s5xxOther,
    attempts,
    successPerSec: success / durSec,
    loginLatencyMedMs: latMed,
    loginLatencyP95Ms: latP95,
    loginLatencyP99Ms: latP99,
    browseOk,
    browseP95Ms: browseP95,
    browseP99Ms: browseP99,
    durationSec: durSec,
  };
}

const rows = [];
for (const label of readdirSync(root)) {
  const dir = join(root, label);
  if (!statSync(dir).isDirectory()) continue;
  for (const f of readdirSync(dir)) {
    if (!f.endsWith(".summary.json")) continue;
    const parsed = parseFile(join(dir, f));
    rows.push({ label, name: f.replace(/\.summary\.json$/, ""), ...parsed });
  }
}

rows.sort((a, b) => a.label.localeCompare(b.label) || a.name.localeCompare(b.name));
const outPath = join(root, "comparison.json");
writeFileSync(outPath, JSON.stringify({ generatedAt: new Date().toISOString(), rows }, null, 2));
console.log(JSON.stringify({ outPath, rows }, null, 2));
