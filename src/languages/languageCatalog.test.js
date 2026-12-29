import test from "node:test";
import assert from "node:assert/strict";
import {
  applyCatalogLanguages,
  applyEnabledLanguages,
  catalogLanguageLabel,
  CATALOG_LANGUAGE_IDS,
  getCatalogLanguages,
  getEnabledLanguageIds,
  isCatalogLanguageEnabled,
  loadLanguageCatalog,
  resetLanguageCatalogForTests,
} from "./languageCatalog.js";

test("fallback catalog lists and enables all 14 certified languages", () => {
  resetLanguageCatalogForTests();
  const catalog = getCatalogLanguages();
  assert.deepEqual(catalog.map((item) => item.id), [...CATALOG_LANGUAGE_IDS]);
  assert.equal(catalog.length, 14);
  assert.deepEqual(getEnabledLanguageIds(), [...CATALOG_LANGUAGE_IDS]);
  assert.equal(catalogLanguageLabel(catalog.find((item) => item.id === 62)), "Java");
  assert.equal(isCatalogLanguageEnabled(62), true);
});

test("catalog keeps every advertised language and marks unverified ones unavailable", () => {
  resetLanguageCatalogForTests();
  applyCatalogLanguages([
    { id: 71, displayName: "Python", enabled: true, liveProviderVerified: true },
    { id: 54, displayName: "C++", enabled: true, liveProviderVerified: true },
    { id: 50, displayName: "C", enabled: false, liveProviderVerified: false },
    { id: 62, displayName: "Java", enabled: false, liveProviderVerified: false },
  ]);
  const catalog = getCatalogLanguages();
  assert.equal(catalog.length, 14);
  assert.deepEqual(getEnabledLanguageIds(), [71, 54]);
  assert.equal(isCatalogLanguageEnabled(50), false);
  assert.equal(catalogLanguageLabel(catalog.find((item) => item.id === 50)), "C (unavailable)");
  resetLanguageCatalogForTests();
});

test("catalog keeps only enabled languages from the API payload", () => {
  resetLanguageCatalogForTests();
  applyEnabledLanguages([
    { id: 71, displayName: "Python", enabled: true },
    { id: 50, displayName: "C", enabled: true },
    { id: 62, displayName: "Java", enabled: false },
  ]);
  assert.deepEqual(getEnabledLanguageIds(), [71, 50]);
  assert.equal(isCatalogLanguageEnabled(50), true);
  assert.equal(isCatalogLanguageEnabled(62), false);
  assert.equal(getCatalogLanguages().length, 14);
  resetLanguageCatalogForTests();
});

test("an empty catalog response does not wipe the verified fallback", async () => {
  resetLanguageCatalogForTests();
  const loaded = await loadLanguageCatalog(async () => ({
    ok: true,
    json: async () => ({ languages: [], enabledLanguages: [] }),
  }), "/api/languages");
  assert.equal(loaded.length, 14);
  assert.deepEqual(getEnabledLanguageIds(), [...CATALOG_LANGUAGE_IDS]);
  resetLanguageCatalogForTests();
});

test("a failed catalog response leaves the fallback in place", async () => {
  resetLanguageCatalogForTests();
  await assert.rejects(() => loadLanguageCatalog(async () => ({ ok: false }), "/api/languages"));
  assert.equal(isCatalogLanguageEnabled(71), true);
  assert.equal(isCatalogLanguageEnabled(54), true);
  assert.equal(isCatalogLanguageEnabled(62), true);
  assert.equal(getCatalogLanguages().length, 14);
});

test("the catalog endpoint payload is preferred over the enabled-only list", async () => {
  resetLanguageCatalogForTests();
  await loadLanguageCatalog(async () => ({
    ok: true,
    json: async () => ({
      languages: [
        { id: 71, displayName: "Python", enabled: true, liveProviderVerified: true },
        { id: 54, displayName: "C++", enabled: true, liveProviderVerified: true },
        { id: 50, displayName: "C", enabled: true, liveProviderVerified: true },
        { id: 62, displayName: "Java", enabled: false, liveProviderVerified: false },
      ],
      enabledLanguages: [
        { id: 71, displayName: "Python", enabled: true },
        { id: 54, displayName: "C++", enabled: true },
      ],
    }),
  }), "/api/languages");
  assert.equal(isCatalogLanguageEnabled(50), true);
  assert.equal(isCatalogLanguageEnabled(62), false);
  assert.equal(getCatalogLanguages().length, 14);
  resetLanguageCatalogForTests();
});
