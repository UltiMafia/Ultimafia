const chai = require("chai");
chai.should();

const constants = require("../data/constants");
const {
  isLobbyCommentLocation,
  queryLocksLobbyComments,
} = require("../modules/lobbyCommentsLock");

describe("Play comment lock", function () {
  it("is an owner-only permission", function () {
    constants.allPerms.lockLobbyComments.should.equal(true);
    constants.protectedPerms.should.include("lockLobbyComments");
    constants.defaultGroups.Owner.perms.should.equal("*");
    for (const name of ["Admin", "Liaison", "Mod"]) {
      constants.defaultGroups[name].perms.should.not.include("lockLobbyComments");
    }
  });

  it("treats only Play-page lobby walls as lockable", function () {
    isLobbyCommentLocation("lobby").should.equal(true);
    isLobbyCommentLocation("lobby-Sandbox").should.equal(true);
    isLobbyCommentLocation("lobbyist").should.equal(false);
    isLobbyCommentLocation("setup/abc").should.equal(false);

    queryLocksLobbyComments(["lobby", "lobby-Games"], true).should.equal(true);
    queryLocksLobbyComments(["lobby", "setup/abc"], true).should.equal(false);
    queryLocksLobbyComments(["lobby"], false).should.equal(false);
    queryLocksLobbyComments([], true).should.equal(false);
  });
});
