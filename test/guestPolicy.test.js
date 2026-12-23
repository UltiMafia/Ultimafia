const { expect } = require("chai");
const constants = require("../data/constants");
const { loadModule } = require("./helpers/vmModuleLoader");

let reputation;
const guestPolicy = loadModule("modules/guestPolicy.js", {
  "../data/constants": constants,
  "./siteSettings": { guestSignupsEnabled: async () => true },
  "./ipReputation": {
    async classify(ip) {
      return reputation(ip);
    },
  },
});

describe("guestPolicy", function () {
  it("allows guests in every ranked and unranked game and tutorials, never competitive/testing", function () {
    expect(guestPolicy.guestsAllowedInGame({ settings: {}, lobby: "Main" })).to.equal(true);
    expect(
      guestPolicy.guestsAllowedInGame({ settings: { ranked: true }, lobby: "Main" })
    ).to.equal(true);
    expect(
      guestPolicy.guestsAllowedInGame({ settings: { competitive: true }, lobby: "Main" })
    ).to.equal(false);
    expect(
      guestPolicy.guestsAllowedInGame({ settings: { tutorial: { storyline: "x" } }, lobby: "Main" })
    ).to.equal(true);
    expect(
      guestPolicy.guestsAllowedInGame({
        settings: {},
        lobby: constants.testingLobby,
      })
    ).to.equal(false);
    expect(guestPolicy.guestsAllowedInGame(null)).to.equal(false);
  });

  it("treats the game limit as inclusive and only for guest accounts", function () {
    expect(guestPolicy.isGuestLimitReached({ guest: true, guestGamesPlayed: 19 })).to.equal(false);
    expect(guestPolicy.isGuestLimitReached({ guest: true, guestGamesPlayed: 20 })).to.equal(true);
    expect(guestPolicy.isGuestLimitReached({ guest: false, guestGamesPlayed: 20 })).to.equal(false);
    expect(guestPolicy.isGuestLimitReached({ guest: true })).to.equal(false);
    expect(guestPolicy.guestLimitMessage()).to.match(/20 games/);
    expect(guestPolicy.GUEST_GAME_LIMIT).to.equal(20);
  });

  it("identifies guest users", function () {
    expect(guestPolicy.isGuestUser({ guest: true })).to.equal(true);
    expect(guestPolicy.isGuestUser({ guest: false })).to.equal(false);
    expect(guestPolicy.isGuestUser(null)).to.equal(false);
  });

  it("blocks VPN/hosting networks for guests and fails closed when data is unavailable", async function () {
    reputation = () => ({ source: "local", isVpnOrHosting: true });
    expect(await guestPolicy.checkGuestNetwork("138.199.52.194")).to.deep.equal({
      blocked: true,
      unavailable: false,
    });
    expect(guestPolicy.guestNetworkBlockMessage({ blocked: true, unavailable: false })).to.match(
      /VPN or proxy/
    );

    reputation = () => ({ source: "local", isVpnOrHosting: false });
    expect(await guestPolicy.checkGuestNetwork("209.6.96.65")).to.deep.equal({
      blocked: false,
      unavailable: false,
    });

    reputation = () => ({ source: "unavailable", isVpnOrHosting: false });
    expect(await guestPolicy.checkGuestNetwork("209.6.96.65")).to.deep.equal({
      blocked: true,
      unavailable: true,
    });
    expect(guestPolicy.guestNetworkBlockMessage({ blocked: true, unavailable: true })).to.match(
      /temporarily unavailable/
    );

    reputation = () => null;
    expect(await guestPolicy.checkGuestNetwork(null)).to.deep.equal({
      blocked: true,
      unavailable: true,
    });
  });
});
