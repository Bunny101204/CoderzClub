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
  importLanguageSource,
  loadLanguageCatalog,
  languagesForMode,
  resetLanguageCatalogForTests,
} from "./languageCatalog.js";

test("fallback shows all 14 but enables only Python and C++", () => {
  resetLanguageCatalogForTests();
  const catalog = getCatalogLanguages();
  assert.deepEqual(catalog.map((item) => item.id), [...CATALOG_LANGUAGE_IDS]);
  assert.equal(catalog.length, 14);
  assert.deepEqual(getEnabledLanguageIds(), [71, 54]);
  assert.equal(catalogLanguageLabel(catalog.find((item) => item.id === 62)), "Java (unavailable)");
  assert.equal(isCatalogLanguageEnabled(62), false);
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

test("an explicitly empty catalog disables all languages", async () => {
  resetLanguageCatalogForTests();
  const loaded = await loadLanguageCatalog(async () => ({
    ok: true,
    json: async () => ({ languages: [], enabledLanguages: [] }),
  }), "/api/languages");
  assert.equal(loaded.length, 14);
  assert.deepEqual(getEnabledLanguageIds(), []);
  resetLanguageCatalogForTests();
});

test("a failed catalog response leaves the fallback in place", async () => {
  resetLanguageCatalogForTests();
  await assert.rejects(() => loadLanguageCatalog(async () => ({ ok: false }), "/api/languages"));
  assert.equal(isCatalogLanguageEnabled(71), true);
  assert.equal(isCatalogLanguageEnabled(54), true);
  assert.equal(isCatalogLanguageEnabled(62), false);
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

test("the server controls execution modes and cannot introduce unknown IDs", () => {
  const harness = [71, 54, 62];
  const rows = CATALOG_LANGUAGE_IDS.map((id) => ({
    id, enabled: true, standardPerCase: true, functionHarnessBatch: harness.includes(id),
  }));
  const catalog = applyCatalogLanguages([...rows, { id: 999, enabled: true }]);
  const ids = (mode) => languagesForMode(catalog, mode).filter(x => x.enabled).map(x => x.id);
  assert.deepEqual(ids("STANDARD_PER_CASE"), [...CATALOG_LANGUAGE_IDS]);
  assert.deepEqual(ids("FUNCTION_HARNESS_BATCH"), harness);
  assert.deepEqual(ids("BATCH_STDIN_PROGRAM"), []);
  applyEnabledLanguages([]);
  assert.deepEqual(getEnabledLanguageIds(), []);
  resetLanguageCatalogForTests();
});

test("import keeps the outgoing draft and ignores a disabled language", () => {
  resetLanguageCatalogForTests();
  let text = "python draft";
  let outgoing;
  const editor = {
    setLanguageId() { outgoing = text; text = "template"; },
    setSourceCode(value) { text = value; },
  };
  importLanguageSource(editor, 62, "ignored");
  assert.equal(text, "python draft");
  applyEnabledLanguages([{ id: 62 }]);
  importLanguageSource(editor, 62, "class Main {}");
  assert.equal(outgoing, "python draft");
  assert.equal(text, "class Main {}");
  resetLanguageCatalogForTests();
});
