import test from "node:test";
import assert from "node:assert/strict";
import { resolveCreatedProblem } from "./create-recovery.mjs";

test("uses response id when present", () => {
  const result = resolveCreatedProblem({
    responseBody: { id: "new1", numericId: 99 },
    title: "Two Sum",
    inventoryByTitle: new Map(),
  });
  assert.equal(result.ok, true);
  assert.equal(result.id, "new1");
});

test("recovers unique new title match without creating duplicate", () => {
  const inventoryByTitle = new Map([
    ["Two Sum", [{ id: "old", title: "Two Sum" }, { id: "new2", title: "Two Sum" }]],
  ]);
  const result = resolveCreatedProblem({
    responseBody: {},
    title: "Two Sum",
    inventoryByTitle,
    priorIds: new Set(["old"]),
  });
  assert.equal(result.ok, true);
  assert.equal(result.id, "new2");
});

test("fail-closed on ambiguous create response", () => {
  const inventoryByTitle = new Map([
    ["Two Sum", [{ id: "a", title: "Two Sum" }, { id: "b", title: "Two Sum" }]],
  ]);
  const result = resolveCreatedProblem({
    responseBody: {},
    title: "Two Sum",
    inventoryByTitle,
    priorIds: new Set(),
  });
  assert.equal(result.ok, false);
  assert.equal(result.ambiguous, true);
});
