import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, "../../..");

function parseEnvFile(filePath) {
  if (!existsSync(filePath)) return {};
  const out = {};
  for (const line of readFileSync(filePath, "utf8").split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq <= 0) continue;
    out[trimmed.slice(0, eq).trim()] = trimmed.slice(eq + 1).trim();
  }
  return out;
}

/**
 * Resolve private bank definitions root and writable state directory.
 * Definitions default to repo `.local/problem-bank` (or PROBLEM_BANK_ROOT).
 * State (manifests/reports/preflight/rollback) defaults to PROBLEM_BANK_STATE_DIR
 * or `<repo>/.local/problem-bank-state` so generated artifacts stay out of tracked paths
 * and can be isolated from an external shared bank.
 */
export function resolveProblemBankPaths(env = process.env) {
  const fileEnv = parseEnvFile(resolve(repoRoot, ".local/problem-bank-paths.env"));
  const bankRoot =
    env.PROBLEM_BANK_ROOT ||
    fileEnv.PROBLEM_BANK_ROOT ||
    resolve(repoRoot, ".local/problem-bank");
  const stateDir =
    env.PROBLEM_BANK_STATE_DIR ||
    fileEnv.PROBLEM_BANK_STATE_DIR ||
    resolve(repoRoot, ".local/problem-bank-state");
  return {
    repoRoot,
    bankRoot,
    stateDir,
    manifestsDir: resolve(stateDir, "manifests"),
    reportsDir: resolve(stateDir, "reports"),
    preflightDir: resolve(stateDir, "preflight"),
    rollbackDir: resolve(stateDir, "rollback"),
  };
}

export function phaseDefinitionsPath(bankRoot, phase) {
  return resolve(bankRoot, `phase${phase}`, "index.mjs");
}
