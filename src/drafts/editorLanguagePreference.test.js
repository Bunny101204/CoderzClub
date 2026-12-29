import test from "node:test";
import assert from "node:assert/strict";
import { readSavedEditorLanguage, saveEditorLanguage } from "./editorLanguagePreference.js";
import { applyEnabledLanguages, CATALOG_LANGUAGE_IDS, resetLanguageCatalogForTests } from "../languages/languageCatalog.js";

test("stale unsupported language preferences fall back to Python", () => {
  try {
    for (const value of ["999", "0", "-1", "NaN", "java", "", null]) {
      global.localStorage = { getItem: () => value };
      assert.equal(readSavedEditorLanguage("p1", null), 71);
    }
  } finally {
    delete global.localStorage;
  }
});

test("the selected release language is restored for the same problem", () => {
  applyEnabledLanguages(CATALOG_LANGUAGE_IDS.map((id) => ({ id })));
  const store = new Map();
  global.localStorage = {
    getItem: (key) => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => store.set(key, String(value)),
  };
  assert.equal(readSavedEditorLanguage("p1", null), 71);
  saveEditorLanguage("p1", null, 54);
  assert.equal(readSavedEditorLanguage("p1", null), 54);
  assert.equal(readSavedEditorLanguage("p2", null), 71);
  saveEditorLanguage("p2", null, 62);
  assert.equal(readSavedEditorLanguage("p2", null), 62);
  resetLanguageCatalogForTests();
  delete global.localStorage;
});

test("every certified catalog language can be selected and restored", () => {
  applyEnabledLanguages(CATALOG_LANGUAGE_IDS.map((id) => ({ id })));
  const store = new Map();
  global.localStorage = {
    getItem: (key) => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => store.set(key, String(value)),
  };
  for (const id of CATALOG_LANGUAGE_IDS) {
    saveEditorLanguage("p-all", null, id);
    assert.equal(readSavedEditorLanguage("p-all", null), id);
  }
  resetLanguageCatalogForTests();
  delete global.localStorage;
});

test("a language enabled by the backend catalog can be saved", () => {
  const store = new Map();
  global.localStorage = {
    getItem: (key) => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => store.set(key, String(value)),
  };
  applyEnabledLanguages([
    { id: 71, displayName: "Python", enabled: true },
    { id: 50, displayName: "C", enabled: true },
  ]);
  saveEditorLanguage("p1", null, 50);
  assert.equal(readSavedEditorLanguage("p1", null), 50);
  resetLanguageCatalogForTests();
  delete global.localStorage;
});
