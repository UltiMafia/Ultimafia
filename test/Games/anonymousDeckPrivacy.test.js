const chai = require("chai");
const expect = chai.expect;
const { EventEmitter } = require("events");
const User = require("../../Games/core/User");
const Player = require("../../Games/core/Player");

function makePlayer() {
  const user = new User({
    id: "account1",
    socket: { send() {}, terminate() {} },
    name: "RealAccount",
    avatar: "/avatar.webp",
    deathSound: true,
    deathSoundExt: "ogg",
    vanityUrl: "real-account",
    birthday: "1990-01-01",
    settings: {
      textColor: "#abcdef",
      nameColor: "#123456",
      nameFont: "slab",
      animatedNameColor: "rainbow",
      nameGradientColorA: "#111111",
      nameGradientColorB: "#222222",
      nameGradientColorC: "#333333",
      customEmotes: { wave: "wave.webp" },
      customStickers: { hello: "hello.webp" },
      deathMessage: "${name} was here",
      diceColor: "#ff00ff",
      gameAvatarShape: "square",
    },
    itemsOwned: { diceColor: 1, avatarShape: 1, textEffects: 1 },
  });
  const game = {
    anonymousGame: true,
    players: [],
    events: new EventEmitter(),
    sendAlert() {},
  };
  const player = new Player(user, game, false);
  game.players.push(player);
  return { player, user };
}

describe("Anonymous deck profile privacy", function () {
  it("strips account cosmetics from anonymous player info and restores them after the game", function () {
    const { player, user } = makePlayer();
    const deckProfile = {
      id: "deck-profile-1",
      name: "Deck Name",
      avatar: false,
      color: "#445566",
      deathMessage: "Deck death message",
    };

    player.makeAnonymous(deckProfile);

    const info = player.getPlayerInfo({ id: "recipient" });
    expect(info.anonId).to.equal("deck-profile-1");
    expect(info.name).to.equal("Deck Name");
    expect(info.avatar).to.equal(false);
    expect(info.textColor).to.equal("#445566");
    expect(info.avatarShape).to.equal("circle");
    expect(info.isBirthday).to.equal(false);
    for (const field of [
      "userId",
      "nameColor",
      "nameFont",
      "animatedNameColor",
      "nameGradientColorA",
      "nameGradientColorB",
      "nameGradientColorC",
      "diceColor",
      "vanityUrl",
      "customEmotes",
      "customStickers",
    ]) {
      expect(info[field], field).to.equal(undefined);
    }
    for (const field of [
      "id",
      "nameColor",
      "nameFont",
      "animatedNameColor",
      "nameGradientColorA",
      "nameGradientColorB",
      "nameGradientColorC",
      "diceColor",
      "vanityUrl",
      "birthday",
      "deathSound",
      "deathSoundExt",
      "customEmotes",
      "customStickers",
    ]) {
      expect(user[field], field).to.equal(undefined);
    }
    expect(user.settings.deathMessage).to.equal("Deck death message");

    player.makeNotAnonymous();
    expect(player.name).to.equal("RealAccount");
    expect(user.id).to.equal("account1");
    expect(user.nameColor).to.equal("#123456");
    expect(user.nameFont).to.equal("slab");
    expect(user.animatedNameColor).to.equal("rainbow");
    expect(user.nameGradientColorA).to.equal("#111111");
    expect(user.nameGradientColorB).to.equal("#222222");
    expect(user.nameGradientColorC).to.equal("#333333");
    expect(user.diceColor).to.equal("#ff00ff");
    expect(user.vanityUrl).to.equal("real-account");
    expect(user.birthday).to.equal("1990-01-01");
    expect(user.deathSound).to.equal(true);
    expect(user.deathSoundExt).to.equal("ogg");
    expect(user.customEmotes).to.deep.equal({ wave: "wave.webp" });
    expect(user.customStickers).to.deep.equal({ hello: "hello.webp" });
    expect(user.settings.deathMessage).to.equal("${name} was here");
    expect(player.anonId).to.equal(undefined);
  });

  it("does not expose account cosmetics in player info for an anonymous seat", function () {
    const fake = {
      id: "seat1",
      anonId: "deck-profile-1",
      name: "Deck Name",
      items: [],
      game: { anonymousGame: true, players: [] },
      user: {
        id: "account1",
        avatar: false,
        textColor: "#445566",
        nameColor: "#123456",
        nameFont: "slab",
        animatedNameColor: "rainbow",
        nameGradientColorA: "#111111",
        nameGradientColorB: "#222222",
        nameGradientColorC: "#333333",
        diceColor: "#ff00ff",
        vanityUrl: "real-account",
        birthday: "1990-01-01",
        customEmotes: { wave: "wave.webp" },
        customStickers: { hello: "hello.webp" },
      },
    };

    const info = Player.prototype.getPlayerInfo.call(fake, { id: "recipient" });
    for (const field of [
      "userId",
      "nameColor",
      "nameFont",
      "animatedNameColor",
      "nameGradientColorA",
      "nameGradientColorB",
      "nameGradientColorC",
      "diceColor",
      "vanityUrl",
      "customEmotes",
      "customStickers",
    ]) {
      expect(info[field], field).to.equal(undefined);
    }
    expect(info.isBirthday).to.equal(false);
    expect(info.avatarShape).to.equal("circle");
  });
});
