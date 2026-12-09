/**
 * Enumerate the full problem catalog using the live API pagination contract.
 * Supports offset pages (`page`/`size` + `problems`/`content`) and cursor mode
 * (`cursor`/`limit` + `nextCursor`) when the server advertises a cursor.
 */
export async function listAllProblems(apiJson, apiBase, { token, pageSize = 50, maxPages = 500 } = {}) {
  if (!apiBase) throw new Error("apiBase is required for inventory");
  const byId = new Map();
  let page = 0;
  let usedCursor = false;
  let nextCursor = null;
  let pagesFetched = 0;
  let incomplete = false;
  let reason = null;

  while (pagesFetched < maxPages) {
    pagesFetched += 1;
    let path;
    if (usedCursor || nextCursor) {
      usedCursor = true;
      const cursorParam = nextCursor ? `&cursor=${encodeURIComponent(nextCursor)}` : "";
      path = `/api/problems?limit=${pageSize}${cursorParam}`;
    } else {
      path = `/api/problems?page=${page}&size=${pageSize}`;
    }

    let response;
    try {
      response = await apiJson(apiBase, "GET", path, {
        token,
        expectedStatuses: [200],
      });
    } catch (error) {
      incomplete = true;
      reason = error.message || "inventory request failed";
      break;
    }

    const body = response.body;
    const rows = Array.isArray(body?.content)
      ? body.content
      : Array.isArray(body?.problems)
        ? body.problems
        : Array.isArray(body)
          ? body
          : null;

    if (!rows) {
      incomplete = true;
      reason = "unrecognized problems list payload shape";
      break;
    }

    for (const row of rows) {
      if (row?.id != null) byId.set(String(row.id), row);
    }

    if (usedCursor) {
      nextCursor = body?.nextCursor ?? null;
      if (!nextCursor || rows.length === 0) break;
      continue;
    }

    // Offset mode: switch to cursor follow-up when server returns nextCursor with a full page,
    // otherwise advance page until short page or totalItems exhausted.
    if (body?.nextCursor && rows.length >= pageSize) {
      usedCursor = true;
      nextCursor = body.nextCursor;
      continue;
    }

    const totalItems = Number(body?.totalItems);
    if (Number.isFinite(totalItems) && byId.size >= totalItems) break;
    if (rows.length < pageSize) break;
    page += 1;
  }

  if (pagesFetched >= maxPages) {
    incomplete = true;
    reason = reason || `hit maxPages=${maxPages} before inventory completed`;
  }

  return {
    problems: [...byId.values()],
    byId,
    byTitle: indexByTitle([...byId.values()]),
    incomplete,
    reason,
    pagesFetched,
    mode: usedCursor ? "cursor" : "page",
  };
}

export function indexByTitle(rows) {
  const map = new Map();
  for (const row of rows) {
    if (!row?.title) continue;
    const key = String(row.title);
    const list = map.get(key) || [];
    list.push(row);
    map.set(key, list);
  }
  return map;
}

export async function listAllBundles(apiJson, apiBase, { token, expectedStatuses = [200] } = {}) {
  // Prefer admin listing when authenticated so inactive / non-accessible rows are visible.
  const paths = token
    ? ["/api/bundles/admin/all", "/api/bundles?page=0&size=200"]
    : ["/api/bundles?page=0&size=200"];

  let lastReason = null;
  for (const path of paths) {
    try {
      const response = await apiJson(apiBase, "GET", path, {
        token,
        expectedStatuses: token && path.includes("/admin/") ? [200, 403, 404] : expectedStatuses,
      });
      if (response.status !== 200) {
        lastReason = `${path} returned HTTP ${response.status}`;
        continue;
      }
      const body = response.body;
      const rows = Array.isArray(body)
        ? body
        : Array.isArray(body?.bundles)
          ? body.bundles
          : Array.isArray(body?.content)
            ? body.content
            : null;
      if (!rows) {
        lastReason = `unrecognized bundles payload shape from ${path}`;
        continue;
      }
      return {
        bundles: rows,
        incomplete: false,
        reason: null,
        source: path,
        includesInactive: path.includes("/admin/"),
      };
    } catch (error) {
      lastReason = error.message || `failed ${path}`;
    }
  }
  return { bundles: [], incomplete: true, reason: lastReason || "bundle inventory failed" };
}
