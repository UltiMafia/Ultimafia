const dbStats = require("../../db/stats");
const dateOnly = require("../../lib/dateOnly");

module.exports = class User {
  constructor(props) {
    this.id = props.id;
    this.socket = props.socket;
    this.name = props.name;
    this.avatar = props.avatar;
    this.deathSound = props.deathSound;
    this.deathSoundExt = props.deathSoundExt || "ogg";
    this.dev = props.dev;
    this.textColor = props.settings && props.settings.textColor;
    this.nameColor = props.settings && props.settings.nameColor;
    this.nameFont = props.settings && props.settings.nameFont;
    // Only owners of the "Liar's Dice Colors" shop item get a dice color.
    this.diceColor =
      props.itemsOwned && props.itemsOwned.diceColor && props.settings
        ? props.settings.diceColor
        : undefined;
    // Owners of the "Advanced Text Effects" shop item can use /wave etc.
    this.textEffects = !!(props.itemsOwned && props.itemsOwned.textEffects);
    this.animatedNameColor =
      props.settings && props.settings.animatedNameColor;
    this.nameGradientColorA =
      props.settings && props.settings.nameGradientColorA;
    this.nameGradientColorB =
      props.settings && props.settings.nameGradientColorB;
    this.nameGradientColorC =
      props.settings && props.settings.nameGradientColorC;
    // In-game shape only. Profile avatarShape is a separate setting.
    this.avatarShape =
      props.itemsOwned &&
      props.itemsOwned.avatarShape &&
      props.settings &&
      props.settings.gameAvatarShape === "square"
        ? "square"
        : "circle";
    this.customEmotes = props.settings && props.settings.customEmotes;
    this.customStickers = props.settings && props.settings.customStickers;
    this.birthday = dateOnly.normalizeBirthday(props.birthday);
    this.Protips = props.settings && props.settings.disableProTips;
    this.rankedCount = props.rankedCount;
    this.competitiveCount = props.competitiveCount;
    this.stats = props.stats || dbStats.allStats();
    dbStats.normalizeUserStats(this.stats);
    this.initialStats = JSON.parse(JSON.stringify(this.stats));
    this.achievements = props.achievements || [];
    if (props.dailyChallenges) {
      this.dailyChallenges =
        props.dailyChallenges.map((m) => m.split(":")) || [];
    } else {
      this.dailyChallenges = [];
    }
    this.playedGame = props.playedGame;
    this.referrer = props.referrer;
    this.guestId = props.guestId;
    // Guest accounts (persistent User docs created by /api/auth/guest) arrive
    // through the normal auth path; these carry the connection evidence from
    // the /connect token for the guest-vs-account seat rule.
    this.guest = !!props.guest;
    this.ip = props.ip || null;
    this.fingerprint = props.fingerprint || null;
    this.restrictDigest = props.restrictDigest || null;
    // Game-admission claims from the /connect token; the game worker checks
    // these before accepting a join.
    this.authGameId = props.authGameId || null;
    this.joinMode = props.joinMode || null;
    this.settings = props.settings;
    this.isTest = props.isTest;
    this.vanityUrl = props.vanityUrl;
  }

  send(eventName, data) {
    this.socket.send(eventName, data);
  }

  disconnect() {
    this.socket.terminate();
  }
};
