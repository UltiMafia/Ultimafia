import assert from "node:assert/strict";
import test from "node:test";

import {
  GAME_MODE_LABELS,
  getGameMode,
  getGameOutcome,
} from "../src/pages/Play/LobbyBrowser/gameOutcome.js";

test("states the game mode instead of the heart icons", () => {
  assert.equal(getGameMode({ ranked: true }), "ranked");
  assert.equal(getGameMode({ competitive: true }), "competitive");
  assert.equal(getGameMode({}), "unranked");
  assert.equal(GAME_MODE_LABELS.ranked, "Ranked");
  assert.equal(GAME_MODE_LABELS.competitive, "Competitive");
  assert.equal(GAME_MODE_LABELS.unranked, "Unranked");
});

test("town win reads Town Victory, not the Village alignment name", () => {
  const outcome = getGameOutcome({
    type: "Mafia",
    winnersInfo: { groups: ["Village"] },
  });
  assert.deepEqual(outcome, { label: "Town Victory", tone: "town" });
});

test("mafia, cult and independent wins keep their own colours", () => {
  const groups = ["Mafia", "Red Mafia", "Cult", "Independent"];
  const tones = ["mafia", "mafia", "cult", "independent"];
  const labels = ["Mafia Victory", "Mafia Victory", "Cult Victory", "Independent Victory"];
  groups.forEach((group, index) => {
    const outcome = getGameOutcome({
      type: "Mafia",
      winnersInfo: { groups: [group] },
    });
    assert.equal(outcome.label, labels[index]);
    assert.equal(outcome.tone, tones[index]);
  });
});

test("a role-specific or joint win names the winners", () => {
  assert.deepEqual(
    getGameOutcome({ type: "Mafia", winnersInfo: { groups: ["Fool"] } }),
    { label: "Fool Victory", tone: "other" }
  );
  assert.deepEqual(
    getGameOutcome({ type: "Mafia", winnersInfo: { groups: ["Village", "Mafia"] } }),
    { label: "Town + Mafia Victory", tone: "other" }
  );
});

test("no one winning reads No One Wins", () => {
  assert.deepEqual(
    getGameOutcome({ type: "Mafia", winnersInfo: { groups: ["No one"] } }),
    { label: "No One Wins", tone: "none" }
  );
});

test("non-Mafia games name the winner instead of calling it an alignment", () => {
  assert.deepEqual(
    getGameOutcome({ type: "Bounce", winnersInfo: { groups: ["Santis"] } }),
    { label: "Santis Wins", tone: "other" }
  );
});

test("finished games without winner info have no outcome to show", () => {
  assert.equal(getGameOutcome({ type: "Mafia" }), null);
  assert.equal(getGameOutcome({ type: "Mafia", winnersInfo: { groups: [] } }), null);
});
