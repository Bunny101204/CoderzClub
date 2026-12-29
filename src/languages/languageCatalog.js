import { LANGUAGE_NAMES, RELEASE_ENABLED_LANGUAGE_IDS } from "../Components/LanguageTemplates.js";


/** Catalog order: verified languages first, then the remaining advertised IDs. */
export const CATALOG_LANGUAGE_IDS = Object.freeze([
  71, 54, 50, 62, 63, 51, 74, 60, 68, 72, 73, 78, 81, 83,
]);

/** Used only until GET /api/languages succeeds. Matches the current verified release set. */
export const FALLBACK_ENABLED_LANGUAGES = Object.freeze(
  RELEASE_ENABLED_LANGUAGE_IDS.map((id) => ({ id, name: LANGUAGE_NAMES[id] })),
);

function fallbackCatalog() {
  return CATALOG_LANGUAGE_IDS.map((id) => ({
    id,
    name: LANGUAGE_NAMES[id] || String(id),
    enabled: RELEASE_ENABLED_LANGUAGE_IDS.includes(id),
    liveProviderVerified: RELEASE_ENABLED_LANGUAGE_IDS.includes(id),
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
      enabled: item.enabled !== false,
      liveProviderVerified: item.liveProviderVerified === true,
    });
  }
  if (byId.size === 0) return getCatalogLanguages();
  return applyCatalog(CATALOG_LANGUAGE_IDS.map((id) => byId.get(id) || {
    id,
    name: LANGUAGE_NAMES[id] || String(id),
    enabled: false,
    liveProviderVerified: false,
  }));
}

export function applyEnabledLanguages(list) {
  const enabled = new Map();
  for (const item of Array.isArray(list) ? list : []) {
    const id = Number(item?.id);
    if (!Number.isInteger(id) || enabled.has(id)) continue;
    if (item.enabled === false) continue;
    enabled.set(id, displayName(item, id));
  }
  if (enabled.size === 0) return getEnabledLanguages();
  const next = fallbackCatalog().map((item) => ({
    ...item,
    name: enabled.get(item.id) || item.name,
    enabled: enabled.has(item.id),
    liveProviderVerified: enabled.has(item.id) && item.liveProviderVerified,
  }));
  for (const [id, name] of enabled) {
    if (!next.some((item) => item.id === id)) {
      next.push({ id, name, enabled: true, liveProviderVerified: false });
    }
  }
  applyCatalog(next);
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
  if (Array.isArray(body?.languages) && body.languages.length > 0) {
    applyCatalogLanguages(body.languages);
  } else {
    applyEnabledLanguages(body?.enabledLanguages);
  }
  return getCatalogLanguages();
}
