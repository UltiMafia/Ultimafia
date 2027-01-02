import assert from "node:assert/strict";
import test from "node:test";

import {
  PROFILE_MOD_COMMAND_PERMS,
  hasProfileModCommands,
} from "../src/lib/profileModCommands.js";

test("profile mod access requires a profile command permission", () => {
  assert.equal(hasProfileModCommands(undefined), false);
  assert.equal(hasProfileModCommands({}), false);
  assert.equal(hasProfileModCommands({ playGame: true, viewModActions: true }), false);
  for (const perm of PROFILE_MOD_COMMAND_PERMS) {
    assert.equal(hasProfileModCommands({ [perm]: true }), true, perm);
  }
});
