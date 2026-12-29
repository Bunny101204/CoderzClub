import { languageSupportsMode } from "../Components/executionModes.js";
import { LANGUAGE_NAMES, RELEASE_ENABLED_LANGUAGE_IDS } from "../Components/LanguageTemplates.js";


export const CATALOG_LANGUAGE_IDS = Object.freeze([...RELEASE_ENABLED_LANGUAGE_IDS]);

// Only the two languages shared with the previous backend are safe before discovery.
const fallbackIds = [71, 54];

export function languagesForMode(list, mode) {
  return list.map((item) => ({
    ...item,
    enabled: item.enabled && languageSupportsMode(item, mode),
  }));
}

function fallbackCatalog() {
  return CATALOG_LANGUAGE_IDS.map((id) => ({
    id,
    name: LANGUAGE_NAMES[id] || String(id),
    enabled: fallbackIds.includes(id),
    functionHarnessBatch: fallbackIds.includes(id),
    liveProviderVerified: false,
  }));
}

let catalogLanguages = fallbackCatalog();
const listeners = new Set();

function notify() {
  for (const listener of listeners) listener(getCatalogLanguages());
}

function cloneCatalog(list) {
  return list.map((item) => ({ ...item }));
}

function displayName(item, id) {
  return item?.displayName || item?.name || LANGUAGE_NAMES[id] || String(id);
}

export function getCatalogLanguages() {
  return cloneCatalog(catalogLanguages);
}

export function getEnabledLanguages() {
  return catalogLanguages.filter((item) => item.enabled).map((item) => ({ ...item }));
}

export function getEnabledLanguageIds() {
  return catalogLanguages.filter((item) => item.enabled).map((item) => item.id);
}

export function isCatalogLanguageEnabled(languageId) {
  return catalogLanguages.some((item) => item.id === Number(languageId) && item.enabled);
}

export function catalogLanguageLabel(language) {
  if (!language) return "";
  return language.enabled ? language.name : `${language.name} (unavailable)`;
}

export function subscribeEnabledLanguages(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function applyCatalog(next) {
  catalogLanguages = next;
  notify();
  return getCatalogLanguages();
}

export function applyCatalogLanguages(list) {
  const byId = new Map();
  for (const item of Array.isArray(list) ? list : []) {
    const id = Number(item?.id);
    if (!Number.isInteger(id) || !CATALOG_LANGUAGE_IDS.includes(id) || byId.has(id)) continue;
    byId.set(id, {
      id,
      name: displayName(item, id),
      enabled: item.enabled === true,
      standardPerCase: item.standardPerCase !== false,
      functionHarnessBatch: item.functionHarnessBatch === true,
      liveProviderVerified: item.liveProviderVerified === true,
    });
  }
  return applyCatalog(CATALOG_LANGUAGE_IDS.map((id) => byId.get(id) || {
    id,
    name: LANGUAGE_NAMES[id] || String(id),
    enabled: false,
    liveProviderVerified: false,
  }));
}

export function applyEnabledLanguages(list) {
  applyCatalogLanguages((Array.isArray(list) ? list : []).map((item) => ({
    ...item,
    enabled: item?.enabled === undefined || item.enabled === true,
  })));
  return getEnabledLanguages();
}

export function resetLanguageCatalogForTests() {
  catalogLanguages = fallbackCatalog();
  notify();
}

export async function loadLanguageCatalog(fetchImpl, url) {
  const response = await fetchImpl(url);
  if (!response?.ok) {
    throw new Error("Language catalog is unavailable");
  }
  const body = await response.json();
  if (Array.isArray(body?.languages)) {
    applyCatalogLanguages(body.languages);
  } else if (Array.isArray(body?.enabledLanguages)) {
    applyEnabledLanguages(body.enabledLanguages);
  } else {
    throw new Error("Invalid language catalog");
  }
  return getCatalogLanguages();
}

// Recheck after FileReader completes. Switching saves the old draft and installs
// the destination template, so apply the imported text last.
export function importLanguageSource(editor, id, source) {
  if (!isCatalogLanguageEnabled(id)) return;
  editor.setLanguageId(id);
  editor.setSourceCode(source);
}
