import test from "node:test";
import assert from "node:assert/strict";
import { paginateMaps } from "../src/components/bounceMapPagination.js";

test("paginates map lists and clamps out-of-range pages", () => {
  const maps = Array.from({ length: 16 }, (_, index) => index + 1);
  assert.deepEqual(paginateMaps(maps, 1, 7), {
    maps: [1, 2, 3, 4, 5, 6, 7], page: 1, pages: 3, total: 16,
  });
  assert.deepEqual(paginateMaps(maps, 3, 7), {
    maps: [15, 16], page: 3, pages: 3, total: 16,
  });
  assert.deepEqual(paginateMaps(maps, 99, 7), {
    maps: [15, 16], page: 3, pages: 3, total: 16,
  });
  assert.deepEqual(paginateMaps([], 2, 7), {
    maps: [], page: 1, pages: 1, total: 0,
  });
});
