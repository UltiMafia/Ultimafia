const assert = require("node:assert/strict");
const cards = {
  ConvertSelfToChosenRole: "Becoming",
  ConvertToChosenRole: "Converting",
  SwapRoles: "Swapping",
  SwapRolesOnce: "Swapping",
  SwapTwoOtherRoles: "Swapping",
  SwapTwoOtherRolesNoAlignment: "Swapping",
};

describe("Mafia conversion card meetings", function () {
  for (const [name, phase] of Object.entries(cards)) {
    for (const setup of [{}, { separateConversionPhases: false }, { separateConversionPhases: true }]) {
      const expected = setup.separateConversionPhases ? `Night (${phase})` : "Night";
      it(`${name}: uses ${expected} with ${setup.separateConversionPhases}`, function () {
        const Card = require(`../../../Games/types/Mafia/roles/cards/${name}`);
        const card = new Card({ game: { setup }, data: {} });
        for (const meeting of Object.values(card.meetings)) {
          assert.deepEqual(meeting.states, [expected]);
        }
      });
    }
  }
});
