import assert from "node:assert/strict";
import test from "node:test";

import {
  gameUrlTarget,
  isArchivedGameInfo,
  shouldProbeGameRoute,
} from "../src/utils/gameUrlSync.js";

test("keeps the URL on the hosted game", () => {
  assert.equal(
    gameUrlTarget({ routeGameId: "abc123", gameId: "abc123", isSpectator: false }),
    "/game/abc123"
  );
});

test("keeps ?spectate=true when the server seated you as a spectator", () => {
  assert.equal(
    gameUrlTarget({ routeGameId: "abc123", gameId: "abc123", isSpectator: true }),
    "/game/abc123?spectate=true"
  );
});

test("stands down when the URL names a different game", () => {
  // The bug: reviewing game A, clicking review on game B from a profile. The
  // retained session for A re-asserted its own URL and won the race.
  assert.equal(
    gameUrlTarget({ routeGameId: "gameB", gameId: "gameA", isSpectator: false }),
    null
  );
});

test("stands down on a site page", () => {
  assert.equal(
    gameUrlTarget({ routeGameId: null, gameId: "gameA", isSpectator: false }),
    null
  );
});

test("does nothing without a hosted game", () => {
  assert.equal(
    gameUrlTarget({ routeGameId: "abc123", gameId: null, isSpectator: false }),
    null
  );
});

test("identifies archived review records by endTime without live status", () => {
  assert.equal(isArchivedGameInfo({ endTime: 1700000000000 }), true);
  assert.equal(isArchivedGameInfo({ endTime: 1700000000000, status: "Finished" }), false);
  assert.equal(isArchivedGameInfo({ status: "In Progress" }), false);
  assert.equal(isArchivedGameInfo(null), false);
});

test("probes /info only when navigating to a different game while a live game is hosted", () => {
  assert.equal(
    shouldProbeGameRoute({
      routeGameId: "reviewB",
      hostedGameId: "liveA",
      hostedIsReview: false,
      reviewGameId: null,
      isReviewState: false,
    }),
    true
  );
  assert.equal(
    shouldProbeGameRoute({
      routeGameId: "reviewB",
      hostedGameId: "liveA",
      hostedIsReview: false,
      reviewGameId: null,
      isReviewState: true,
    }),
    false
  );
  assert.equal(
    shouldProbeGameRoute({
      routeGameId: "reviewB",
      hostedGameId: "reviewA",
      hostedIsReview: true,
      reviewGameId: null,
      isReviewState: false,
    }),
    false
  );
  assert.equal(
    shouldProbeGameRoute({
      routeGameId: "liveA",
      hostedGameId: "liveA",
      hostedIsReview: false,
      reviewGameId: null,
      isReviewState: false,
    }),
    false
  );
  assert.equal(
    shouldProbeGameRoute({
      routeGameId: "reviewB",
      hostedGameId: "liveA",
      hostedIsReview: false,
      reviewGameId: "reviewB",
      isReviewState: false,
    }),
    false
  );
  assert.equal(
    shouldProbeGameRoute({
      routeGameId: "firstGame",
      hostedGameId: null,
      hostedIsReview: false,
      reviewGameId: null,
      isReviewState: false,
    }),
    false
  );
  assert.equal(
    shouldProbeGameRoute({
      routeGameId: null,
      hostedGameId: "liveA",
      hostedIsReview: false,
      reviewGameId: null,
      isReviewState: false,
    }),
    false
  );
});
