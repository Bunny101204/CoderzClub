/**
 * Stable slug → production import title overrides for known catalog collisions.
 * Private bank definitions and slugs remain unchanged; the importer applies these
 * titles only when creating/reconciling against a target API.
 */
export const COLLISION_TITLE_BY_SLUG = Object.freeze({
  "reverse-array": "Reverse an Integer Array",
  "move-zeroes": "Move Zeroes to End",
  "remove-duplicates-sorted-array": "Unique Values from Sorted Array",
  "merge-sorted-arrays": "Merge Two Sorted Integer Arrays",
  "two-sum": "Two Sum — Index Pair",
  "contains-duplicate": "Detect Duplicate Values",
  "majority-element": "Find the Majority Element",
  "valid-anagram": "Case-Sensitive Anagram Check",
  "longest-common-prefix": "Longest Common Prefix of N Strings",
  "string-compression": "Run-Length String Compression",
  "valid-parentheses": "Valid Bracket Sequence",
});

export function resolveImportTitle(problem) {
  const mapped = COLLISION_TITLE_BY_SLUG[problem.slug];
  return mapped || problem.title;
}

export function titleMappingEntries() {
  return Object.entries(COLLISION_TITLE_BY_SLUG).map(([slug, resolvedTitle]) => ({
    slug,
    originalTitleHint: null,
    resolvedTitle,
  }));
}
