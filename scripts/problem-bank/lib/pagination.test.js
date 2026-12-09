import test from "node:test";
import assert from "node:assert/strict";
import { listAllProblems, indexByTitle } from "./pagination.mjs";

test("complete pagination follows page then stops on short page", async () => {
  const calls = [];
  const apiJson = async (_base, method, path) => {
    calls.push(path);
    if (path.includes("page=0")) {
      return {
        status: 200,
        body: {
          totalItems: 3,
          problems: [
            { id: "1", title: "A" },
            { id: "2", title: "B" },
          ],
        },
      };
    }
    return {
      status: 200,
      body: { totalItems: 3, problems: [{ id: "3", title: "C" }] },
    };
  };
  const result = await listAllProblems(apiJson, "http://example.test", { pageSize: 2 });
  assert.equal(result.incomplete, false);
  assert.equal(result.problems.length, 3);
  assert.equal(result.byTitle.get("A")[0].id, "1");
  assert.ok(calls.length >= 2);
});

test("complete pagination follows nextCursor", async () => {
  const apiJson = async (_base, method, path) => {
    if (!path.includes("cursor=")) {
      return {
        status: 200,
        body: {
          problems: [{ id: "1", title: "A" }],
          nextCursor: "cur-2",
          totalItems: 2,
        },
      };
    }
    return {
      status: 200,
      body: {
        problems: [{ id: "2", title: "B" }],
        nextCursor: null,
      },
    };
  };
  const result = await listAllProblems(apiJson, "http://example.test", { pageSize: 1 });
  assert.equal(result.incomplete, false);
  assert.equal(result.problems.length, 2);
  assert.equal(result.mode, "cursor");
});

test("fail-closed on unrecognized payload", async () => {
  const apiJson = async () => ({ status: 200, body: { unexpected: true } });
  const result = await listAllProblems(apiJson, "http://example.test");
  assert.equal(result.incomplete, true);
  assert.match(result.reason, /unrecognized/);
});

test("indexByTitle groups collisions", () => {
  const map = indexByTitle([
    { id: "1", title: "Two Sum" },
    { id: "2", title: "Two Sum" },
  ]);
  assert.equal(map.get("Two Sum").length, 2);
});
