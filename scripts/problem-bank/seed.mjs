import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import process from "node:process";
import { apiJson, loginAdmin } from "./lib/api.mjs";
import { loadPhaseBank } from "./lib/bank-loader.mjs";
import { resolveCreatedProblem } from "./lib/create-recovery.mjs";
import { bundlesEqualOrdered, compareLiveContent, publicContentHash } from "./lib/equivalence.mjs";
import {
  assertApplyAllowed,
  assertPreflightPlanFresh,
  clampBatchSize,
  classifyApiBase,
} from "./lib/gates.mjs";
import { contentHash } from "./lib/hash.mjs";
import { buildLiveInventoryFingerprint } from "./lib/inventory-fingerprint.mjs";
import { acquireManifestLock, releaseManifestLock } from "./lib/locks.mjs";
import {
  assertManifestUsable,
  bindManifest,
  emptyManifest,
  environmentLabel,
  hashObject,
  loadManifest,
  manifestPathFor,
  recordBundle,
  recordProblem,
  writeManifestAtomic,
} from "./lib/manifest.mjs";
import { listAllBundles, listAllProblems } from "./lib/pagination.mjs";
import { resolveProblemBankPaths } from "./lib/paths.mjs";
import { assertNoSecrets, sanitizeReport } from "./lib/sanitize.mjs";
import { COLLISION_TITLE_BY_SLUG, resolveImportTitle } from "./lib/title-map.mjs";

function parseArgs(argv) {
  const args = {
    phase: 1,
    apply: false,
    allowProduction: false,
    confirmBackup: false,
    productionApproval: null,
    approveReuse: false,
    allowOverwrite: false,
    verifyOnly: false,
    resume: true,
    batchSize: 10,
    maxWrites: null,
    apiBase: process.env.PROBLEM_BANK_API_BASE || "",
    preflightPlan: null,
    adoptOrphans: {},
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--apply") args.apply = true;
    else if (arg === "--allow-production") args.allowProduction = true;
    else if (arg === "--confirm-backup") args.confirmBackup = true;
    else if (arg === "--production-approval") args.productionApproval = argv[++i];
    else if (arg === "--approve-reuse") args.approveReuse = true;
    else if (arg === "--allow-overwrite") args.allowOverwrite = true;
    else if (arg === "--verify-only") args.verifyOnly = true;
    else if (arg === "--no-resume") args.resume = false;
    else if (arg === "--batch-size") args.batchSize = Number(argv[++i]);
    else if (arg === "--max-writes") args.maxWrites = Number(argv[++i]);
    else if (arg === "--phase") args.phase = Number(argv[++i]);
    else if (arg === "--api-base") args.apiBase = argv[++i];
    else if (arg === "--preflight-plan") args.preflightPlan = argv[++i];
    else if (arg === "--adopt-orphan") {
      const raw = argv[++i];
      const eq = raw.indexOf("=");
      if (eq <= 0) throw new Error("--adopt-orphan requires slug=id");
      args.adoptOrphans[raw.slice(0, eq)] = raw.slice(eq + 1);
    } else if (arg === "--help") args.help = true;
    else throw new Error(`Unknown argument: ${arg}`);
  }
  args.batchSize = clampBatchSize(args.batchSize);
  if (args.maxWrites != null) {
    if (!Number.isFinite(args.maxWrites) || args.maxWrites < 1) {
      throw new Error("--max-writes must be a positive integer");
    }
    args.maxWrites = Math.trunc(args.maxWrites);
  }
  return args;
}

function loadCredentials() {
  if (process.env.PROBLEM_BANK_ADMIN_TOKEN) {
    return { token: process.env.PROBLEM_BANK_ADMIN_TOKEN };
  }
  const file = process.env.PROBLEM_BANK_CREDENTIALS_FILE;
  if (!file) return null;
  const raw = JSON.parse(readFileSync(file, "utf8"));
  if (!raw.username || !raw.password) throw new Error("credentials file must include username/password");
  return { username: raw.username, password: raw.password };
}

function publicPayload(problem, { titleOverride } = {}) {
  return {
    title: titleOverride || resolveImportTitle(problem),
    statement: problem.statement,
    difficulty: problem.difficulty,
    category: problem.category,
    tags: problem.tags,
    inputFormat: problem.inputFormat,
    outputFormat: problem.outputFormat,
    constraints: problem.constraints,
    hints: problem.hints,
    exampleInput: problem.exampleInput,
    exampleOutput: problem.exampleOutput,
    exampleExplanation: problem.exampleExplanation,
    points: problem.points,
    estimatedTime: problem.estimatedTime,
    availability: problem.availability,
    executionMode: problem.executionMode,
    testcaseVersion: problem.testcaseVersion,
    publicTestCases: problem.publicTestCases.map(({ input, output, explanation }) => ({
      input,
      output,
      ...(explanation ? { explanation } : {}),
    })),
    hiddenTestCases: problem.hiddenTestCases.map(({ input, output }) => ({ input, output })),
  };
}

function writeSanitizedReport(reportsDir, name, report) {
  mkdirSync(reportsDir, { recursive: true });
  const sanitized = sanitizeReport(report);
  assertNoSecrets(sanitized);
  const outPath = resolve(reportsDir, name);
  writeFileSync(outPath, JSON.stringify(sanitized, null, 2));
  return outPath;
}

function writeRollbackAtomic(rollbackDir, name, rollback) {
  mkdirSync(rollbackDir, { recursive: true });
  writeManifestAtomic(resolve(rollbackDir, name), rollback);
}

function lastWriteMarkerPath(stateDir, environment, phase) {
  return resolve(stateDir, "preflight", `${environment}-phase${phase}-last-write.json`);
}

async function fetchAdminProblem(apiBase, token, id) {
  const res = await apiJson(apiBase, "GET", `/api/problems/${id}/admin`, {
    token,
    expectedStatuses: [200, 401, 403, 404],
  });
  if (res.status !== 200) return { ok: false, status: res.status, body: null };
  return { ok: true, status: 200, body: res.body };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    console.log(`Usage:
  node scripts/problem-bank/seed.mjs --phase N [--verify-only]
  node scripts/problem-bank/seed.mjs --phase N --api-base URL
  node scripts/problem-bank/seed.mjs --phase N --apply --api-base URL [gates]

Production apply requires authenticated preflight, backup acknowledgement,
and --production-approval. Use --max-writes to bound creates. Optional
--adopt-orphan slug=id requires admin hidden-test equivalence and marks
the record rollbackEligible=false.`);
    process.exit(0);
  }

  const paths = resolveProblemBankPaths();
  const { problems, bundles } = await loadPhaseBank(paths.bankRoot, args.phase);

  if (args.verifyOnly || (!args.apply && !args.apiBase)) {
    const verifyPath = resolve(paths.bankRoot, `verify-phase${args.phase}.mjs`);
    if (existsSync(verifyPath)) {
      const { spawnSync } = await import("node:child_process");
      const result = spawnSync(process.execPath, [verifyPath], {
        cwd: paths.repoRoot,
        encoding: "utf8",
        shell: false,
        env: { ...process.env, PROBLEM_BANK_ROOT: paths.bankRoot },
      });
      if (result.stdout) process.stdout.write(result.stdout);
      if (result.stderr) process.stderr.write(result.stderr);
      if (result.status !== 0) process.exit(result.status || 1);
    }
    if (args.verifyOnly) {
      console.log(`Verify-only OK for phase ${args.phase}: ${problems.length} problems, ${bundles.length} bundles`);
      return;
    }
  }

  const classifiedPreview = args.apiBase ? classifyApiBase(args.apiBase) : { ok: false };
  const environment = classifiedPreview.ok ? environmentLabel(classifiedPreview) : "local";

  const report = {
    phase: args.phase,
    mode: args.apply ? "apply" : "dry-run",
    apiBase: args.apply && classifiedPreview.ok ? classifiedPreview.url : args.apiBase || null,
    environment,
    production: Boolean(classifiedPreview.ok && classifiedPreview.production),
    batchSize: args.batchSize,
    maxWrites: args.maxWrites,
    renameMap: { ...COLLISION_TITLE_BY_SLUG },
    totals: {
      problems: problems.length,
      easy: problems.filter((p) => p.difficulty === "EASY").length,
      medium: problems.filter((p) => p.difficulty === "MEDIUM").length,
      hard: problems.filter((p) => p.difficulty === "HARD").length,
      bundles: bundles.length,
    },
    planned: problems.map((p) => {
      const importTitle = resolveImportTitle(p);
      return {
        slug: p.slug,
        title: p.title,
        importTitle,
        mappedTitle: importTitle !== p.title,
        difficulty: p.difficulty,
        category: p.category,
        publicCases: p.publicTestCases.length,
        hiddenCases: p.hiddenTestCases.length,
        hash: contentHash(p, { titleOverride: importTitle }),
        publicHash: publicContentHash(p, { titleOverride: importTitle }),
      };
    }),
    bundles: bundles.map((b) => ({
      name: b.name,
      category: b.category,
      problemCount: b.problemSlugs.length,
      problemSlugs: b.problemSlugs,
    })),
    results: [],
  };

  if (!args.apply) {
    const outPath = writeSanitizedReport(paths.reportsDir, `${environment}-phase${args.phase}-dry-run.json`, report);
    console.log(`Dry-run OK: ${problems.length} problems, ${bundles.length} bundles. Report: ${outPath}`);
    console.log("No API writes performed.");
    return;
  }

  const gate = assertApplyAllowed({
    apiBase: args.apiBase,
    allowProduction: args.allowProduction,
    apply: true,
    confirmBackup: args.confirmBackup,
    productionApproval: args.productionApproval,
    allowProductionOverwrite: args.allowOverwrite && args.allowProduction,
  });
  if (!gate.allowed) {
    console.error(gate.reasons.join("; "));
    process.exit(2);
  }

  let preflightPlan = null;
  if (args.preflightPlan) {
    preflightPlan = JSON.parse(readFileSync(args.preflightPlan, "utf8"));
  }
  if (gate.production && !preflightPlan) {
    console.error("production apply requires --preflight-plan <file>");
    process.exit(2);
  }
  const preflightBySlug = new Map(
    (preflightPlan?.decisions || []).filter((d) => d.slug).map((d) => [d.slug, d]),
  );

  if (gate.production && args.allowOverwrite) {
    console.error("refusing production overwrite/PATCH; create-only or explicit approved reuse only");
    process.exit(2);
  }

  const creds = loadCredentials();
  if (!creds) throw new Error("Set PROBLEM_BANK_ADMIN_TOKEN or PROBLEM_BANK_CREDENTIALS_FILE for --apply");
  let token;
  try {
    token = creds.token || (await loginAdmin(gate.apiBase, creds));
  } catch (error) {
    console.error(`authentication failed (fail-closed): ${error.message}`);
    process.exit(2);
  }

  const environmentBound = environmentLabel({ ok: true, production: gate.production, host: gate.host });
  const manifestFile = manifestPathFor(paths.manifestsDir, {
    environment: environmentBound,
    phase: args.phase,
  });
  const lockPath = `${manifestFile}.lock`;
  const lock = acquireManifestLock(lockPath);
  if (!lock.ok) {
    console.error(lock.reason);
    process.exit(2);
  }

  const failClosed = (message) => {
    console.error(message);
    releaseManifestLock(lockPath);
    process.exit(2);
  };

  try {
    let manifest = loadManifest(manifestFile);
    if (!manifest) {
      manifest = emptyManifest({ apiBase: gate.apiBase, environment: environmentBound, host: gate.host });
    } else {
      const usable = assertManifestUsable(manifest, {
        apiBase: gate.apiBase,
        environment: environmentBound,
        host: gate.host,
        allowLegacy: false,
      });
      if (!usable.ok) failClosed(usable.reasons.join("; "));
    }
    manifest = bindManifest(manifest, {
      apiBase: gate.apiBase,
      environment: environmentBound,
      host: gate.host,
    });

    const inventory = await listAllProblems(apiJson, gate.apiBase, { token });
    if (inventory.incomplete) failClosed(`fail-closed: incomplete inventory (${inventory.reason})`);
    const bundleInventory = await listAllBundles(apiJson, gate.apiBase, { token });
    if (bundleInventory.incomplete) {
      failClosed(`fail-closed: incomplete bundle inventory (${bundleInventory.reason})`);
    }

    const liveFingerprint = buildLiveInventoryFingerprint({
      problems: inventory.problems,
      bundles: bundleInventory.bundles,
    });

    const writeMarkerFile = lastWriteMarkerPath(paths.stateDir, environmentBound, args.phase);
    const lastWriteAt = existsSync(writeMarkerFile)
      ? JSON.parse(readFileSync(writeMarkerFile, "utf8")).lastWriteAt
      : null;

    if (preflightPlan) {
      const freshness = assertPreflightPlanFresh(preflightPlan, {
        apiBase: gate.apiBase,
        hashObject,
        liveInventory: {
          problemCount: inventory.problems.length,
          bundleCount: bundleInventory.bundles.length,
        },
        liveFingerprint,
        lastWriteAt,
        expectedRenameMap: COLLISION_TITLE_BY_SLUG,
        expectedBankRoot: paths.bankRoot,
      });
      if (!freshness.ok) failClosed(freshness.reasons.join("; "));
    }

    const rollback = {
      apiBase: gate.apiBase,
      environment: environmentBound,
      phase: args.phase,
      createdAt: new Date().toISOString(),
      createdProblemIds: [],
      createdBundleIds: [],
      rollbackEligibleIds: [],
      destructiveRollbackImplemented: false,
      dependencyChecksImplemented: false,
      note:
        "Do not delete these IDs without verified checks for submissions, solves, rewards, bundle membership, contests, and institutional assignments. Automatic destructive rollback is not implemented.",
    };

    const slugToId = {};
    const priorInventoryIds = new Set(inventory.byId.keys());
    let writesUsed = 0;
    let wroteSomething = false;

    function noteInventoryRow(row) {
      if (!row?.id) return;
      const id = String(row.id);
      inventory.byId.set(id, row);
      priorInventoryIds.add(id);
      if (row.title) {
        const list = inventory.byTitle.get(String(row.title)) || [];
        if (!list.some((x) => String(x.id) === id)) {
          list.push(row);
          inventory.byTitle.set(String(row.title), list);
        }
      }
    }

    function assertWriteBudget() {
      return args.maxWrites == null || writesUsed < args.maxWrites;
    }

    async function persist() {
      writeManifestAtomic(manifestFile, manifest);
      writeRollbackAtomic(
        paths.rollbackDir,
        `${environmentBound}-phase${args.phase}-rollback.json`,
        rollback,
      );
    }

    // Validate resume entries with authorized live content verification.
    for (const [slug, entry] of Object.entries(manifest.problems)) {
      if (!entry?.id) continue;
      if (manifest.apiBase !== gate.apiBase || manifest.host !== gate.host) {
        report.results.push({ slug, status: "environment-binding-mismatch", id: entry.id });
        failClosed("manifest environment binding does not match apply target");
      }
      const def = problems.find((p) => p.slug === slug);
      if (!def) continue;
      const admin = await fetchAdminProblem(gate.apiBase, token, entry.id);
      if (!admin.ok) {
        report.results.push({
          slug,
          status: "content-unverified",
          id: entry.id,
          httpStatus: admin.status,
        });
        entry.hashMismatch = true;
        entry.skipBlocked = true;
        continue;
      }
      const cmp = compareLiveContent({ expected: def, live: admin.body, requireHidden: true });
      if (!cmp.ok) {
        report.results.push({
          slug,
          status: cmp.unverifiable ? "content-unverified" : "content-hash-mismatch",
          id: entry.id,
          reason: cmp.reason,
        });
        entry.hashMismatch = true;
        entry.skipBlocked = true;
        continue;
      }
      entry.hash = cmp.hash;
      entry.verifiedAt = new Date().toISOString();
    }
    writeManifestAtomic(manifestFile, manifest);

    for (let offset = 0; offset < problems.length; offset += args.batchSize) {
      const batch = problems.slice(offset, offset + args.batchSize);
      let batchFailed = false;

      for (const problem of batch) {
        const importTitle = resolveImportTitle(problem);
        const hash = contentHash(problem, { titleOverride: importTitle });
        const publicHash = publicContentHash(problem, { titleOverride: importTitle });
        const prior = manifest.problems[problem.slug];

        try {
          if (args.resume && prior?.id && !prior.hashMismatch && !prior.skipBlocked) {
            const admin = await fetchAdminProblem(gate.apiBase, token, prior.id);
            if (!admin.ok) {
              report.results.push({
                slug: problem.slug,
                status: "content-unverified",
                id: prior.id,
                note: "refusing skipped-unchanged without admin hidden-test verification",
              });
              batchFailed = true;
              continue;
            }
            const cmp = compareLiveContent({ expected: problem, live: admin.body, requireHidden: true });
            if (cmp.ok) {
              slugToId[problem.slug] = prior.id;
              report.results.push({ slug: problem.slug, status: "skipped-unchanged", id: prior.id });
              continue;
            }
            report.results.push({
              slug: problem.slug,
              status: cmp.unverifiable ? "content-unverified" : "content-hash-mismatch",
              id: prior.id,
              reason: cmp.reason,
              note: "blocked; not overwriting production",
            });
            batchFailed = true;
            continue;
          }

          // Explicit operator-approved orphan adoption only.
          if (args.adoptOrphans[problem.slug]) {
            const adoptId = String(args.adoptOrphans[problem.slug]);
            const admin = await fetchAdminProblem(gate.apiBase, token, adoptId);
            if (!admin.ok) {
              report.results.push({
                slug: problem.slug,
                status: "manual-reconciliation-required",
                reason: `adopt-orphan admin fetch failed HTTP ${admin.status}`,
              });
              batchFailed = true;
              continue;
            }
            const cmp = compareLiveContent({ expected: problem, live: admin.body, requireHidden: true });
            if (!cmp.ok) {
              report.results.push({
                slug: problem.slug,
                status: "manual-reconciliation-required",
                reason: cmp.reason || "adopt-orphan judging contract mismatch",
              });
              batchFailed = true;
              continue;
            }
            recordProblem(manifest, problem.slug, {
              id: adoptId,
              numericId: admin.body.numericId,
              title: admin.body.title,
              hash: cmp.hash,
              publicHash,
              adoptedOrphan: true,
              rollbackEligible: false,
            });
            slugToId[problem.slug] = adoptId;
            noteInventoryRow({ id: adoptId, title: admin.body.title, numericId: admin.body.numericId });
            await persist();
            report.results.push({
              slug: problem.slug,
              status: "adopted-orphan-explicit",
              id: adoptId,
              rollbackEligible: false,
            });
            continue;
          }

          const titleMatches = inventory.byTitle.get(importTitle) || [];
          const originalMatches =
            importTitle !== problem.title ? inventory.byTitle.get(problem.title) || [] : [];

          if (titleMatches.length > 1) {
            report.results.push({
              slug: problem.slug,
              status: "ambiguous-title-collision",
              liveIds: titleMatches.map((t) => t.id),
            });
            batchFailed = true;
            continue;
          }

          if (titleMatches.length === 1) {
            const liveId = String(titleMatches[0].id);
            if (args.approveReuse && prior?.id === liveId) {
              const admin = await fetchAdminProblem(gate.apiBase, token, liveId);
              const cmp = admin.ok
                ? compareLiveContent({ expected: problem, live: admin.body, requireHidden: true })
                : { ok: false, unverifiable: true, reason: "admin detail required for reuse" };
              if (!cmp.ok) {
                report.results.push({
                  slug: problem.slug,
                  status: "manual-reconciliation-required",
                  existingId: liveId,
                  reason: cmp.reason,
                });
                batchFailed = true;
                continue;
              }
              recordProblem(manifest, problem.slug, {
                id: liveId,
                numericId: titleMatches[0].numericId,
                title: importTitle,
                hash: cmp.hash,
                publicHash,
                reused: true,
                rollbackEligible: false,
              });
              slugToId[problem.slug] = liveId;
              await persist();
              report.results.push({ slug: problem.slug, status: "reused-approved", id: liveId });
              continue;
            }

            // Do not auto-adopt on title/public match — require manual reconciliation.
            report.results.push({
              slug: problem.slug,
              status: "manual-reconciliation-required",
              existingId: liveId,
              note: "import title exists; refusing automatic orphan adoption and create retry",
            });
            batchFailed = true;
            continue;
          }

          // Mapped collision: original title may exist; create under mapped title only.
          const decision = preflightBySlug.get(problem.slug);
          const mappedCreate =
            Boolean(COLLISION_TITLE_BY_SLUG[problem.slug]) ||
            decision?.action === "create-with-mapped-title" ||
            decision?.decision === "RENAME NEW";

          if (originalMatches.length && !mappedCreate && (gate.production || !args.allowOverwrite)) {
            report.results.push({
              slug: problem.slug,
              status: "conflict-unmanaged-title",
              existingId: String(originalMatches[0].id),
              note: "original title exists without mapping authorization",
            });
            batchFailed = true;
            continue;
          }

          if (gate.production === false && args.allowOverwrite && originalMatches.length === 1 && !mappedCreate) {
            const liveId = String(originalMatches[0].id);
            await apiJson(gate.apiBase, "PATCH", `/api/problems/${liveId}/content`, {
              token,
              data: publicPayload(problem, { titleOverride: importTitle }),
              expectedStatuses: [200],
            });
            recordProblem(manifest, problem.slug, {
              id: liveId,
              numericId: originalMatches[0].numericId,
              title: importTitle,
              hash,
              publicHash,
              rollbackEligible: false,
            });
            slugToId[problem.slug] = liveId;
            await persist();
            report.results.push({ slug: problem.slug, status: "updated", id: liveId });
            continue;
          }

          if (!assertWriteBudget()) {
            report.results.push({ status: "max-writes-reached", writesUsed, maxWrites: args.maxWrites });
            batchFailed = true;
            break;
          }

          const created = await apiJson(gate.apiBase, "POST", "/api/problems", {
            token,
            data: publicPayload(problem, { titleOverride: importTitle }),
            expectedStatuses: [200],
          });
          writesUsed += 1;
          wroteSomething = true;

          let recoveryInventory = inventory;
          if (!created.body?.id) {
            recoveryInventory = await listAllProblems(apiJson, gate.apiBase, { token });
            if (recoveryInventory.incomplete) {
              report.results.push({
                slug: problem.slug,
                status: "ambiguous-create-response",
                error: "POST missing id and inventory refresh incomplete",
              });
              batchFailed = true;
              break;
            }
            inventory.byTitle = recoveryInventory.byTitle;
            inventory.byId = recoveryInventory.byId;
          }

          const resolved = resolveCreatedProblem({
            responseBody: created.body,
            title: importTitle,
            inventoryByTitle: recoveryInventory.byTitle,
            priorIds: priorInventoryIds,
          });
          if (!resolved.ok) {
            report.results.push({
              slug: problem.slug,
              status: "ambiguous-create-response",
              error: resolved.reason,
            });
            batchFailed = true;
            break;
          }

          recordProblem(manifest, problem.slug, {
            id: resolved.id,
            numericId: resolved.numericId,
            title: importTitle,
            originalTitle: problem.title,
            hash,
            publicHash,
            renamed: importTitle !== problem.title,
            rollbackEligible: true,
          });
          slugToId[problem.slug] = resolved.id;
          noteInventoryRow({ id: resolved.id, title: importTitle, numericId: resolved.numericId });
          rollback.createdProblemIds.push(resolved.id);
          rollback.rollbackEligibleIds.push(resolved.id);
          await persist();
          report.results.push({
            slug: problem.slug,
            status: importTitle !== problem.title ? "created-mapped-title" : "created",
            id: resolved.id,
            title: importTitle,
          });
        } catch (error) {
          report.results.push({ slug: problem.slug, status: "failed", error: error.message });
          batchFailed = true;
        }
      }

      if (batchFailed) {
        report.results.push({
          status: "batch-aborted",
          batchOffset: offset,
          batchSize: args.batchSize,
          note: "--batch-size groups work; use --max-writes to bound creates; regenerate preflight before resume",
        });
        break;
      }
    }

    for (const bundle of bundles) {
      const problemIds = bundle.problemSlugs
        .map((slug) => slugToId[slug] || manifest.problems[slug]?.id)
        .filter(Boolean);
      if (problemIds.length !== bundle.problemSlugs.length) {
        report.results.push({
          bundle: bundle.name,
          status: "skipped-incomplete-problems",
          have: problemIds.length,
          need: bundle.problemSlugs.length,
        });
        continue;
      }

      const prior = manifest.bundles[bundle.category];
      if (prior?.id) {
        const live = await apiJson(gate.apiBase, "GET", `/api/bundles/${prior.id}`, {
          token,
          expectedStatuses: [200, 404],
        });
        if (live.status !== 200) {
          delete manifest.bundles[bundle.category];
        } else {
          const liveOrder = (live.body.problemIds || [])
            .map((x) => (typeof x === "string" ? x : x?.id))
            .filter(Boolean);
          const orderOk = bundlesEqualOrdered(problemIds, liveOrder);
          report.results.push({
            bundle: bundle.name,
            status: orderOk ? "bundle-exists-order-ok" : "bundle-exists-order-mismatch",
            id: prior.id,
          });
          continue;
        }
      }

      if (!assertWriteBudget()) {
        report.results.push({
          bundle: bundle.name,
          status: "max-writes-reached",
          writesUsed,
          maxWrites: args.maxWrites,
        });
        break;
      }

      try {
        const created = await apiJson(gate.apiBase, "POST", "/api/bundles", {
          token,
          data: {
            name: bundle.name,
            description: bundle.description,
            difficulty: bundle.difficulty,
            category: bundle.category,
            tags: bundle.tags,
            problemIds,
            totalProblems: problemIds.length,
            totalPoints: bundle.totalPoints,
            estimatedTotalTime: bundle.estimatedTotalTime,
            isPremium: false,
            price: 0,
            visibility: "PUBLIC",
            isActive: true,
          },
          expectedStatuses: [200],
        });
        writesUsed += 1;
        wroteSomething = true;
        const id = created.body?.id;
        if (!id) {
          report.results.push({ bundle: bundle.name, status: "ambiguous-bundle-create", error: "missing id" });
          continue;
        }
        recordBundle(manifest, bundle.category, { id, name: bundle.name, problemIds, rollbackEligible: true });
        rollback.createdBundleIds.push(id);
        rollback.rollbackEligibleIds.push(id);
        await persist();
        report.results.push({ bundle: bundle.name, status: "created", id, problemIds });
      } catch (error) {
        report.results.push({ bundle: bundle.name, status: "failed", error: error.message });
      }
    }

    await persist();
    if (wroteSomething) {
      mkdirSync(resolve(paths.stateDir, "preflight"), { recursive: true });
      writeFileSync(
        writeMarkerFile,
        JSON.stringify({ lastWriteAt: new Date().toISOString(), phase: args.phase, environment: environmentBound }, null, 2),
      );
    }

    const reportPath = writeSanitizedReport(
      paths.reportsDir,
      `${environmentBound}-phase${args.phase}-apply.json`,
      report,
    );
    console.log(`Apply finished. Manifest/report/rollback under state dir. Report: ${reportPath}`);
    if (wroteSomething) {
      console.log("Regenerate authenticated preflight before the next bounded apply.");
    }
    const failed = report.results.filter((r) =>
      [
        "failed",
        "conflict-unmanaged-title",
        "ambiguous-create-response",
        "ambiguous-title-collision",
        "batch-aborted",
        "max-writes-reached",
        "content-unverified",
        "content-hash-mismatch",
        "manual-reconciliation-required",
        "environment-binding-mismatch",
      ].includes(String(r.status)),
    );
    process.exitCode = failed.length ? 1 : 0;
  } finally {
    releaseManifestLock(lockPath);
  }
}

main().catch((error) => {
  console.error(error.message || "seed failed");
  process.exit(1);
});
