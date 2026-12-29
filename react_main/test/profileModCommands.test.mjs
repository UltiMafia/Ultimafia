import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import {
  PROFILE_MOD_COMMAND_PERMS,
  hasProfileModCommands,
} from "../src/lib/profileModCommands.js";

const read = (relative) =>
  readFileSync(new URL(relative, import.meta.url), "utf8");

function visibleUserIdCommandPerms() {
  const source = read("../src/pages/Policy/Moderation/commands.js").replace(
    /\r/g,
    ""
  );
  const commands = /^    (?:"([^"]+)"|([A-Za-z0-9_]+)): \{\n([\s\S]*?)^    \},/gm;
  const perms = new Set();
  for (const match of source.matchAll(commands)) {
    const body = match[3];
    if (!/name: "userId"/.test(body) || /hidden: true/.test(body)) continue;
    const single = body.match(/^\s*perm: "([^"]+)"/m);
    const multiple = body.match(/^\s*perms: \[([^\]]+)\]/m);
    if (single) perms.add(single[1]);
    if (multiple) {
      for (const perm of multiple[1].matchAll(/"([^"]+)"/g)) perms.add(perm[1]);
    }
  }
  return [...perms].sort();
}

test("profile mod access matches the visible userId commands", () => {
  assert.deepEqual([...PROFILE_MOD_COMMAND_PERMS].sort(), visibleUserIdCommandPerms());
});

test("profile mod access requires a profile command permission", () => {
  assert.equal(hasProfileModCommands(undefined), false);
  assert.equal(hasProfileModCommands({}), false);
  assert.equal(hasProfileModCommands({ playGame: true, viewModActions: true }), false);
  for (const perm of PROFILE_MOD_COMMAND_PERMS) {
    assert.equal(hasProfileModCommands({ [perm]: true }), true, perm);
  }
});
