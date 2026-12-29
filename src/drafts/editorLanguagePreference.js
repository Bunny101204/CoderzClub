import { isCatalogLanguageEnabled } from "../languages/languageCatalog.js";

const DEFAULT_EDITOR_LANGUAGE = 71;

function editorLanguageKey(problemId, contestId) {
  return `coderzclub:editor-language:v1:${contestId || "practice"}:${problemId || "scratch"}`;
}

function isReleaseEnabledLanguage(languageId) {
  return isCatalogLanguageEnabled(languageId);
}

export function readStoredEditorLanguageId(problemId, contestId) {
  const key = editorLanguageKey(problemId, contestId);
  if (!key || typeof localStorage === "undefined") return null;
  try {
    const parsed = Number(localStorage.getItem(key));
    return Number.isInteger(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export function readSavedEditorLanguage(problemId, contestId) {
  const stored = readStoredEditorLanguageId(problemId, contestId);
  return isReleaseEnabledLanguage(stored) ? stored : DEFAULT_EDITOR_LANGUAGE;
}

export function saveEditorLanguage(problemId, contestId, languageId) {
  const key = editorLanguageKey(problemId, contestId);
  if (!key) return;
  try {
    if (!isReleaseEnabledLanguage(languageId)) return;
    localStorage.setItem(key, String(languageId));
  } catch {
    // The selected language still applies for this visit when storage is unavailable.
  }
}
