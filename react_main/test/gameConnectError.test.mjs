import test from "node:test";
import assert from "node:assert/strict";
import { classifyGameConnectError } from "../src/utils/gameConnectError.js";

function httpError(status, data) {
  return { response: { status, data } };
}

test("missing game opens review", () => {
  assert.deepEqual(classifyGameConnectError(httpError(404, "Game not found.")), {
    kind: "review",
  });
});

test("login and access denials stay on the game page", () => {
  assert.deepEqual(classifyGameConnectError(httpError(401, "Log in first.")), {
    kind: "sign-in",
    message: "Log in first.",
  });
  assert.deepEqual(
    classifyGameConnectError(httpError(403, "Competitive games require an account. Sign in to play.")),
    { kind: "sign-in", message: "Competitive games require an account. Sign in to play." }
  );
  assert.deepEqual(classifyGameConnectError(httpError(403, "Blocked by a player.")), {
    kind: "forbidden",
    message: "Blocked by a player.",
  });
  assert.deepEqual(classifyGameConnectError(httpError(400, "Leaving penalty.")), {
    kind: "forbidden",
    message: "Leaving penalty.",
  });
});

test("server, rate-limit and network failures offer retry", () => {
  for (const status of [404, 429, 500, 503]) {
    assert.deepEqual(classifyGameConnectError(httpError(status, "Try again later.")), {
      kind: "retry",
      message: "Try again later.",
    });
  }
  assert.deepEqual(classifyGameConnectError(new Error("offline")), {
    kind: "retry",
  });
});
