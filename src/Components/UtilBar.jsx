import React, { useRef } from "react";
import { EditorContextAPI } from "./EditorContextAPI";
import { useContext } from "react";
import { FILE_EXTENSIONS, languageIdFromFileName } from "./LanguageTemplates";
import { catalogLanguageLabel, isCatalogLanguageEnabled } from "../languages/languageCatalog.js";
import { useCatalogLanguages, useEnabledLanguages } from "../languages/useEnabledLanguages.js";

function UtilBar() {
  let c = useContext(EditorContextAPI);
  const fileInputRef = useRef();
  const catalogLanguages = useCatalogLanguages();
  const enabledLanguages = useEnabledLanguages();
  const accept = enabledLanguages
    .map((language) => FILE_EXTENSIONS[language.id])
    .filter(Boolean)
    .map((ext) => `.${ext}`)
    .join(",");

  const handleImportClick = () => {
    fileInputRef.current.click();
  };

  const handleFileChange = (e) => {
    const file = e.target.files[0];
    if (!file) return;
    const langId = languageIdFromFileName(file.name);
    if (!langId || !isCatalogLanguageEnabled(langId)) {
      alert("Unsupported file type. Please select a supported code file.");
      e.target.value = "";
      return;
    }
    const reader = new FileReader();
    reader.onload = (event) => {
      c.setSourceCode(event.target.result);
      c.setLanguageId(langId);
    };
    reader.readAsText(file);
    e.target.value = "";
  };

  return (
    <div className="mb-3">
      <label className="block text-sm font-medium text-gray-700 mb-1">
        Select Language:
      </label>
      <div className="w-full  flex flex-row-reverse;">
        <select
          value={c.languageId}
          onChange={(e) => c.setLanguageId(Number(e.target.value))}
          className=" w-10% text-black p-2 border rounded bg-white"
        >
          {catalogLanguages.map((language) => (
            <option key={language.id} value={language.id} disabled={!language.enabled}>
              {catalogLanguageLabel(language)}
            </option>
          ))}
        </select>
        <button className="bg-green-500 rounded-lg px-3 py-1" onClick={handleImportClick}> Import</button>
        <button 
          className="bg-blue-500 rounded-lg px-3 py-1 text-white" 
          onClick={() => c.downloadCode && c.downloadCode(c.sourceCode, c.languageId)}
          title="Save code as file"
        >
          Save
        </button>
        {/* Hidden file input for import */}
        <input
          type="file"
          ref={fileInputRef}
          style={{ display: "none" }}
          accept={accept}
          onChange={handleFileChange}
        />
      </div>
    </div>
  );
}

export default UtilBar;
