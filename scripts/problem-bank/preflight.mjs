import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import process from "node:process";
import { apiJson, loginAdmin } from "./lib/api.mjs";
import { loadPhaseBank } from "./lib/bank-loader.mjs";
import { mapPool } from "./lib/concurrency.mjs";
import { classifyApiBase } from "./lib/gates.mjs";
import {
  buildBankIdentity,
  buildLiveInventoryFingerprint,
  buildPreflightIntegrityPayload,
} from "./lib/inventory-fingerprint.mjs";
import { environmentLabel, hashObject } from "./lib/manifest.mjs";
import { listAllBundles, listAllProblems } from "./lib/pagination.mjs";
import { resolveProblemBankPaths } from "./lib/paths.mjs";
import { decideBundlePreflight, decideProblemPreflight } from "./lib/preflight-decide.mjs";
import { assertNoSecrets, sanitizeReport } from "./lib/sanitize.mjs";
import { COLLISION_TITLE_BY_SLUG } from "./lib/title-map.mjs";

const ADMIN_FETCH_CONCURRENCY = 6;

function parseArgs(argv) {
  const args = {
    phase: null,
    allPhases: false,
    apiBase: process.env.PROBLEM_BANK_API_BASE || "",
    concurrency: ADMIN_FETCH_CONCURRENCY,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--phase") args.phase = Number(argv[++i]);
    else if (arg === "--all-phases") args.allPhases = true;
    else if (arg === "--api-base") args.apiBase = argv[++i];
    else if (arg === "--concurrency") args.concurrency = Number(argv[++i]);
    else if (arg === "--help") args.help = true;
    else throw new Error(`Unknown argument: ${arg}`);
  }
  if (!Number.isFinite(args.concurrency) || args.concurrency < 1) args.concurrency = ADMIN_FETCH_CONCURRENCY;
  return args;
}

async function resolveToken(apiBase) {
  if (process.env.PROBLEM_BANK_ADMIN_TOKEN) return process.env.PROBLEM_BANK_ADMIN_TOKEN;
  const file = process.env.PROBLEM_BANK_CREDENTIALS_FILE;
  if (!file) return null;
  const raw = JSON.parse(readFileSync(file, "utf8"));
  if (!raw.username || !raw.password) throw new Error("credentials file must include username/password");
  return loginAdmin(apiBase, raw);
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    console.log(
      "Usage: node scripts/problem-bank/preflight.mjs --api-base URL (--phase N | --all-phases) [--concurrency 6]",
    );
    process.exit(0);
  }
  if (!args.apiBase) throw new Error("--api-base is required");
  const phases = args.allPhases ? [1, 2, 3, 4, 5] : args.phase ? [args.phase] : null;
  if (!phases) throw new Error("pass --phase N or --all-phases");

  const classified = classifyApiBase(args.apiBase);
  if (!classified.ok) throw new Error(classified.reason);
  const environment = environmentLabel(classified);
  const paths = resolveProblemBankPaths();

  let token = null;
  try {
    token = await resolveToken(classified.url);
  } catch (error) {
    console.error(`authentication failed: ${error.message}`);
    process.exit(2);
  }
  if (!token) {
    console.error("authenticated preflight required: set PROBLEM_BANK_ADMIN_TOKEN or PROBLEM_BANK_CREDENTIALS_FILE");
    process.exit(2);
  }

  const inventory = await listAllProblems(apiJson, classified.url, { token });
  if (inventory.incomplete) {
    console.error(`fail-closed: incomplete problem inventory (${inventory.reason})`);
    process.exit(2);
  }
  const bundleInventory = await listAllBundles(apiJson, classified.url, { token });
  if (bundleInventory.incomplete) {
    console.error(`fail-closed: incomplete bundle inventory (${bundleInventory.reason})`);
    process.exit(2);
  }

  const inventoryFingerprint = buildLiveInventoryFingerprint({
    problems: inventory.problems,
    bundles: bundleInventory.bundles,
  });

  const adminCache = new Map();
  async function fetchAdminDetail(id) {
    const key = String(id);
    if (adminCache.has(key)) return adminCache.get(key);
    const res = await apiJson(classified.url, "GET", `/api/problems/${key}/admin`, {
      token,
      expectedStatuses: [200, 401, 403, 404],
    });
    const out = { status: res.status, body: res.status === 200 ? res.body : null };
    adminCache.set(key, out);
    return out;
  }

  const decisions = [];
  const totals = { problems: 0, bundles: 0 };
  const phaseSummaries = [];
  const slugToLiveId = new Map();

  for (const phase of phases) {
    const { problems, bundles } = await loadPhaseBank(paths.bankRoot, phase);
    totals.problems += problems.length;
    totals.bundles += bundles.length;
    phaseSummaries.push({
      phase,
      problemCount: problems.length,
      bundleCount: bundles.length,
      slugs: problems.map((p) => p.slug).sort(),
    });

    const problemDecisions = await mapPool(problems, args.concurrency, async (problem) =>
      decideProblemPreflight({
        problem,
        phase,
        inventoryByTitle: inventory.byTitle,
        fetchAdminDetail,
      }),
    );

    for (const decision of problemDecisions) {
      decisions.push(decision);
      if (decision.action === "reuse-equivalent" && decision.liveId) {
        slugToLiveId.set(decision.slug, String(decision.liveId));
      }
    }

    for (const bundle of bundles) {
      decisions.push(
        decideBundlePreflight({
          bundle,
          phase,
          slugToLiveId,
          liveBundles: bundleInventory.bundles,
        }),
      );
    }
  }

  const bankIdentity = buildBankIdentity({
    bankRoot: paths.bankRoot,
    phases,
    phaseSummaries,
  });

  const summary = {
    problems: totals.problems,
    bundles: totals.bundles,
    inventoryProblems: inventory.problems.length,
    inventoryBundles: bundleInventory.bundles.length,
    inventoryFingerprint: inventoryFingerprint.hash,
    equivalentProblems: decisions.filter((d) => !d.kind && d.action === "reuse-equivalent").length,
    equivalentBundles: decisions.filter((d) => d.kind === "bundle" && d.action === "reuse-equivalent").length,
    create: decisions.filter((d) => d.action === "create").length,
    mappedCreate: decisions.filter((d) => d.action === "create-with-mapped-title").length,
    block: decisions.filter((d) => d.action === "block").length,
  };

  const blocked = decisions.filter((d) => d.action === "block");
  const mismatchReport = blocked
    .filter((d) => (d.mismatchedFields || []).length || d.missingSlugs)
    .map((d) => ({
      slug: d.slug || null,
      bundle: d.name || null,
      reason: d.reason,
      mismatchedFields: d.mismatchedFields || [],
      missingSlugs: d.missingSlugs || undefined,
    }));

  const plan = {
    mode: "preflight",
    apiBase: classified.url,
    host: classified.host,
    environment,
    authenticated: true,
    generatedAt: new Date().toISOString(),
    inventoryComplete: true,
    writesAttempted: false,
    renameMap: { ...COLLISION_TITLE_BY_SLUG },
    bankIdentity,
    inventoryFingerprint,
    serverIdentity: {
      host: classified.host,
      problemCount: inventory.problems.length,
      bundleCount: bundleInventory.bundles.length,
      authenticated: true,
      inventoryFingerprintHash: inventoryFingerprint.hash,
    },
    totals,
    summary,
    decisions,
    notes: [
      "Regenerate authenticated preflight after every bounded write before resuming.",
      "reuse-equivalent means judging-contract match via admin detail; ownership stays with the existing record (not rollback-eligible).",
      "Rename map applies only when the original-title live row is a genuinely different judging contract.",
    ],
  };
  plan.planHash = hashObject(buildPreflightIntegrityPayload(plan));

  const sanitized = sanitizeReport(plan);
  assertNoSecrets(sanitized);
  mkdirSync(paths.preflightDir, { recursive: true });
  const outPath = resolve(
    paths.preflightDir,
    `${environment}-preflight-${args.allPhases ? "all" : `phase${args.phase}`}.json`,
  );
  writeFileSync(outPath, JSON.stringify(sanitized, null, 2));
  console.log(`Preflight written: ${outPath}`);
  console.log(JSON.stringify(summary, null, 2));
  if (mismatchReport.length) {
    console.log("Mismatch summary (no private payloads):");
    console.log(JSON.stringify(mismatchReport, null, 2));
  }
}

main().catch((error) => {
  console.error(error.message || "preflight failed");
  process.exit(1);
});
