package com.coderzclub.service;

import com.coderzclub.model.ExecutionMode;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

class LanguageCapabilityCatalogTest {
    private final LanguageCapabilityCatalog catalog = new LanguageCapabilityCatalog();

    private static final int[] CATALOG_IDS = {71, 54, 62, 63, 50, 51, 74, 60, 68, 72, 73, 78, 81, 83};

    @Test
    void catalogContainsOnlyIntentionalEditorLanguages() {
        assertEquals(14, catalog.all().size());
        for (int id : CATALOG_IDS) {
            assertTrue(catalog.isEnabled(id), "language " + id + " should be enabled");
        }
        assertEquals(14, catalog.enabled().size());
    }

    @Test
    void releaseLanguagesAreLiveProviderVerified() {
        for (LanguageCapability capability : catalog.all()) {
            assertTrue(capability.enabled());
            assertTrue(capability.liveProviderVerified());
        }
        assertTrue(catalog.anyLiveProviderVerified());
        assertEquals(14, catalog.enabled().size());
    }

    @Test
    void randomIdsInsideLegacyValidatorRangeAreNotAdvertised() {
        assertNull(catalog.get(1));
        assertNull(catalog.get(7));
        assertNull(catalog.get(45));
        assertNull(catalog.get(91));
        assertFalse(catalog.isEnabled(1));
        assertFalse(catalog.isEnabled(45));
        assertFalse(catalog.isEnabled(91));
    }

    @Test
    void batchStdinIsUnsupportedForEveryCatalogLanguage() {
        for (LanguageCapability capability : catalog.all()) {
            assertFalse(capability.batchStdinProgram());
            assertTrue(capability.standardPerCase());
            assertFalse(catalog.supports(capability.id(), ExecutionMode.BATCH_STDIN_PROGRAM));
        }
    }

    @Test
    void harnessSupportIsOnlyForEnabledJavaPythonCppWhenEnabled() {
        assertTrue(catalog.supports(62, ExecutionMode.FUNCTION_HARNESS_BATCH));
        assertTrue(catalog.supports(71, ExecutionMode.FUNCTION_HARNESS_BATCH));
        assertTrue(catalog.supports(54, ExecutionMode.FUNCTION_HARNESS_BATCH));
        for (int id : CATALOG_IDS) {
            assertTrue(catalog.supports(id, ExecutionMode.STANDARD_PER_CASE), "language " + id + " should support standard mode");
            if (id != 62 && id != 71 && id != 54) {
                assertFalse(catalog.supports(id, ExecutionMode.FUNCTION_HARNESS_BATCH), "language " + id + " should not advertise harness");
            }
        }
    }

    @Test
    void stdinStdoutAliasIsStandard() {
        assertEquals(ExecutionMode.STANDARD_PER_CASE, ExecutionMode.fromValue("STDIN_STDOUT"));
        assertEquals(ExecutionMode.STANDARD_PER_CASE, ExecutionMode.canonical(null));
        assertEquals(ExecutionMode.STANDARD_PER_CASE, ExecutionMode.canonical(ExecutionMode.FUNCTION));
    }
}
