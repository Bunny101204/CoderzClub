import { useEffect, useState } from "react";
import { apiFetch } from "../apiClient";
import {
  getCatalogLanguages,
  getEnabledLanguages,
  loadLanguageCatalog,
  subscribeEnabledLanguages,
} from "./languageCatalog.js";

function useCatalogSubscription(read) {
  const [languages, setLanguages] = useState(read);

  useEffect(() => {
    const unsubscribe = subscribeEnabledLanguages(() => setLanguages(read()));
    loadLanguageCatalog((path) => apiFetch(path), "/api/languages").catch(() => {
      // Keep the verified fallback until the catalog can be loaded.
    });
    return unsubscribe;
  }, [read]);

  return languages;
}

export function useCatalogLanguages() {
  return useCatalogSubscription(getCatalogLanguages);
}

export function useEnabledLanguages() {
  return useCatalogSubscription(getEnabledLanguages);
}
