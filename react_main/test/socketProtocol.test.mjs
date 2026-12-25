import assert from "node:assert/strict";
import test from "node:test";

import { pathSocketProtocol } from "../src/utils/socketProtocol.js";

test("an HTTPS page uses wss for path-routed sockets even when the env protocol is ws", () => {
  assert.equal(
    pathSocketProtocol({
      locationProtocol: "https:",
      usePageHost: true,
      configuredProtocol: "ws",
    }),
    "wss"
  );
});

test("an HTTP page uses ws for path-routed sockets", () => {
  assert.equal(
    pathSocketProtocol({
      locationProtocol: "http:",
      usePageHost: true,
      configuredProtocol: "wss",
    }),
    "ws"
  );
});

test("a configured socket host keeps its configured protocol", () => {
  assert.equal(
    pathSocketProtocol({
      locationProtocol: "https:",
      usePageHost: false,
      configuredProtocol: "ws",
    }),
    "ws"
  );
  assert.equal(
    pathSocketProtocol({
      locationProtocol: "http:",
      usePageHost: false,
      configuredProtocol: "wss",
    }),
    "wss"
  );
});
