import { existsSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { phaseDefinitionsPath } from "./paths.mjs";

export async function loadPhaseBank(bankRoot, phase) {
  const phaseDir = phaseDefinitionsPath(bankRoot, phase);
  if (!existsSync(phaseDir)) {
    throw new Error(`Missing private phase bank at ${phaseDir}`);
  }
  const mod = await import(pathToFileURL(phaseDir).href);
  const problems = mod.getPhaseProblems
    ? mod.getPhaseProblems()
    : mod.getPhase1Problems
      ? mod.getPhase1Problems()
      : [];
  const bundles = mod.getPhaseBundles
    ? mod.getPhaseBundles(problems)
    : mod.getPhase1Bundles
      ? mod.getPhase1Bundles(problems)
      : [];
  return { problems, bundles };
}
