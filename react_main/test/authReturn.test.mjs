import test from "node:test";
import assert from "node:assert/strict";
import {
  normalizeReturnPath,
  welcomeUrlFor,
  welcomeRedirectTarget,
  currentReturnPath,
} from "../src/utils/authReturn.js";

test("return paths accept local paths and reject external or malformed ones", () => {
  assert.equal(normalizeReturnPath("/game/abc?spectate=true"), "/game/abc?spectate=true");
  for (const bad of ["", "//evil.test/x", "https://evil.test/x", "/game\\x", "/game\n", "/\t/evil.test", "/game\u0000", null, 7]) {
    assert.equal(normalizeReturnPath(bad), null, String(bad));
  }
});

test("welcome URLs preserve the clicked game and signup marker", () => {
  assert.equal(welcomeUrlFor("/game/abc"), "/welcome?redirect=%2Fgame%2Fabc");
  assert.equal(welcomeUrlFor("/game/abc", { login: true }), "/welcome?login=1&redirect=%2Fgame%2Fabc");
  assert.equal(
    welcomeUrlFor("/game/abc?spectate=true", { signup: true }),
    "/welcome?signup=1&redirect=%2Fgame%2Fabc%3Fspectate%3Dtrue"
  );
  assert.equal(welcomeUrlFor("/welcome?redirect=/play"), "/welcome");
  assert.equal(welcomeUrlFor("https://evil.test/"), "/welcome");
});

test("welcome redirects read the clicked game and reject loops or external targets", () => {
  assert.equal(welcomeRedirectTarget("?redirect=%2Fgame%2Fabc"), "/game/abc");
  assert.equal(welcomeRedirectTarget("?redirect=%2Fwelcome"), "/play");
  assert.equal(welcomeRedirectTarget("?redirect=https%3A%2F%2Fevil.test"), "/play");
  assert.equal(currentReturnPath("/welcome", "?redirect=%2Fgame%2Fabc"), "/game/abc");
  assert.equal(currentReturnPath("/game/abc", "?spectate=true"), "/game/abc?spectate=true");
  assert.equal(currentReturnPath("/welcome", ""), "/play");
});
