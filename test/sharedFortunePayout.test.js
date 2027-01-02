const chai = require("chai");
const expect = chai.expect;

const server = require("../shared/fortunePayout");
const client = require("../react_main/src/shared/fortunePayout");

describe("shared/fortunePayout", function () {
  it("clamps to the two-faction band", function () {
    const { TWO_FACTION_MIN, TWO_FACTION_MAX, clampTwoFactionPayout } = server;
    expect(clampTwoFactionPayout(0)).to.equal(TWO_FACTION_MIN);
    expect(clampTwoFactionPayout(30)).to.equal(TWO_FACTION_MIN);
    expect(clampTwoFactionPayout(60)).to.equal(60);
    expect(clampTwoFactionPayout(96)).to.equal(TWO_FACTION_MAX);
    expect(clampTwoFactionPayout(1000)).to.equal(TWO_FACTION_MAX);
  });

  it("matches the client mirror for constants and every input", function () {
    expect(client.TWO_FACTION_MIN).to.equal(server.TWO_FACTION_MIN);
    expect(client.TWO_FACTION_MAX).to.equal(server.TWO_FACTION_MAX);
    for (const value of [-1, 0, 49, 50, 60, 70, 71, 100, 1000]) {
      expect(client.clampTwoFactionPayout(value)).to.equal(
        server.clampTwoFactionPayout(value)
      );
    }
  });
});
