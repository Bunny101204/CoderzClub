package com.coderzclub.service;

import com.coderzclub.model.ExecutionMode;
import org.springframework.stereotype.Component;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * Intentional CoderzClub language catalog. Entries are the editor-supported languages,
 * not every syntactically valid Judge0 ID. Only languages with {@code enabled=true} may
 * be submitted. {@code liveProviderVerified} stays false until a live Judge0 probe
 * succeeds for that language on the target runtime. BATCH_STDIN_PROGRAM is reserved
 * and unsupported.
 *
 * <p>All 14 catalog languages were live-verified on {@code coderzclub-judge0-1}
 * with isolate {@code --cg} retained: hello-world Accepted plus Wrong Answer
 * verdict checks. Function-harness support stays limited to Python, C++, and Java.
 */
@Component
public class LanguageCapabilityCatalog {
    private final Map<Integer, LanguageCapability> byId = new LinkedHashMap<>();

    public LanguageCapabilityCatalog() {
        add(71, "Python", true, true, true);
        add(54, "C++", true, true, true);
        add(62, "Java", true, true, true);
        add(63, "JavaScript", true, false, true);
        add(50, "C", true, false, true);
        add(51, "C#", true, false, true);
        add(74, "TypeScript", true, false, true);
        add(60, "Go", true, false, true);
        add(68, "PHP", true, false, true);
        add(72, "Ruby", true, false, true);
        add(73, "Rust", true, false, true);
        add(78, "Kotlin", true, false, true);
        add(81, "Scala", true, false, true);
        add(83, "Swift", true, false, true);
    }

    private void add(int id, String name, boolean enabled, boolean harness, boolean liveVerified) {
        byId.put(id, new LanguageCapability(id, name, enabled, true, false, harness, liveVerified));
    }

    public LanguageCapability get(Integer languageId) {
        if (languageId == null) {
            return null;
        }
        return byId.get(languageId);
    }

    public boolean isEnabled(Integer languageId) {
        LanguageCapability capability = get(languageId);
        return capability != null && capability.enabled();
    }

    public boolean supports(Integer languageId, ExecutionMode mode) {
        LanguageCapability capability = get(languageId);
        if (capability == null || !capability.enabled()) {
            return false;
        }
        ExecutionMode canonical = ExecutionMode.canonical(mode);
        return switch (canonical) {
            case FUNCTION_HARNESS_BATCH -> capability.functionHarnessBatch();
            case BATCH_STDIN_PROGRAM -> false;
            default -> capability.standardPerCase();
        };
    }

    public List<LanguageCapability> all() {
        return new ArrayList<>(byId.values());
    }

    public List<LanguageCapability> enabled() {
        return all().stream().filter(LanguageCapability::enabled).toList();
    }

    public boolean anyLiveProviderVerified() {
        return all().stream().anyMatch(LanguageCapability::liveProviderVerified);
    }
}
