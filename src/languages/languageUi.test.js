import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const editor = fs.readFileSync(new URL("../Components/Judge0CodeEditor.jsx", import.meta.url), "utf8");
const utilBar = fs.readFileSync(new URL("../Components/UtilBar.jsx", import.meta.url), "utf8");

test("language dropdowns render the full catalog and mark unavailable languages", () => {
  assert.match(editor, /catalogLanguages\.map/);
  assert.match(utilBar, /catalogLanguages\.map/);
  assert.match(editor, /catalogLanguageLabel/);
  assert.match(utilBar, /catalogLanguageLabel/);
  assert.match(editor, /disabled=\{!language\.enabled\}/);
  assert.match(utilBar, /disabled=\{!language\.enabled\}/);
  assert.equal(editor.includes('<option value={71}>Python</option>'), false);
  assert.equal(utilBar.includes('<option value={71}>Python</option>'), false);
  assert.match(editor, /useCatalogLanguages/);
  assert.match(utilBar, /importLanguageSource/);
});

test("disabled languages cannot be selected or imported", () => {
  assert.match(editor, /if \(!isCatalogLanguageEnabled\(next\)\) return;/);
  assert.match(utilBar, /!enabledLanguages\.some/);
});

test("language selection loads the backend catalog rather than a hardcoded pair", () => {
  assert.match(editor, /loadLanguageCatalog|useCatalogLanguages/);
  assert.match(editor, /<UtilBar catalogLanguages=\{catalogLanguages\}/);
  assert.equal(editor.includes("SUPPORTED_LANGUAGES"), false);
});
