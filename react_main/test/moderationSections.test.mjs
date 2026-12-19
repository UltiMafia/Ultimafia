import assert from "node:assert/strict";
import test from "node:test";
import { moderationSections } from "../src/pages/Policy/Moderation/moderationSections.js";

const publicSections = ["log", "handbook", "volunteer"];
const sections = (perms, appeals) =>
  moderationSections(perms, appeals).map(({ value }) => value);

test("missing permissions show only public moderation sections", () => {
  assert.deepEqual(sections(undefined, null), publicSections);
  assert.deepEqual(sections({}, false), publicSections);
});

test("each staff permission adds only its own section", () => {
  for (const [permission, section] of Object.entries({
    viewModActions: "reports",
    manageCompetitive: "competitive",
    whitelist: "flagged-intake",
    approveGithubLinks: "github-links",
  })) {
    assert.deepEqual(sections({ [permission]: true }, false), [...publicSections, section]);
    assert.deepEqual(sections({ [permission]: false }, false), publicSections);
  }
});

test("ban appeals wait for the server access decision", () => {
  const perms = { unban: true };
  assert.deepEqual(sections(perms, null), publicSections);
  assert.deepEqual(sections(perms, false), publicSections);
  assert.deepEqual(sections(perms, true), [...publicSections, "ban-appeals"]);
});
