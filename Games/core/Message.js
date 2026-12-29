const shortid = require("shortid");
const Utils = require("./Utils");

module.exports = class Message {
  constructor(info) {
    this.id = info.id || shortid.generate();
    this.sender = info.sender;
    this.content = info.content;
    this.game = info.game;
    this.meeting = info.meeting;
    this.isServer = info.isServer;
    this.extraStyle = info.extraStyle;
    // Setup a player suggested for the lobby: { setupId, setupName }.
    this.setupSuggestion = info.setupSuggestion;
    this.recipients = info.recipients;
    this.tags = info.tags;
    this.prefix = info.prefix;
    this.abilityName = info.abilityName;
    this.abilityTarget = info.abilityTarget;
    this.forceLeak = info.forceLeak;
    // Chat text effect ("wave", ...). Set only by the server for owners of
    // Advanced Text Effects; content itself is always the plain text.
    this.textEffect = info.textEffect;
    // Id of the quote this message replies to (sent right before it).
    this.replyTo = info.replyTo;
    this.anonymous = info.anonymous;
    this.versions = {};
    this.timeSent = info.timeSent;
    this.quotable = info.quotable ?? true;
    this.modified = false;
  }

  send() {
    this.timeSent = Date.now();

    if (!this.meeting && !this.recipients) {
      this.globalAlert = true;
      this.recipients = this.game.players.array();
    }

    if (this.anonymous) {
      this.versions["*"] = new Message(this);
      this.anonymous = false;
    } else this.versions["*"] = this;

    if (this.sender) {
      var newVersion = this.sender.speak(this.versions["*"]);

      if (!newVersion) return;

      if (newVersion.modified) newVersion.modified = false;

      this.versions["*"] = newVersion;
    }

    this.setMeetingAudience();
    if (this.replyTo && this.meeting) {
      const quote = this.meeting.messages.find((entry) => entry.id === this.replyTo && entry.isQuote);
      if (quote?.sourceMessage && !this.meeting.canShareChatReference(
        quote.sourceMessage, this.recipients, this.visibleToSpectators
      )) {
        this.meeting.refuseChatReference(this.sender);
        return;
      }
    }
    if (this.meeting) this.meeting.messages.push(this);
    else this.game.history.addAlert(this);

    for (let player of this.versions["*"].recipients)
      player.hear(this.versions["*"], this);

    if (
      this.globalAlert ||
      this.visibleToSpectators
    )
      this.game.spectatorsHear(this.versions["*"]);

    this.game.omniscientSpectatorsHear?.(this);

    this.game.events.emit("message", this);
  }

  setMeetingAudience() {
    if (!this.meeting) return;
    const version = this.versions["*"];
    if (this.sender) {
      version.recipients = this.meeting.restrictChatRecipients(this.sender, version.recipients);
    }
    this.recipients = version.recipients;
    this.visibleToSpectators = this.meeting.isVisibleToSpectators(version);
  }

  getMessageInfo(player) {
    var playerId, version, senderId;

    if (player == "spectator") {
      playerId = "spectator";
      version = this.versions["*"];
      /*
      for(let type of Object.entries(this.versions)){
        if(type.meeting && type.meeting.members && type.recipients.length >= type.meeting.members.length){
          version = type;
          break;
        }
      }
      */

      if (
        version &&
        !version.meeting &&
        version.recipients &&
        !version.globalAlert
      ) {
        return;
      }
    } else if (player) {
      playerId = player.id;
      version = this.versions[playerId];

      if (!version) return;
    } else if (this.versions["*"].parseForReview)
      version = this.versions["*"].parseForReview(this);

    if (!version) version = this;

    // Anonymous senders get no text effect: it would hint at who they are.
    var textEffect = version.textEffect;
    if (version.isServer) senderId = "server";
    else if (
      version.anonymous &&
      player &&
      (player.alive || (!player.alive && version.sender.alive))
    )
      senderId = "anonymous";
    else if (version.sender) {
      senderId = version.sender.id;

      if (version.sender.user && version.sender.user.settings) {
        if (version.sender.anonId !== undefined) {
          version.textColor =
            version.sender.user.textColor !== undefined
              ? version.sender.user.textColor
              : "";
          version.nameColor =
            version.sender.user.nameColor !== undefined
              ? version.sender.user.nameColor
              : "";
          version.customEmotes = [];
          version.customStickers = [];
          textEffect = undefined;
        } else {
          version.textColor =
            version.sender.user.settings.textColor !== undefined
              ? version.sender.user.settings.textColor
              : "";
          version.nameColor =
            version.sender.user.settings.nameColor !== undefined
              ? version.sender.user.settings.nameColor
              : "";
          version.customEmotes =
            version.sender.user.settings.customEmotes !== undefined
              ? version.sender.user.settings.customEmotes
              : [];
          version.customStickers =
            version.sender.user.settings.customStickers !== undefined
              ? version.sender.user.settings.customStickers
              : [];
        }
      }
    } else return;

    if (senderId === "anonymous" || senderId === "server") textEffect = undefined;

    return this.parseMessageInfoObj(version, senderId, textEffect);
  }

  parseMessageInfoObj(version, senderId, textEffect) {
    return {
      id: version.id,
      senderId: senderId,
      content: version.content,
      meetingId: version.meeting && version.meeting.id,
      prefix: version.prefix,
      time: version.timeSent,
      quotable: version.quotable,
      textColor: version.textColor || "",
      nameColor: version.nameColor || "",
      customEmotes: senderId === "server" ? null : version.customEmotes || [],
      customStickers: senderId === "server" ? null : version.customStickers || [],
      alive: version.alive !== undefined ? version.alive : undefined,
      extraStyle: version.extraStyle,
      tags: version.tags,
      textEffect: textEffect || undefined,
      replyTo: version.replyTo || undefined,
      setupSuggestion: version.setupSuggestion || undefined,
    };
  }
};
