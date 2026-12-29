package com.coderzclub.controller;

import com.coderzclub.service.LanguageCapability;
import com.coderzclub.service.LanguageCapabilityCatalog;
import org.junit.jupiter.api.Test;

import java.util.List;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

class LanguageCatalogControllerTest {
    @Test
    void catalogEndpointExposesIntentionalLanguagesOnly() {
        Map<String, Object> body = new LanguageCatalogController(new LanguageCapabilityCatalog()).list();
        @SuppressWarnings("unchecked")
        List<LanguageCapability> languages = (List<LanguageCapability>) body.get("languages");
        @SuppressWarnings("unchecked")
        List<LanguageCapability> enabled = (List<LanguageCapability>) body.get("enabledLanguages");
        assertEquals(true, body.get("liveProviderVerified"));
        assertEquals(14, languages.size());
        assertEquals(14, enabled.size());
        assertTrue(enabled.stream().allMatch(LanguageCapability::enabled));
        for (int id : new int[] {71, 54, 62, 63, 50, 51, 74, 60, 68, 72, 73, 78, 81, 83}) {
            assertTrue(enabled.stream().anyMatch(item -> item.id() == id), "enabled catalog missing " + id);
            assertTrue(languages.stream().anyMatch(item -> item.id() == id && item.liveProviderVerified()));
        }
        assertFalse(languages.stream().anyMatch(item -> item.id() == 1 || item.id() == 45 || item.id() == 91));
        assertFalse(languages.stream().anyMatch(LanguageCapability::batchStdinProgram));
    }
}
