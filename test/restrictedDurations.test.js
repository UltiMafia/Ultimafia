// Exercise the host route's real duration-validation blocks without booting
// Mongo/Redis or registering a game worker. Full request coverage lives in the
// integration test lane; these tests focus on the values handed to createGame.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const constants = require("../data/constants");
const source = fs.readFileSync(path.join(__dirname, "../routes/game.js"), "utf8");
function block(start, end) {
  const from = source.indexOf(start);
  assert.notEqual(from, -1, `Missing route marker: ${start}`);
  const to = source.indexOf(end, from);
  assert.notEqual(to, -1, `Missing route marker: ${end}`);
  return source.slice(from, to);
}
const durationSource = block("    var configuredStateLengths =", "    if (!req.body.setup)");
function durations(gameType, body) {
  const context = { constants, gameType, req: { body } };
  vm.runInNewContext(durationSource, context);
  return JSON.parse(JSON.stringify(context.stateLengths));
}
const settingsSource = block("const settingsChecks =", "module.exports = router;");
const hostSettingsSource = block("    var settings = await settingsChecks[gameType]", "    if (settings.anonymousGame)");
async function mafiaSettings(body) {
  const context = {
    constants, gameType: "Mafia", req: { body }, setup: {}, userId: "test-user",
    errors: { badRequest: (_res, message) => { throw new Error(message); } }, res: {},
  };
  // The production block uses await and early returns inside its route handler.
  await vm.runInNewContext(settingsSource + durationSource +
    `(async function () { ${hostSettingsSource} this.result = settings; }).call(this);`, context);
  return JSON.parse(JSON.stringify(context.result));
}
describe("Host duration policy", function () {
  for (const mode of ["ranked", "competitive"]) {
    it(`retains pregame range validation in ${mode}`, async function () {
      for (const pregameWaitLength of [0, 7]) {
        await assert.rejects(() => mafiaSettings({ [mode]: true, pregameWaitLength, extendLength: 3 }),
          /Pregame wait length must be between 1 and 6 hours/);
      }
    });
  }
  it("retains invalid-duration fallback and ignores unknown phase names", function () {
    assert.deepEqual(durations("Mafia", { stateLengths: { Day: -1, Night: "bad", Unknown: 1 } }),
      Object.fromEntries(Object.entries(constants.configurableStates.Mafia)
        .map(([name, value]) => [name, value.default])));
  });
});
