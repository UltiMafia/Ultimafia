import assert from "node:assert/strict";
import { test } from "node:test";
import { retryChunkLoad } from "../src/lib/lazyWithRetry.js";

function chunkError(asset) {
  const err = new Error(`Loading chunk ${asset} failed.`);
  err.name = "ChunkLoadError";
  err.request = `/static/js/async/${asset}.js`;
  return err;
}

test("alternating chunk failures reload once per asset, then reach the fallback", () => {
  const stored = new Map();
  let reloads = 0;
  globalThis.window = {
    sessionStorage: {
      getItem: (key) => stored.get(key) ?? null,
      setItem: (key, value) => stored.set(key, String(value)),
    },
    location: { pathname: "/game/abc", reload: () => (reloads += 1) },
  };
  try {
    const outcomes = ["a", "b", "a", "b"].map((asset) => {
      try {
        retryChunkLoad(chunkError(asset));
        return "reload";
      } catch {
        return "error";
      }
    });
    assert.deepEqual(outcomes, ["reload", "reload", "error", "error"]);
    assert.equal(reloads, 2);
  } finally {
    delete globalThis.window;
  }
});
