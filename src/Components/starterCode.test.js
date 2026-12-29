import assert from "node:assert/strict";
import test from "node:test";
import {
  chooseStarterCode,
  FILE_EXTENSIONS,
  getTemplate,
  LANGUAGE_NAMES,
  LANGUAGE_TEMPLATES,
  languageIdFromFileName,
  RELEASE_ENABLED_LANGUAGE_IDS,
} from "./LanguageTemplates.js";

test("problem starter is used for its language", () => {
  assert.equal(chooseStarterCode(62, "public class Main {}", 62), "public class Main {}");
});

test("another language uses that language template", () => {
  assert.equal(chooseStarterCode(71, "public class Main {}", 62), getTemplate(71));
  assert.match(chooseStarterCode(71, "", 62), /Your code goes here/);
});

test("a blank problem starter falls back to the language template", () => {
  assert.equal(chooseStarterCode(54, "   ", 54), getTemplate(54));
});

test("all 14 catalog languages have starter templates and import extensions", () => {
  assert.equal(RELEASE_ENABLED_LANGUAGE_IDS.length, 14);
  for (const id of RELEASE_ENABLED_LANGUAGE_IDS) {
    assert.equal(typeof LANGUAGE_NAMES[id], "string");
    assert.match(LANGUAGE_TEMPLATES[id], /Your code goes here/);
    assert.equal(getTemplate(id), LANGUAGE_TEMPLATES[id]);
    assert.equal(languageIdFromFileName(`solution.${FILE_EXTENSIONS[id]}`), id);
    assert.equal(chooseStarterCode(id, "problem starter", 71), id === 71 ? "problem starter" : LANGUAGE_TEMPLATES[id]);
  }
});
