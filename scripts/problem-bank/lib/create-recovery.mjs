/**
 * Recover from ambiguous POST /api/problems responses without creating duplicates.
 * Fail-closed when inventory cannot uniquely identify the created row.
 */
export function resolveCreatedProblem({
  responseBody,
  title,
  inventoryByTitle,
  priorIds = new Set(),
}) {
  const id = responseBody?.id != null ? String(responseBody.id) : null;
  if (id) {
    return {
      ok: true,
      id,
      numericId: responseBody?.numericId,
      method: "response-id",
    };
  }

  const matches = (inventoryByTitle.get(String(title)) || []).filter(
    (row) => row?.id != null && !priorIds.has(String(row.id)),
  );

  if (matches.length === 1) {
    return {
      ok: true,
      id: String(matches[0].id),
      numericId: matches[0].numericId,
      method: "title-inventory-unique",
      ambiguous: false,
    };
  }

  if (matches.length === 0) {
    return {
      ok: false,
      ambiguous: true,
      reason: `POST succeeded without id and no new inventory row for title "${title}"`,
    };
  }

  return {
    ok: false,
    ambiguous: true,
    reason: `POST succeeded without id and ${matches.length} candidate inventory rows for title "${title}"`,
  };
}
