const shortid = require("shortid");
const dateOnly = require("../../lib/dateOnly");
const nameGen = require("../../routes/utils").nameGen;
const History = require("./History");
const Message = require("./Message");
const textEffects = require("../../shared/textEffects");
const Quote = require("./Quote");
const Utils = require("./Utils");
const Spam = require("./Spam");
const deathMessages = require("./death");
const revivalMessages = require("./revival");
const constants = require("../../data/constants");
const logger = require("../../modules/logging")("games");
const gameContext = require("../../modules/gameContext");
const dbStats = require("../../db/stats");
const roleData = require("../../data/roles");
const gameAchievements = require("../../data/Achievements");
const DailyChallengeData = require("../../data/DailyChallenge");
const itemData = require("../../data/items");
const modifierData = require("../../data/modifiers");
const commandData = require("../../data/commands");
const axios = require("axios");
const { isGuestPlayer, isTestBotPlayer } = require("./botPlayers");

module.exports = class Player {
  // isBot: no real account (a guest or a dev test bot). isGuest: joined
  // while logged out. isTestBot: a dev's Test-button / "?bot" player.
  get isGuest() {
    return isGuestPlayer(this);
  }

  get isTestBot() {
    return isTestBotPlayer(this);
  }

  constructor(user, game, isBot) {
    this.id = shortid.generate();
    user.settings = user.settings ?? {};
    this.user = user;
    this.user.player = this;
    this.socket = user.socket;
    // The authenticated account belongs to the connection, not the displayed
    // identity (which can be anonymous or controlled by another player).
    this.connectionAccountId = user.id;
    this.connectionGuestId = user.guestId;
    // Connection evidence for the guest-priority seat rule.
    this.connectionIp = user.ip || null;
    this.connectionFingerprint = user.fingerprint || null;
    this.connectionRestrictDigest = user.restrictDigest || null;
    this.isGuestAccount = !!(user.guest || user.guestId);
    this.name = user.name || nameGen();
    this.game = game;
    this.isBot = isBot;
    this.events = game.events;
    this.role = null;
    this.faction = null;
    this.factionFake = null;
    this.alive = true;
    this.exorcised = false;
    this.data = {};
    this.items = [];
    this.startingItems = [];
    this.effects = [];
    this.passiveEffects = [];
    this.AchievementTracker = [];
    this.DailyTracker = [];
    this.EarnedAchievements = [];
    this.DailyPayout = 0;
    this.DailyCompleted = 0;
    this.CompletedDailyChallenges = [];
    this.tempImmunity = {};
    this.tempAppearance = {};
    this.tempAppearanceMods = {};
    this.history = new History(this.game, this);
    this.ready = false;
    this.won = false;
    this.deathMessages = deathMessages;
    this.revivalMessages = revivalMessages;
    this.docImmunity = [];
    this.ExtraRoles = [];
    this.passiveExtraRoles = [];
    this.joinTime = Date.now(); // Track when player joined for host reassignment
    this.youAreBeingVoteKicked = false;
    // Sent to the safehouse: still alive, but out of play.
    this.housed = false;
  }

  init() {
    this.socketListeners();

    // Configure temporary immunity reset
    this.game.events.on("afterActions", () => {
      const inConversion =
        typeof this.game.isConversionNightPhase == "function" &&
        this.game.isConversionNightPhase(this.game.getStateName());
      const convertPower = this.tempImmunity["convert"];
      this.tempImmunity = {};
      this.tempAppearance = {};
      if (inConversion && convertPower != null) {
        this.tempImmunity["convert"] = convertPower;
      }
      if (!inConversion) this.nightRoleblocked = false;
    });
  }

  makeAnonymous(deckProfile) {
    this.originalProfile = {
      id: this.id,
      userId: this.user.id,
      name: this.name,
      textColor: this.user.textColor,
      nameColor: this.user.nameColor,
      hasAvatar: this.user.avatar,
      customEmotes: this.user.customEmotes,
      customStickers: this.user.customStickers,
      nameFont: this.user.nameFont,
      animatedNameColor: this.user.animatedNameColor,
      nameGradientColorA: this.user.nameGradientColorA,
      nameGradientColorB: this.user.nameGradientColorB,
      nameGradientColorC: this.user.nameGradientColorC,
      diceColor: this.user.diceColor,
      vanityUrl: this.user.vanityUrl,
      birthday: this.user.birthday,
      deathSound: this.user.deathSound,
      deathSoundExt: this.user.deathSoundExt,
      deathMessage: this.user.settings && this.user.settings.deathMessage,
    };

    this.id = shortid.generate();
    this.anonId = deckProfile.id;
    this.name = deckProfile.name;
    this.user.avatar = deckProfile.avatar;
    this.user.textColor = deckProfile.color;
    this.user.settings.deathMessage = deckProfile.deathMessage;
    delete this.user.id;
    delete this.user.nameColor;
    delete this.user.customEmotes;
    delete this.user.customStickers;
    delete this.user.nameFont;
    delete this.user.animatedNameColor;
    delete this.user.nameGradientColorA;
    delete this.user.nameGradientColorB;
    delete this.user.nameGradientColorC;
    delete this.user.diceColor;
    delete this.user.vanityUrl;
    delete this.user.birthday;
    delete this.user.deathSound;
    delete this.user.deathSoundExt;
  }

  makeNotAnonymous() {
    let p = this.originalProfile;

    this.game.sendAlert(
      `${p.name}'s anonymous name was ${this.name}.`,
      undefined,
      undefined,
      ["info"]
    );

    this.user.id = p.userId;
    this.name = p.name;
    this.user.avatar = p.hasAvatar;
    this.user.textColor = p.textColor;
    this.user.nameColor = p.nameColor;
    this.user.customEmotes = p.customEmotes;
    this.user.customStickers = p.customStickers;
    this.user.nameFont = p.nameFont;
    this.user.animatedNameColor = p.animatedNameColor;
    this.user.nameGradientColorA = p.nameGradientColorA;
    this.user.nameGradientColorB = p.nameGradientColorB;
    this.user.nameGradientColorC = p.nameGradientColorC;
    this.user.diceColor = p.diceColor;
    this.user.vanityUrl = p.vanityUrl;
    this.user.birthday = p.birthday;
    this.user.deathSound = p.deathSound;
    this.user.deathSoundExt = p.deathSoundExt;
    if (this.user.settings) {
      if (p.deathMessage === undefined) delete this.user.settings.deathMessage;
      else this.user.settings.deathMessage = p.deathMessage;
    }
    delete this.anonId;
  }

  async handleError(e) {
    var stack = e.stack.split("\n").slice(0, 6).join("\n");
    const playerSummary = this.game.getPlayerSummary();
    const discordAlert = JSON.parse(process.env.DISCORD_ERROR_HOOK);
    await axios({
      method: "post",
      url: discordAlert.hook,
      data: {
        content: `Error stack: \`\`\` ${stack}\`\`\`\nSetup: ${this.game.setup.name} (${this.game.setup.id})\nGame Link: ${process.env.BASE_URL}/game/${this.game.id}/review\nState: ${this.game.getStateName()}\nPlayers:\n\`\`\`\n${playerSummary}\n\`\`\``,
        username: "Errorbot",
        attachments: [],
        thread_name: `Game Error! ${e}`,
      },
    });
  }

  socketListeners() {
    const socket = this.socket;
    const gameId = this.game.id;
    const originalOn = socket.on.bind(socket);
    socket.on = (event, handler) =>
      originalOn(event, (...args) => {
        if (this.game.tutorialSettings &&
            (this.game._tutorialClosing || this.socket !== socket)) return;
        return gameContext.run({ gameId }, () => handler(...args));
      });
    if (this.game.tutorialSettings) this.game.tutorialSocketAttached(this, socket);
    var speechPast = [];
    var votePast = [];
    var lastQuoteMessageId = null;
    var lastQuoteTime = 0;
    // Last time we blocked for identical/similar paste spam (for similar-check window)
    var lastSpeakContentBlockAt = 0;

    const isRankedCompetitive = () =>
      this.game.started && (this.game.ranked || this.game.competitive);

    const sendSpeakCooldown = (meetingId, cooldownMs) => {
      if (!cooldownMs) return;

      const sentAt = Date.now();
      this.send("speakCooldown", {
        meetingId,
        sentAt,
        cooldownMs,
      });
    };

    socket.on("readyCheck verify", () => {
        try {
            this.game.playerReady(this);
        } catch (e) {
            logger.error(e);
        }
    });

    socket.on("getTimerInfo", () => {
      try {
        this.game.resendTimers(this);
      } catch (e) {
        logger.error(e);
      }
    });

    // App equivalent of /spectate: give up the seat and watch, during
    // pregame. On a refusal the client gets "spectateFailed" with the reason.
    socket.on("spectate", () => {
      Promise.resolve(this.game.spectateFromSeat(this)).catch((e) =>
        logger.error(e)
      );
    });

    // Spam and typing-speed checks for a chat line. Sends the cooldown and
    // returns true when the line must not be sent.
    const speakBlocked = (message) => {
      if (
        Spam.rateLimit(
          speechPast,
          constants.msgSpamSumLimit,
          constants.msgSpamRateLimit
        )
      ) {
        const sentAt = Date.now();
        this.send("speakCooldown", {
          meetingId: message.meetingId,
          sentAt,
          cooldownMs: Spam.getCooldownMs(
            speechPast,
            constants.msgSpamSumLimit,
            constants.msgSpamRateLimit
          ),
        });
        return true;
      }

      // Same content twice in a row is OK; third consecutive identical paste is blocked.
      if (
        this.game.started &&
        Spam.isRepeatedContentSpam(
          speechPast,
          message.content,
          constants.msgDuplicateMaxConsecutive
        )
      ) {
        lastSpeakContentBlockAt = Date.now();
        sendSpeakCooldown(
          message.meetingId,
          constants.msgDuplicateCooldownMs
        );
        return true;
      }

      // Near-duplicates (same paste block with small edits) only when sending
      // quickly, or still in the window after a recent content-spam block.
      if (
        this.game.started &&
        Spam.shouldCheckSimilarContent(
          speechPast,
          lastSpeakContentBlockAt,
          Date.now(),
          constants.msgSimilarQuickWindowMs,
          constants.msgSimilarAfterBlockWindowMs
        ) &&
        Spam.isRepeatedSimilarContentSpam(
          speechPast,
          message.content,
          constants.msgDuplicateMaxConsecutive,
          constants.msgSimilarThreshold,
          constants.msgSimilarMinLength
        )
      ) {
        lastSpeakContentBlockAt = Date.now();
        sendSpeakCooldown(
          message.meetingId,
          constants.msgDuplicateCooldownMs
        );
        return true;
      }

      if (isRankedCompetitive()) {
        const typingCooldownMs = Spam.getTypingSpeedCooldownRemainingMs(
          speechPast,
          message.content,
          constants.rankedCompetitiveTypingWpm,
          constants.rankedCompetitiveAvgWordLength,
          Date.now(),
          {
            pasteGraceChars: constants.rankedCompetitiveTypingPasteGraceChars,
            maxIntervalMs: constants.rankedCompetitiveTypingMaxIntervalMs,
          }
        );

        if (typingCooldownMs > 0) {
          sendSpeakCooldown(message.meetingId, typingCooldownMs);
          return true;
        }
      }

      return false;
    };

    socket.on("speak", (message) => {
      try {
        if (typeof message != "object") return;

        message.content = String(message.content);
        message.meetingId = String(message.meetingId) || "";
        message.abilityName = String(message.abilityName || "");
        message.abilityTarget = String(message.abilityTarget || "");

        if (!Utils.validProp(message.meetingId)) return;

        if (!Utils.validProp(message.abilityName)) return;

        if (!Utils.validProp(message.abilityTarget)) return;

        if (message.content.length == 0) return;

        if (!message.abilityName) delete message.abilityName;

        if (!message.abilityTarget) delete message.abilityTarget;

        message.content = message.content.slice(
          0,
          constants.maxGameMessageLength
        );

        if (speakBlocked(message)) return;

        if (this.applyTextEffect(message)) return;

        if (
          message.content[0] == "/" &&
          message.content.slice(0, 4) != "/me "
        ) {
          this.parseCommand(message);
          return;
        }

        speechPast.push({
          at: Date.now(),
          content: Spam.normalizeSpeakContent(message.content),
        });

        var meeting = this.game.getMeeting(message.meetingId);
        if (!meeting) return;

        meeting.speak({
          sender: this,
          content: message.content,
          abilityName: message.abilityName,
          abilityTarget: message.abilityTarget,
          forceLeak: message.forceLeak,
          textEffect: message.textEffect,
        });

        if (this.game.tutorial) {
          if (meeting.canSendChat(this)) this.game.noteTutorialActivity(this, socket);
          this.game.tutorial.onHumanSpeak(this, meeting, message.content);
        }
      } catch (e) {
        logger.error(e);
        // this.handleError(e);
      }
    });

    // Coerces a client quote payload in place; false when it is malformed.
    const normalizeQuote = (quote) => {
      if (typeof quote != "object" || quote === null) return false;

      quote.messageId = String(quote.messageId);
      quote.toMeetingId = String(quote.toMeetingId);
      quote.fromMeetingId = String(quote.fromMeetingId);
      quote.fromState = String(quote.fromState);

      return (
        Utils.validProp(quote.messageId) &&
        Utils.validProp(quote.toMeetingId) &&
        Utils.validProp(quote.fromMeetingId) &&
        Utils.validProp(quote.fromState)
      );
    };

    // Rate limit and the ranked repeat-quote cooldown. Sends the cooldown and
    // returns true when the quote must not be sent.
    const quoteBlocked = (quote) => {
      if (
        Spam.rateLimit(speechPast, constants.msgSpamSumLimit, constants.msgSpamRateLimit)
      ) {
        const sentAt = Date.now();
        this.send("speakCooldown", {
          meetingId: quote.toMeetingId,
          sentAt,
          cooldownMs: Spam.getCooldownMs(
            speechPast,
            constants.msgSpamSumLimit,
            constants.msgSpamRateLimit
          ),
        });
        return true;
      }

      if (isRankedCompetitive() && quote.messageId === lastQuoteMessageId) {
        const elapsed = Date.now() - lastQuoteTime;
        const quoteCooldownMs = Math.max(
          0,
          constants.rankedCompetitiveQuoteCooldownMs - elapsed
        );

        if (quoteCooldownMs > 0) {
          sendSpeakCooldown(quote.toMeetingId, quoteCooldownMs);
          return true;
        }
      }

      return false;
    };

    // Posts the quote; returns the posted Quote, or null if it was refused.
    const postQuote = (meeting, quote) => {
      speechPast.push(Date.now());
      lastQuoteMessageId = quote.messageId;
      lastQuoteTime = Date.now();

      if (!meeting) return null;
      return meeting.quote(this, quote) || null;
    };

    socket.on("quote", (quote) => {
      try {
        if (!normalizeQuote(quote)) return;

        if (quoteBlocked(quote)) return;

        postQuote(this.game.getMeeting(quote.toMeetingId), quote);
      } catch (e) {
        logger.error(e);
        // this.handleError(e);
      }
    });

    // Reply: a quote of the original message followed by the typed text as
    // its own message, marked as a reply to that quote. Every check for both
    // runs first, and the text is only sent if the quote was posted.
    socket.on("reply", (reply) => {
      try {
        if (typeof reply != "object" || reply === null) return;

        const quote = reply.quote;
        const message = reply.message;
        if (!normalizeQuote(quote)) return;
        if (typeof message != "object" || message === null) return;

        message.content = String(message.content);
        message.meetingId = String(message.meetingId);
        if (!Utils.validProp(message.meetingId)) return;
        if (message.meetingId !== quote.toMeetingId) return;
        if (message.content.length == 0) return;
        message.content = message.content.slice(
          0,
          constants.maxGameMessageLength
        );
        // Commands and text effects are not replies.
        if (
          message.content[0] == "/" &&
          message.content.slice(0, 4) != "/me "
        )
          return;

        // One reply is one action for the rate limit, checked as a single line.
        if (quoteBlocked(quote)) return;
        if (speakBlocked(message)) return;

        var meeting = this.game.getMeeting(quote.toMeetingId);
        if (!meeting) return;

        const posted = postQuote(meeting, quote);
        if (!posted) return;

        speechPast.push({
          at: Date.now(),
          content: Spam.normalizeSpeakContent(message.content),
        });

        meeting.speak({
          sender: this,
          content: message.content,
          replyTo: posted.id,
        });

        if (this.game.tutorial) {
          if (meeting.canSendChat(this)) this.game.noteTutorialActivity(this, socket);
          this.game.tutorial.onHumanSpeak(this, meeting, message.content);
        }
      } catch (e) {
        logger.error(e);
      }
    });

    socket.on("drawStroke", (payload) => {
      try {
        if (typeof this.game.handleStrokeEvent !== "function") return;
        if (typeof payload !== "object" || payload === null) return;
        this.game.handleStrokeEvent(this, "drawStroke", payload);
      } catch (e) {
        logger.error(e);
      }
    });

    socket.on("endStroke", (payload) => {
      try {
        if (typeof this.game.handleStrokeEvent !== "function") return;
        if (typeof payload !== "object" || payload === null) return;
        this.game.handleStrokeEvent(this, "endStroke", payload);
      } catch (e) {
        logger.error(e);
      }
    });

    socket.on("undoStroke", () => {
      try {
        if (typeof this.game.handleStrokeEvent !== "function") return;
        this.game.handleStrokeEvent(this, "undo", {});
      } catch (e) {
        logger.error(e);
      }
    });

    socket.on("clearCanvas", () => {
      try {
        if (typeof this.game.handleStrokeEvent !== "function") return;
        this.game.handleStrokeEvent(this, "clearCanvas", {});
      } catch (e) {
        logger.error(e);
      }
    });

    socket.on("vote", (vote) => {
      try {
        if (typeof vote != "object") return;

        vote.selection = String(vote.selection);
        vote.meetingId = String(vote.meetingId);

        if (!Utils.validProp(vote.selection)) return;

        if (!Utils.validProp(vote.meetingId)) return;

        var meeting = this.game.getMeeting(vote.meetingId);
        if (!meeting?.voting || !meeting.hasJoined(this)) return;

        // Ratscrew slaps are intentionally fast and spammy — exempt them
        // from the vote rate-limit (and don't pollute votePast with them,
        // so a flurry of slaps doesn't end up penalizing real votes).
        const skipRateLimit = meeting.name === "Slap";

        if (
          !skipRateLimit &&
          !this.user.isTest &&
          Spam.rateLimit(
            votePast,
            constants.voteSpamSumLimit,
            constants.voteSpamRateLimit
          )
        ) {
          this.sendAlert("You are voting too quickly!");
          return;
        }

        if (!skipRateLimit) votePast.push(Date.now());

        if (
          this.game.tutorial &&
          !this.game.tutorial.allowVote(this, meeting, vote.selection)
        ) {
          this.sendMeeting(meeting);
          return;
        }

        const gameStateBeforeVote = this.game.currentState;
        if (meeting.vote(this, vote.selection) && this.game.tutorialSettings)
          this.game.noteTutorialActivity(this, socket);

        // This if statement prevents meetings from being sent if the player's vote caused the state to change
        if (gameStateBeforeVote === this.game.currentState) {
          this.sendMeeting(meeting);
        }
      } catch (e) {
        logger.error(e);
        // this.handleError(e);
      }
    });

    socket.on("unvote", (info) => {
      try {
        if (typeof info != "object") return;

        const meetingId = String(info.meetingId);

        if (!Utils.validProp(meetingId)) return;

        var meeting = this.game.getMeeting(meetingId);
        if (!meeting?.voting || !meeting.hasJoined(this)) return;

        // A single-target unvote removes this player's stored vote. It must not
        // require the client to recover an anonymous voter ID or hidden target.
        const target = meeting.multi
          ? String(info.selection)
          : meeting.votes[this.id];

        // Tutorial votes are scripted steps; they can't be taken back.
        if (this.game.tutorial && !this.isBot) {
          this.sendMeeting(meeting);
          return;
        }

        meeting.unvote(this, target);
        this.sendMeeting(meeting);
      } catch (e) {
        logger.error(e);
        // this.handleError(e);
      }
    });

    socket.on("kudosVote", (info) => {
      try {
        if (typeof info != "object" || !info) return;

        const rowKey = String(info.row);
        const target = String(info.target);
        if (!Utils.validProp(rowKey) || !Utils.validProp(target)) return;

        this.game.castKudosVote(this, rowKey, target);
      } catch (e) {
        logger.error(e);
      }
    });

    // Closing the tab in postgame without coming back counts as leaving for
    // kudos (a reload reconnects with a new socket within the grace time).
    socket.on("disconnected", () => {
      try {
        if (this.socket !== socket) return; // replaced by a reconnect
        if (this.game.tutorialSettings)
          this.game.scheduleTutorialDisconnect(this, socket);
        this.game.scheduleKudosDisconnect(this, socket);
      } catch (e) {
        logger.error(e);
      }
    });

    socket.on("lastWill", (will) => {
      try {
        if (!this.game.isLastWills()) return;

        if (this.game.type == "Mafia" && this.game.getStateName() == "Day")
          return;

        will = String(will).slice(0, constants.maxWillLength);
        will = this.processWill(will);
        if (this.game.tutorialSettings && this.lastWill !== will)
          this.game.noteTutorialActivity(this, socket);
        this.lastWill = will;
      } catch (e) {
        logger.error(e);
        // this.handleError(e);
      }
    });

    this.listenForTyping(socket);

    socket.on("changeSetup", (setupId) => {
      try {
        setupId = String(setupId);

        if (!Utils.validProp(setupId)) return;

        if (this.game.started || this.user.id != this.game.hostId) {
          return;
        }

        if (this.game.canChangeSetup() != true) {
          this.game.sendAlert(`The setup cannot be changed.`);
          return;
        }

        this.game.changeSetup(setupId);
      } catch (e) {
        logger.error(e);
      }
    });

    socket.on("suggestSetup", (setupId) => {
      try {
        setupId = String(setupId);

        if (!Utils.validProp(setupId)) return;

        if (this.game.started || this.game.finished) {
          return;
        }

        this.game.suggestSetup(setupId, this);
      } catch (e) {
        logger.error(e);
      }
    });

    socket.on("slurDetected", () => {
      this.sendAlert(
        "Warning: Your message contains inappropriate language. Please revise your message without using offensive terms."
      );
    });

    socket.on("extendPregameWait", () => {
      try {
        if (this.user.id != this.game.hostId) return;
        if (!this.game.canExtendPregameWait()) return;

        this.game.extendPregameWait();
      } catch (e) {
        logger.error(e);
      }
    });

    // Tutorial box: Next (message steps) and Continue (next phase).
    socket.on("tutorialNext", () => {
      try {
        if (this.socket === socket && this.game.tutorial?.onNext(this))
          this.game.noteTutorialActivity(this, socket);
      } catch (e) {
        logger.error(e);
      }
    });

    socket.on("tutorialContinue", () => {
      try {
        if (this.socket === socket && this.game.tutorial?.onContinue(this))
          this.game.noteTutorialActivity(this, socket);
      } catch (e) {
        logger.error(e);
      }
    });

    // The tutorial box asks for its state when it mounts (rejoin/refresh).
    socket.on("tutorialSync", () => {
      try {
        if (this.game.tutorial) this.game.tutorial.resync(this);
      } catch (e) {
        logger.error(e);
      }
    });

    socket.on("leave", async () => {
      try {
        this.game.announcePlayerLeave(this);
        await this.game.playerLeave(this);
      } catch (e) {
        logger.error(e);
        // this.handleError(e);
      }
    });
  }

  processWill(will) {
    var newLineArr = will.split("\n");
    will =
      newLineArr.slice(0, constants.maxWillNewLines).join("\n") +
      newLineArr.slice(constants.maxWillNewLines).join(" ");
    return will;
  }

  // Checks that player has voted in all meetings except the vegkick meeting.
  // This function is used during the vegkick meeting, so vegkickmeeting should not be undefined.
  hasVotedInAllMeetings() {
    let allMeetings = this.getMeetings();
    let vegKickMeetingId = this.getVegKickMeeting()?.id;

    for (let meeting of allMeetings) {
      if (meeting.id === vegKickMeetingId) {
        continue;
      }

      if (meeting.finished) {
        continue;
      }

      // player has not voted
      if (
        meeting.voting &&
        meeting.members[this.id].canVote &&
        meeting.members[this.id].canUpdateVote &&
        meeting.votes[this.id] === undefined
      ) {
        return false;
      }
    }

    return true;
  }

  hasVotedInAllCoreMeetings() {
    let allMeetings = this.getMeetings();
    let vegKickMeetingId = this.getVegKickMeeting()?.id;

    for (let meeting of allMeetings) {
      if (meeting.id === vegKickMeetingId) {
        continue;
      }

      if (meeting.Important != true) {
        // For mafia, night meetings are considered core
        if (this.game.type == "Mafia") {
          if (this.game.getStateName() == "Day") {
            continue;
          }
          else if (meeting.noVeg) {
            // noVeg meetings are never core
            continue;
          }
        }
        else {
          continue;
        }
      }

      if (meeting.finished) {
        continue;
      }

      // player has not voted
      if (
        meeting.voting &&
        meeting.members[this.id].canVote &&
        meeting.members[this.id].canUpdateVote &&
        meeting.votes[this.id] === undefined
      ) {
        return false;
      }
    }

    return true;
  }

  getVegKickMeeting() {
    return this.game.vegKickMeeting;
  }

  // Handles "/wave hello" style text effects. The command is stripped here, on
  // the server, and only owners of "Advanced Text Effects" get an effect
  // attached; the content that is sent, filtered and logged stays plain text.
  // Returns true when the message must not be sent (no text, or not owned).
  applyTextEffect(message) {
    delete message.textEffect;
    const parsed = textEffects.parseTextEffect(message.content);
    if (!parsed) return false;

    if (!this.user || !this.user.textEffects) {
      this.sendAlert(
        `:system: /${parsed.effect} requires the Advanced Text Effects shop item.`
      );
      return true;
    }

    if (!parsed.text) {
      this.sendAlert(
        `:system: Type a message after /${parsed.effect}, e.g. /${parsed.effect} hello.`
      );
      return true;
    }

    message.content = parsed.text;
    message.textEffect = parsed.effect;
    return false;
  }

  parseCommand(message) {
    var split = message.content.replace("/", "").split(" ");
    var cmd = {
      raw: message,
      name: split[0],
      args: split.slice(1, split.length),
      text: split.slice(1, split.length).join(" "),
    };

    switch (cmd.name) {
      case "role":
        const roleNameToQuery = cmd.args
          .map((x) => Utils.pascalCase(x))
          .join(" ");
        const role = roleData[this.game.type][roleNameToQuery];
        if (!role) {
          this.sendAlert(
            `:system: Could not find the role ${roleNameToQuery}.`
          );
          return;
        }

        this.sendAlert(
          `:system: Role Info for ${roleNameToQuery} (${
            role.alignment
          }) | ${role.description.join(" ")}`
        );
        return;
      case "item":
        const itemNameToQuery = cmd.args
          .map((x) => Utils.pascalCase(x))
          .join(" ");
        const item = itemData[this.game.type][itemNameToQuery];
        if (!item) {
          this.sendAlert(
            `:system: Could not find the item ${itemNameToQuery}.`
          );
          return;
        }
        this.sendAlert(
          `:system: Item Info for ${itemNameToQuery}| ${item.description}`
        );
        return;
      case "modifier":
        const modifierNameToQuery = cmd.args
          .map((x) => Utils.pascalCase(x))
          .join(" ");
        const modifier = modifierData[this.game.type][modifierNameToQuery];
        if (!modifier) {
          this.sendAlert(
            `:system: Could not find the modifier ${modifierNameToQuery}.`
          );
          return;
        }
        this.sendAlert(
          `:system: Modifier Info for ${modifierNameToQuery}| ${modifier.description}`
        );
        return;
      case "help":
        for (let x = 0; x < Object.entries(commandData).length; x++) {
          this.sendAlert(
            `:system: ${Object.entries(commandData)[x][0]}| ${
              Object.entries(commandData)[x][1].description
            }`
          );
        }
        return;
      case "achievement":
        const achievementNameToQuery = cmd.args
          .map((x) => Utils.pascalCase(x))
          .join(" ");
        const achievement =
          gameAchievements[this.game.type][achievementNameToQuery];
        if (!achievement) {
          this.sendAlert(
            `:system: Could not find the Achievement ${achievementNameToQuery}.`
          );
          return;
        }
        let hasComplete;
        if (this.user.achievements.includes(achievement.ID)) {
          hasComplete = "You have completed this achievement.";
        } else {
          hasComplete = "You have not completed this achievement.";
        }
        this.sendAlert(
          `:system: Achievement Info for ${achievementNameToQuery}- ${achievement.description}| ${hasComplete}`
        );
        return;
      case "daily":
        let dailyInfo = [];
        let tempDailyChallenge = this.user.dailyChallenges.map((d) => d[0]);
        for (let Challenge of Object.entries(DailyChallengeData).filter(
          (DailyChallenge) => tempDailyChallenge.includes(DailyChallenge[1].ID)
        )) {
          let extraData;
          for (let day of this.user.dailyChallenges) {
            if (day[0] == Challenge[1].ID) {
              /*
          this.sendAlert(
            `:system: day 0 ${day[0]} day 1 ${day[1]} day 2 ${day[2]}`
          );
          */
              extraData = day[2];
              dailyInfo.push(
                `${Challenge[0].replace(
                  `ExtraData`,
                  extraData
                )}: ${Challenge[1].description.replace(`ExtraData`, extraData)}`
              );
            }
          }
        } //End For Loop
        /*
       this.sendAlert(
            `:system: ${this.user.dailyChallenges.join(", ")}`
          );
          */

        if (dailyInfo.length <= 0) {
          this.sendAlert(`:system: No daily challenges.`);
          return;
        }
        for (let info of dailyInfo) {
          this.sendAlert(`:system: ${info}`);
        }
        return;
      case "join":
        if (!this.spectator) {
          this.sendAlert(":system: You are already playing in this game.");
          return;
        }
        Promise.resolve(this.game.takeSeat(this, { viaCommand: true })).catch(
          (e) => logger.error(e)
        );
        return;
      case "spectate":
        if (this.spectator) {
          this.sendAlert(":system: You are already spectating this game.");
          return;
        }
        Promise.resolve(
          this.game.spectateFromSeat(this, { viaCommand: true })
        ).catch((e) => logger.error(e));
        return;
      case "ban":
      case "kick":
        // Allow /kick to be used to kick players during veg votekick.
        if (cmd.name == "kick" && this.alive && !this.spectator && !this.exorcised) {
          var vegKickMeeting = this.getVegKickMeeting();
          if (vegKickMeeting !== undefined) {
            vegKickMeeting.vote(this, "Kick");
            return;
          }
        }

        if (
          this.game.started ||
          this.user.id != this.game.hostId ||
          cmd.args.length == 0
        )
          return;

        if (this.game.competitive) {
          this.sendAlert("You cannot kick players from competitive games.");
          return;
        }

        const kickPermanently = cmd.name == "ban";
        const andBanned = kickPermanently ? "and banned " : "";

        for (let player of this.game.players) {
          if (player.name.toLowerCase() === cmd.args[0].toLowerCase()) {
            this.game.kickPlayer(player, kickPermanently);
            this.game.sendAlert(
              `${player.name} was kicked ${andBanned}from the game.`,
              undefined,
              undefined,
              ["info"]
            );
            return;
          }
        }

        for (let spectator of this.game.spectators) {
          if (spectator.name.toLowerCase() === cmd.args[0].toLowerCase()) {
            this.game.kickSpectator(spectator, kickPermanently);
            this.game.sendAlert(
              `${spectator.name} was kicked ${andBanned}from the game.`,
              undefined,
              undefined,
              ["info"]
            );
            return;
          }
        }
        return;
      case "diceroll":
          if (this.game.ranked || this.game.competitive) {
          this.sendAlert(
            "You cannot use /diceroll in ranked or competitive games."
          );
          return;
        }
        /* Code for cooldown, but it's not needed since only user can see the result :(

        if (this.dicerollCooldown == true) {
          this.sendAlert(`This command has a 5 seconds cooldown, wait plz`);
          return;
        }
        this.dicerollCooldown = true;
        setTimeout(() => {
          this.dicerollCooldown = false;
        }, 5000);
        
        */

        let amountOfRolls = 1;
        let diceType = 6;

        if (cmd.args.length >= 1) {
          amountOfRolls = Number(cmd.args[0]);
          if (!Number.isInteger(amountOfRolls) || amountOfRolls < 1) {
            this.sendAlert(
              `:system: /diceroll amount must be a positive integer (e.g. 1–10).`
            );
            return;
          }
        }
        if (cmd.args.length >= 2) {
          diceType = Number(cmd.args[1]);
          if (!Number.isInteger(diceType) || diceType < 1) {
            this.sendAlert(
              `:system: /diceroll dice type must be a positive integer (e.g. 6 for d6).`
            );
            return;
          }
        }

        if (amountOfRolls > 10) {
          amountOfRolls = 10;
        }
        if (diceType > 100) {
          diceType = 100;
        }

        let rollsOutput =
          `${this.name} rolled d` +
          diceType +
          ` dice ` +
          amountOfRolls +
          ` times and got `;

        for (let i = 0; i < amountOfRolls; i++) {
          let roll = Math.floor(Math.random() * diceType) + 1;

          if (i === amountOfRolls - 1) {
            rollsOutput += roll + ".";
          } else {
            rollsOutput += roll + ", ";
          }
        }

        const meeting = this.game.getMeeting(cmd.raw.meetingId);
        let recipients;

        if (!this.alive && !this.game.finished) {
          // Dead players' /diceroll results should only be visible in the graveyard
          recipients = this.game.players.filter(
            (p) => !p.alive && !p.exorcised
          );
        } else {
          recipients = meeting?.canSendChat(this)
            ? meeting.restrictChatRecipients(this, meeting.getPlayers())
            : [this];
        }

        this.game.sendAlert(rollsOutput, recipients);

        return;

      case "Nightorder":
        if (!this.game.started) {
          this.sendAlert(`This command can only be used during the game`);
          return;
        }
        if (this.nightorderCooldown == true) {
          this.sendAlert(`This command has a 5 seconds cooldown, wait plz`);
          return;
        }
        if (this.game.type != "Mafia") {
          this.sendAlert(`This command is only supported in Mafia games`);
          return;
        }
        this.nightorderCooldown = true;
        setTimeout(() => {
          this.nightorderCooldown = false;
        }, 5000);

        this.sendAlert(`The Night Order is: ${this.game.NightOrder}`);

        return;
    }

    // Anything the game type does not handle either gets a reply instead of
    // being dropped silently.
    if (!this.gameCommands().includes(cmd.name)) {
      this.sendAlert(
        cmd.name
          ? `:system: Unknown command /${cmd.name}. Type /help for the list of commands.`
          : ":system: Unknown command. Type /help for the list of commands."
      );
      return;
    }

    return cmd;
  }

  // Commands a game type's Player handles after the shared ones above
  // (super.parseCommand returns the parsed command for these only).
  gameCommands() {
    return [];
  }

  send(eventName, data) {
    this.socket.send(eventName, data);
  }

  listenForTyping(socket) {
    socket.on("disconnected", () => {
      if (this.socket === socket) this.stopTyping();
    });
    socket.on("typing", (info) => {
      try {
        if (!info || typeof info !== "object" || this.socket !== socket) return;

        const meetingId = String(info.meetingId);
        if (!Utils.validProp(meetingId)) return;

        const meeting = this.game.getMeeting(meetingId);
        if (meeting?.members[this.id]?.player !== this) return;

        meeting.typing(this.id, Boolean(info.isTyping));
      } catch (e) {
        logger.error(e);
      }
    });
  }

  stopTyping() {
    this.typingActivity?.stop();
  }

  setUser(user) {
    if (this.user) {
      this.user.socket = user.socket;
      this.user.guest = !!user.guest;
      this.user.guestId = user.guestId;
      this.user.ip = user.ip || null;
      this.user.fingerprint = user.fingerprint || null;
      this.user.restrictDigest = user.restrictDigest || null;
      this.user.dev = user.dev;
    } else {
      this.user = user;
    }
    this.connectionAccountId = user.id;
    this.connectionGuestId = user.guestId;
    this.connectionIp = user.ip || null;
    this.connectionFingerprint = user.fingerprint || null;
    this.connectionRestrictDigest = user.restrictDigest || null;
    this.isGuestAccount = !!(user.guest || user.guestId);
    if (this.socket !== user.socket) {
      this.stopTyping();
      if (this.socket) {
        this.socket.send("left");
        this.socket.terminate();
      }
      this.socket = user.socket;
      this.socketListeners();
    }
    return this;
  }

  /**
   * URL for this player's custom death sound, or null if none / anonymous.
   * Disguiser note: user objects are not swapped on guise, so the dying
   * player slot's user is the identity that "looks dead" to the lobby
   * (disguiser on first guise; most recent victim thereafter). That matches
   * the intended death-sound behavior without extra tracking.
   */
  getDeathSoundUrl() {
    if (this.game?.anonymousGame) return null;
    if (!this.user?.deathSound) return null;
    const userId = this.user.id;
    if (!userId) return null;
    const ext = this.user.deathSoundExt || "ogg";
    if (!constants.deathSoundAllowedExts.includes(ext)) return null;
    return `/uploads/${userId}_deathSound.${ext}`;
  }

  getPlayerInfo(recipient) {
    if (recipient && recipient.id == null) recipient = null;
    const anonymous = this.anonId !== undefined;

    var info = {
      id: this.id,
      anonId: this.anonId,
      name: this.name,
      // Guests are marked for the green leaf badge; never reveal it in an
      // anonymous game or on a bot.
      guest: anonymous || this.isBot ? undefined : this.user.guest ? true : undefined,
      userId: anonymous ? undefined : this.user.id,
      avatar: this.user.avatar,
      textColor: this.user.textColor,
      nameColor: anonymous ? undefined : this.user.nameColor,
      nameFont: anonymous ? undefined : this.user.nameFont,
      // Cosmetic Liar's Dice face color; visible to everyone in the game.
      diceColor: anonymous ? undefined : this.user.diceColor,
      animatedNameColor: anonymous ? undefined : this.user.animatedNameColor,
      nameGradientColorA: anonymous ? undefined : this.user.nameGradientColorA,
      nameGradientColorB: anonymous ? undefined : this.user.nameGradientColorB,
      nameGradientColorC: anonymous ? undefined : this.user.nameGradientColorC,
      customEmotes: anonymous ? undefined : this.user.customEmotes,
      customStickers: anonymous ? undefined : this.user.customStickers,
      // Never send the birthday date to other players; only whether it is today.
      isBirthday: anonymous ? false : dateOnly.isBirthdayOn(this.user.birthday),
      vanityUrl: anonymous ? undefined : this.user.vanityUrl,
      // Anonymous players show their deck avatar, never their own shape.
      avatarShape:
        this.game?.anonymousGame || anonymous
          ? "circle"
          : this.user.avatarShape || "circle",
      playerListPosition: this.game?.players?.indexOf(this),
    };

    if (recipient && recipient.id === this.id) {
      const visibleItems = this.items.filter(
        (item) => !item.cannotBeSnooped && !item.noShow
      );

      info.inventory = visibleItems.map((item) => ({
        id: item.id,
        name: item.name,
        hasAction: Object.values(item.meetings || {}).some(
          (meeting) => meeting && meeting.action
        ),
      }));
    }

    return info;
  }

  setRole(roleName, roleData, noReveal, noAlert, noEmit, faction, items) {
    const modifiers = roleName.split(":")[1];
    roleName = roleName.split(":")[0];

    for (let extraRole of this.passiveExtraRoles) {
      var index = this.ExtraRoles.indexOf(extraRole);
      if (index != -1) {
        this.ExtraRoles.splice(index, 1);
      }
      extraRole.remove();
    }
    this.passiveExtraRoles = [];
    for (let effect of this.passiveEffects) {
      effect.remove();
    }
    this.passiveEffects = [];
    for (let effect of this.effects) {
      if (effect.name == "Blind" && effect.lifespan == Infinity) {
        effect.remove();
      } else if (
        effect.name == "Braggadocious" &&
        effect.lifespan == Infinity
      ) {
        effect.remove();
      } else if (
        effect.name == "Condemn Immune" &&
        effect.lifespan == Infinity
      ) {
        effect.remove();
      } else if (
        effect.name == "Convert Immune" &&
        effect.lifespan == Infinity
      ) {
        effect.remove();
      } else if (effect.name == "Immortal" && effect.lifespan == Infinity) {
        effect.remove();
      } else if (
        effect.name == "Leak Whispers" &&
        effect.lifespan == Infinity
      ) {
        effect.remove();
      } else if (effect.name == "Save Immune" && effect.lifespan == Infinity) {
        effect.remove();
      } else if (effect.name == "Scrambled" && effect.lifespan == Infinity) {
        effect.remove();
      } else if (effect.name == "Tree" && effect.lifespan == Infinity) {
        effect.remove();
      }
    }
    if (items == "RemoveStartingItems") {
      for (let item of this.startingItems) {
        item.drop();
      }
      this.startingItems = [];
    }
    if (!faction) {
      this.faction = this.game.getRoleAlignment(roleName);

      //this.faction = this.game.getRoleAlignment(roleName);
    } else if (faction != "No Change") {
      this.faction = faction;
    }

    if (this.faction == "Independent") {
      this.faction = this.game.getRoleAlignment(roleName);
    }

    const role = this.game.getRoleClass(roleName);

    let oldAppearanceSelf = this.role?.appearance.self;
    this.removeRole();
    this.role = new role(this, roleData);
    if (items == "NoStartingItems") {
      this.role.startItems = [];
    }
    this.role.init(modifiers);

    if (this.game.started == true && this.game.isHiddenConverts() == true) {
      noReveal = true;
    }

    if (
      this.game.started &&
      !(
        noReveal ||
        (oldAppearanceSelf && oldAppearanceSelf === this.role.appearance.self)
      )
    ) {
      this.role.revealToSelf(noAlert);
    }
    if (this.game.started && !noEmit) {
      this.game.events.emit("roleAssigned", this);
    }
    this.game.events.emit("AbilityToggle", this);
    if (this.game.achievementsAllowed()) {
      for (let achievement of Object.entries(
        gameAchievements[this.game.type]
      ).filter(
        (achievementData) =>
          !this.user.achievements.includes(achievementData[1].ID)
      )) {
        let atemp = this.AchievementTracker.filter(
          (a) => a.name == achievement[0]
        );
        if (
          (achievement[1].roles == null ||
            achievement[1].roles.includes(this.role.name)) &&
          atemp.length <= 0
        ) {
          let internal = achievement[1].internal;

          let aClass = Utils.importGameClass(
            this.game.type,
            "achievements",
            `${internal}`
          );
          let temp = new aClass(achievement[0], this);
          this.AchievementTracker.push(temp);
          temp.start();
        }
      } //End For Loop
    }
    // No daily challenge progress in a game with a test bot in it.
    const dailyAllowed =
      typeof this.game.dailyChallengesAllowed != "function" ||
      this.game.dailyChallengesAllowed();
    if (
      dailyAllowed &&
      this.game.hasIntegrity &&
      this.DailyTracker.length <= 0
    ) {
      let tempDailyChallenge = this.user.dailyChallenges.map((d) => d[0]);
      for (let Challenge of Object.entries(DailyChallengeData).filter(
        (DailyChallenge) => tempDailyChallenge.includes(DailyChallenge[1].ID)
      )) {
        let atemp = this.DailyTracker.filter((a) => a.name == Challenge[0]);
        if (atemp.length <= 0) {
          let internal = Challenge[1].internal;

          let aClass = Utils.importGameClass("Daily", `${internal}`);
          let temp = new aClass(Challenge[0], this);
          this.DailyTracker.push(temp);
          temp.start();
        }
      } //End For Loop
    }
  }

  addExtraRole(roleName, roleData, noReveal, noAlert, noEmit, items) {
    const modifiers = roleName.split(":")[1];
    roleName = roleName.split(":")[0];

    if (roleData) {
      roleData = JSON.parse(JSON.stringify(roleData));
    }

    for (let effect of this.passiveEffects) {
      effect.remove();
    }
    this.passiveEffects = [];

    const role = this.game.getRoleClass(roleName);

    let oldAppearanceSelf = this.role?.appearance.self;

    //this.removeRole();
    let newRole = new role(this, roleData);
    if (items == "NoStartingItems") {
      newRole.startItems = [];
    }
    newRole.isExtraRole = true;
    newRole.init(modifiers, items);
    if (items == "NoStartingItems") {
      //this.startingItems = [];
    }

    if (this.game.started && !noEmit) {
      this.game.events.emit("roleAssigned", this, newRole);
    }
    this.game.events.emit("AbilityToggle", this, newRole);
    this.ExtraRoles.push(newRole);
    return newRole;
  }

  removeRole() {
    if (this.role) this.role.remove();
  }

  sendSelf() {
    this.send("self", this.id);
  }

  sendSelfWill() {
    if (this.lastWill) this.send("lastWill", this.lastWill);
  }

  sendStateInfo() {
    this.send("state", this.game.stateInfoForViewer(this.game.getStateInfo(), this));
  }

  addStateToHistory(name, state) {
    this.history.addState(name, state);
  }

  addStateEventsToHistory(events, state) {
    this.history.addStateEvents(events, state);
  }

  addStateExtraInfoToHistory(extraInfo, state) {
    this.history.addStateExtraInfo(extraInfo, state);
  }

  speak(message) {
    const originalMessage = message;
    message = new Message(message);

    if (this.role) this.role.speak(message);

    if (this.ExtraRoles) {
      for (let extraRole of this.ExtraRoles) {
        extraRole.speak(message);
      }
    }

    if (message.cancel) return;

    for (let effect of this.effects) {
      effect.speak(message);
      if (message.cancel) return;
    }

    if (!message.modified) message = originalMessage;

    // message.textColor = message.sender.user.settings.textColor !== undefined ? message.sender.user.settings.textColor : "";
    if (message.aliveOverride != true) {
      message.alive = this.alive;
    }

    return message;
  }

  speakQuote(quote) {
    const originalQuote = quote;
    quote = new Quote(quote);

    if (this.role) this.role.speakQuote(quote);

    if (this.ExtraRoles) {
      for (let extraRole of this.ExtraRoles) {
        extraRole.speakQuote(quote);
      }
    }

    if (quote.cancel) return;

    for (let effect of this.effects) {
      effect.speakQuote(quote);
      if (quote.cancel) return;
    }

    if (!quote.modified) quote = originalQuote;

    quote.alive = this.alive;

    return quote;
  }

  hear(message, master) {
    const originalMessage = message;
    message = new Message(message);
    if (this.role) this.role.hear(message);

    if (this.ExtraRoles) {
      for (let extraRole of this.ExtraRoles) {
        extraRole.hear(message);
      }
    }

    if (message.cancel) return;

    for (let item of this.items) {
      item.hear(message);
      if (message.cancel) return;
    }

    for (let effect of this.effects) {
      effect.hear(message);
      if (message.cancel) return;
      if (message.fiddled) {
        message.content =
          message.sender.name + " says something, but you cannot hear them!";
        message.textEffect = undefined;
        message.modified = true;
        break;
      }
    }

    if (!message.modified) message = originalMessage;

    if (!message.meeting) this.history.addAlert(message);

    master.versions[this.id] = message;
    message = master.getMessageInfo(this);

    if (message) this.send("message", message);
  }

  hearQuote(quote, master) {
    const originalQuote = quote;
    quote = new Quote(quote);

    if (this.role) this.role.hearQuote(quote);

    if (this.ExtraRoles) {
      for (let extraRole of this.ExtraRoles) {
        extraRole.hearQuote(quote);
      }
    }

    if (quote.cancel) return;

    for (let effect of this.effects) {
      effect.hear(quote);
      if (quote.cancel) return;
    }

    if (!quote.modified) quote = originalQuote;

    master.versions[this.id] = quote;
    quote = master.getMessageInfo(this);

    if (quote) this.send("quote", quote);
  }

  seeVote(vote, noLog) {
    const originalVote = vote;
    vote = { ...vote };

    if (this.role) this.role.seeVote(vote);

    if (this.ExtraRoles) {
      for (let extraRole of this.ExtraRoles) {
        extraRole.seeVote(vote);
      }
    }

    if (vote.cancel) return;

    for (let effect of this.effects) {
      effect.seeVote(vote);
      if (vote.cancel) return;
    }

    if (!vote.modified) vote = originalVote;

    var voterId = vote.voter.id;

    if (vote.meeting.anonymous || vote.meeting.anonymousVotes)
      voterId = vote.meeting.members[voterId].anonId;

    // If target is hidden (e.g., by VoteBlind effect), send null
    var targetToSend = vote.hideTarget ? null : vote.target;

    this.send("vote", {
      voterId: voterId,
      target: targetToSend,
      meetingId: vote.meeting.id,
      noLog,
    });

    return vote;
  }

  seeUnvote(info) {
    const originalInfo = info;
    info = { ...info };

    if (this.role) this.role.seeUnvote(info);

    if (this.ExtraRoles) {
      for (let extraRole of this.ExtraRoles) {
        extraRole.seeUnvote(info);
      }
    }

    if (info.cancel) return;

    for (let effect of this.effects) {
      effect.seeUnvote(info);
      if (info.cancel) return;
    }

    if (!info.modified) info = originalInfo;

    var voterId = info.voter.id;

    if (info.meeting.anonymous || info.meeting.anonymousVotes)
      voterId = info.meeting.members[voterId].anonId;

    // If target is hidden (e.g., by VoteBlind effect), send null
    var targetToSend = info.hideTarget ? null : info.target;

    this.send("unvote", {
      voterId: voterId,
      meetingId: info.meeting.id,
      target: targetToSend,
    });

    return info;
  }

  seeTyping(info) {
    if (info.meetingId != null) {
      if (this.role) this.role.seeTyping(info);

      if (this.ExtraRoles) {
        for (let extraRole of this.ExtraRoles) {
          extraRole.seeTyping(info);
        }
      }

      if (info.cancel) return false;

      for (let effect of this.effects) {
        effect.seeTyping(info);

        if (info.cancel) return false;
      }
    }

    this.send("typing", {
      playerId: info.playerId,
      meetingId: info.meetingId,
    });
    return true;
  }

  canSpeakToLivingIn(meeting) {
    return meeting.talkingDead || meeting.members[this.id]?.originalOptions?.speakDead ||
      this.hasEffect("CanSpeakToLiving");
  }

  sendAlert(message, extraStyle) {
    this.game.sendAlert(message, [this], extraStyle);
  }

  queueAlert(message, priority) {
    this.game.queueAlert(message, priority, [this]);
  }

  meet() {
    if (this.role) this.joinMeetings(this.role.meetings);
    if (this.ExtraRoles) {
      for (let extraRole of this.ExtraRoles) {
        this.joinMeetings(extraRole.meetings, extraRole);
      }
    }

    for (let item of this.items) this.joinMeetings(item.meetings);
  }

  joinMeetings(meetings, extraRole) {
    
    if (extraRole == null) {
      extraRole = this.role;
    }
    var currentStateName = this.game.getStateName();
    var [inExclusive, maxPriority] = this.getMeetingsExclusivity();

    for (let meetingName in meetings) {
      let options = meetings[meetingName];
      let disabled = false;

      // Housed players may only sit in the village chat, and only to read it.
      if (
        this.housed &&
        meetingName != "Village" &&
        meetingName != "Village Dusk"
      ) {
        continue;
      }

      for (let item of this.items)
        disabled = disabled || item.shouldDisableMeeting(meetingName, options);

      for (let effect of this.effects)
        disabled =
          disabled || effect.shouldDisableMeeting(meetingName, options);

      //TODO: Check logic to see if whileDead/whileAlive/shouldMeet
      //      can be condensed.
      if (
        disabled ||
        (options.states.indexOf(currentStateName) == -1 &&
          options.states.indexOf("*") == -1) ||
        options.disabled ||
        (options.shouldMeet != null &&
          !options.shouldMeet.bind(extraRole)(meetingName, options)) ||
        //
        (options.shouldMeetMod != null &&
          !options.shouldMeetMod.bind(extraRole)(meetingName, options)) ||
        (options.ModDisable != null &&
          !options.ModDisable.bind(extraRole)(meetingName, options)) ||
        (options.shouldMeetOneShot != null &&
          !options.shouldMeetOneShot.bind(extraRole)(meetingName, options)) ||
        (options.shouldMeetDeadMod != null &&
          !options.shouldMeetDeadMod.bind(extraRole)(meetingName, options)) ||
        //
        (this.alive && options.whileAlive == false) ||
        (!this.alive &&
          (options.whileDead == false || options.whileDead == null) &&
          (options.whileDeadMod == null || options.whileDeadMod == false)) ||
        (options.unique && options.whileDead && options.whileAlive) ||
        (this.alive && options.whileAliveMod == false) ||
        //(!this.alive && (options.whileDeadMod != null && options.whileDeadMod == false)) ||
        (options.unique && options.whileDeadMod && options.whileAliveMod) ||
        //
        (inExclusive && maxPriority > options.priority)
      ) {
        continue;
      }

      let joined = false;

      if (
        options.flags &&
        options.flags.indexOf("group") != -1 &&
        !options.unique
      ) {
        for (let meeting of this.game.meetings) {
          if (meeting.name != meetingName) continue;

          if (meeting.group && !options.noGroup) {
            if (!meeting.hasJoined(this)) {
              meeting.join(this, options);
              options.times--;

              if (options.times <= 0) delete meetings[meetingName];

              inExclusive |= meeting.exclusive;

              if (meeting.exclusive && meeting.priority > maxPriority)
                maxPriority = meeting.priority;
            } else if (
              meeting.hasJoined(this) &&
              meeting.speech &&
              extraRole.isExtraRole &&
              options.speechAbilities != null
            ) {
              let member = meeting.getMember(this);
              for (let ability of options.speechAbilities) {
                member.speechAbilities.push(ability);
              }
            }

            joined = true;
            break;
          } else if (!meeting.group && meeting.hasJoined(this)) {
            inExclusive |= meeting.exclusive;

            if (meeting.exclusive && meeting.priority > maxPriority)
              maxPriority = meeting.priority;

            joined = true;
            break;
          }
        }
      }

      if (!joined) {
        let meeting = this.game.createMeeting(options.type, meetingName);
        meeting.join(this, options);
        options.times--;

        if (options.times <= 0) delete meetings[meetingName];

        inExclusive |= meeting.exclusive;

        if (meeting.exclusive && meeting.priority > maxPriority)
          maxPriority = meeting.priority;
      }

      let attendedExclusiveMaxPriority = false;

      if (inExclusive) {
        for (let meeting of this.getMeetings()) {
          if (meeting.priority < maxPriority) {
            meeting.leave(this, true);
            continue;
          }

          if (meeting.priority == maxPriority) {
            if (attendedExclusiveMaxPriority) {
              meeting.leave(this, true);
              continue;
            }

            attendedExclusiveMaxPriority = true;
          }
        }
      }
    }
    this.game.events.emit("playerHasJoinedMeetings", this);
  }

  getMeetingsExclusivity() {
    for (let meeting of this.getMeetings())
      if (meeting.exclusive) return [true, meeting.priority];

    return [false, 0];
  }

  act(target, meeting, actors) {
    if (this.role) this.role.act(target, meeting, actors);

    if (this.ExtraRoles) {
      let tempNames = [this.role];
      for (let extraRole of this.ExtraRoles) {
        if (!tempNames.includes(extraRole)) {
          extraRole.act(target, meeting, actors);
          tempNames.push(extraRole);
        }
      }
    }
  }

  getImmunity(type) {
    var immunity;

    if (this.tempImmunity[type] != null) return this.tempImmunity[type];

    if (this.role) immunity = this.role.getImmunity(type);

    if (immunity == null) {
      immunity = 0;
    }

    if (this.ExtraRoles) {
      for (let extraRole of this.ExtraRoles) {
        let extraImmunity = extraRole.getImmunity(type);
        if (immunity < extraImmunity) {
          immunity = extraImmunity;
        }
      }
    }
    if (immunity == null) {
      immunity = 0;
    }
    for (let effect of this.effects) {
      let effectImmunity = effect.getImmunity(type);

      if (effectImmunity > immunity) immunity = effectImmunity;
    }

    return immunity;
  }

  getCancelImmunity(type) {
    let maxImmunity = 0;

    maxImmunity = Math.max(maxImmunity, this.role.cancelImmunity[type] || 0);

    if (this.ExtraRoles) {
      for (let extraRole of this.ExtraRoles) {
        Math.max(maxImmunity, extraRole.cancelImmunity[type] || 0);
      }
    }

    for (let effect of this.effects)
      maxImmunity = Math.max(maxImmunity, effect.cancelImmunity[type] || 0);

    return maxImmunity;
  }

  setTempImmunity(type, power, overwrite) {
    if (this.getImmunity(type) < power || overwrite)
      this.tempImmunity[type] = power;
  }

  getAppearance(type, noModifier) {
    let startnomod = noModifier;
    noModifier = noModifier || this.role.hideModifier[type];

    if (this.tempAppearance[type] != null) {
      if (this.tempAppearanceMods[type] == null) {
        noModifier = true;
      }

      return `${this.tempAppearance[type]}${
        noModifier && this.tempAppearanceMods[type] != ""
          ? ""
          : ":" + this.tempAppearanceMods[type]
      }`;
    }
    if (this.ExtraRoles) {
      for (let extraRole of this.ExtraRoles) {
        if (extraRole.appearance[type] != extraRole.name) {
          noModifier = startnomod || extraRole.hideModifier[type];
          return `${extraRole.appearance[type]}${
            noModifier ? "" : ":" + extraRole.appearanceMods[type]
          }`;
        }
      }
    }

    return `${this.role.appearance[type]}${
      noModifier ? "" : ":" + this.role.appearanceMods[type]
    }`;
  }

  setTempAppearance(type, appearance) {
    if (appearance == "real") appearance = this.role.name;
    this.tempAppearanceMods[type] = appearance.split(":")[1];
    if (
      !this.tempAppearanceMods[type] ||
      appearance.split(":")[1] == "" ||
      appearance.split(":")[1] == null
    ) {
      this.tempAppearanceMods[type] = null;
    }

    this.tempAppearance[type] = appearance.split(":")[0];
  }

  sendMeeting(meeting) {
    if (this.game.isSpectatorOnlyMeeting(meeting)) return;
    this.send("meeting", meeting.getMeetingInfo(this));
  }

  joinedMeeting(meeting) {
    this.history.addMeeting(meeting);
  }

  leftMeeting(meeting) {
    this.history.removeMeeting(meeting);
    this.send("leftMeeting", meeting.id);
  }

  sendMeetingMembers(meeting) {
    this.send("members", {
      meetingId: meeting.id,
      members: meeting.getMembers(),
    });
  }

  getMeetingByName(name, state) {
    return this.history.getMeetings(state).filter((m) => m.name == name)[0];
  }

  getMeetings(state) {
    return this.history.getMeetings(state);
  }

  sendMeetings(meetings) {
    meetings = meetings || this.getMeetings();

    for (let meeting of meetings) this.sendMeeting(meeting);
  }

  getHistory(targetState) {
    return this.history.getHistoryInfo(targetState);
  }

  sendHistory() {
    this.send("history", this.getHistory());
  }

  queueNonmeetActions() {
    if (this.role) {
      this.role.queueActions();
      this.role.queueNightActions();
    }

    if (this.ExtraRoles) {
      for (let extraRole of this.ExtraRoles) {
        extraRole.queueActions();
        extraRole.queueNightActions();
      }
    }

    for (let item of this.items) item.queueActions();

    for (let effect of this.effects) effect.queueActions();
  }

  holdItem(itemName, ...args) {
    const itemClass = Utils.importGameClass(this.game.type, "items", itemName);
    const item = new itemClass(...args);
    item.hold(this);
    return item;
  }

  instantItemMeeting(item) {
    if (typeof item.incrementMeetingName === "function") {
      const sameNameCount = this.items.filter((i) => i.name === item.name)
        .length;

      for (let x = 0; x < sameNameCount; x++) {
        item.incrementMeetingName();
      }
    }

    this.game.instantMeeting(item.meetings, [this]);
  }

  giveEffect(effectName, ...args) {
    const effectClass = Utils.importGameClass(
      this.game.type,
      "effects",
      effectName
    );
    const effect = new effectClass(...args);
    effect.apply(this);
    return effect;
  }

  dropItem(itemName, all) {
    for (let item of this.items) {
      if (item.name == itemName) {
        item.drop();

        if (!all) break;
      }
    }
  }

  dropItemProp(itemName, prop, value, all) {
    for (let item of this.items) {
      if (item.name == itemName && String(item[prop]) == value) {
        item.drop();

        if (!all) break;
      }
    }
  }

  removeEffect(effectName, all) {
    for (let effect of this.effects) {
      if (effect.name == effectName) {
        effect.remove();

        if (!all) break;
      }
    }
  }

  removeAllEffects() {
    for (let effect of this.effects) effect.remove();
  }

  hasItem(itemName) {
    for (let item of this.items) if (item.name == itemName) return true;

    return false;
  }

  getItems(itemName) {
    return this.items.filter((i) => i.name == itemName);
  }

  getItemProp(itemName, prop, value) {
    for (let item of this.items)
      if (item.name == itemName && String(item[prop]) == value) return item;

    return;
  }

  hasEffect(effectName) {
    for (let effect of this.effects) if (effect.name == effectName) return true;

    return false;
  }

  hasItemProp(itemName, prop, value) {
    for (let item of this.items)
      if (item.name == itemName && String(item[prop]) == value) return true;

    return false;
  }

  hasEffectProp(effectName, prop, value) {
    for (let effect of this.effects)
      if (effect.name == effectName && String(effect[prop]) == value)
        return true;

    return false;
  }

    postConvertDeathReveal(killType, killer, instant){
    if (killType != "silent") this.queueDeathMessage(killType, instant);

    let roleReveal = true;

    if (this.game.isNoReveal()) {
      roleReveal = false;
    }

    if (this.game.isAlignmentOnlyReveal()) {
      roleReveal = false;
      this.role.revealAlignmentToAll(false, this.getRevealType(killType), true);
    }

    if (roleReveal) {
      this.role.revealToAll(false, this.getRevealType(killType), true);
    }

    this.queueLastWill();
  }

  kill(killType, killer, instant) {
    if (!this.alive) return;

    if (killType === "veg") {
      this.game.hadVegKill = true;
    }

    if (
      !this.game.shouldCountDeathForStalemate ||
      this.game.shouldCountDeathForStalemate(killType)
    ) {
      this.game.resetLastDeath = true;
    }

    this.game.queueDeath(this);


    if(!this.game.isPostConvertDeathReveals() || instant || (this.game.getStateName() != "Night" && this.game.getStateName() != "Dawn")){
    if (killType != "silent") this.queueDeathMessage(killType, instant);

    let roleReveal = true;

    if (this.game.isNoReveal()) {
      roleReveal = false;
    }

    if (this.game.isAlignmentOnlyReveal()) {
      roleReveal = false;
      this.role.revealAlignmentToAll(false, this.getRevealType(killType), true);
    }

    if (roleReveal) {
      this.role.revealToAll(false, this.getRevealType(killType), true);
    }

    this.queueLastWill();

  }
  else{
  if(!this.game.PostConvertDeathsToReveal){
    this.game.PostConvertDeathsToReveal = [];
  }
    this.game.PostConvertDeathsToReveal.push([this, killType, killer, instant]);
  }
    this.game.events.emit("death", this, killer, killType, instant);
    this.game.events.emit("AbilityToggle", this);

    if (this.game.isCleansingDeaths() && this.game.type == "Mafia") {
      this.game.CleansePlayer(this);
    }

    if (!instant) return;

    for (let meeting of this.getMeetings()) {
      let vegKickMeetingId = this.getVegKickMeeting()?.id;
      if (meeting.id === vegKickMeetingId) {
        continue;
      }
      meeting.leave(this, true);
    }

    this.meet();

    for (let meeting of this.game.meetings) meeting.generateTargets();

    if (this.game.vegKickMeeting !== undefined) {
      this.game.vegKickMeeting.resetKicks();
    }

    this.game.sendMeetings();
    this.game.checkAllMeetingsReady();
  }

  revive(revivalType, reviver, instant) {
    if (this.alive) return;
    if (this.exorcised) return;

    this.game.queueRevival(this);
    this.queueRevivalMessage(revivalType, instant);
    this.game.events.emit("revival", this, reviver, revivalType);
    this.game.events.emit("AbilityToggle", this);

    if (!instant) return;

    for (let meeting of this.getMeetings()) meeting.leave(this, true);

    this.meet();

    for (let meeting of this.game.meetings){ 
      meeting.generateTargets();
      meeting.showAllVotes(this);
    }

    this.game.sendMeetings();
    this.game.checkAllMeetingsReady();
  }

  getRevealType(deathType) {
    return "reveal";
  }

  queueDeathMessage(type) {
    let deathTypeCanUseCustomDeathMessage = type != "leave" && type != "veg";
    let customDeathMessage = this.user?.settings?.deathMessage;
    const deathMessage =
      customDeathMessage &&
      deathTypeCanUseCustomDeathMessage &&
      !this.game.anonymousGame
        ? customDeathMessage.replace("${name}", this.name)
        : this.deathMessages(type || "basic", this.name);

    if (this.game.useObituaries) {
      this.game.addToObituary(this.id, "deathMessage", deathMessage);
    } else {
      this.game.queueAlert(deathMessage);
    }
  }

  queueRevivalMessage(type) {
    const revivalMessage = this.revivalMessages(type || "basic", this.name);
    this.game.queueAlert(revivalMessage);
  }

  queueLastWill() {
    if (!this.game.isLastWills()) return;

    var will;

    if (this.lastWill)
      will = `:will: As read from ${this.name}'s last will: ${this.lastWill}`;
    else will = `:will: ${this.name} did not leave a will.`;

    if (this.game.useObituaries) {
      this.game.addToObituary(this.id, "lastWill", will);
    } else {
      this.game.queueAlert(will);
    }
  }

  recordStat(stat, inc) {
    try {
      if (
        this.game.type !== "Mafia" &&
        !this.game.ranked &&
        !this.game.competitive
      )
        return;

      if (!this.user.stats[this.game.type])
        this.user.stats[this.game.type] = dbStats.statsSet(this.game.type);

      const stats = this.user.stats[this.game.type];

      const bucket =
        this.game.ranked || this.game.competitive ? "all" : "unranked";
      dbStats.ensureBucket(stats, this.game.type, bucket);

      this.updateStatsObj(stats[bucket], stat, inc);
      this.updateStatsMap(
        stats[bucket],
        "bySetup",
        this.game.setup.id,
        stat,
        inc
      );

      if (!this.role) return;

      var role = `${this.role.name}${
        this.role.modifier ? ":" + this.role.modifier : ""
      }`;
      this.updateStatsMap(stats[bucket], "byRole", role, stat, inc);
      this.updateStatsMap(
        stats[bucket],
        "byAlignment",
        this.role.alignment,
        stat,
        inc
      );
    } catch (e) {
      logger.warn(
        `recordStat(${stat}) failed for user ${this.user.id} in game ${this.game.id}: ${e.message}`
      );
    }
  }

  updateStatsMap(stats, mapName, key, stat, inc) {
    if (!stats[mapName]) stats[mapName] = {};

    if (!stats[mapName][key]) {
      stats[mapName][key] = dbStats.statsObj(this.game.type);
    } else {
      dbStats.ensureStatsObj(stats[mapName][key], this.game.type);
    }

    this.updateStatsObj(stats[mapName][key], stat, inc);
  }

  updateStatsObj(stats, stat, inc) {
    if (stat != "totalGames") {
      if (!stats[stat] || typeof stats[stat] !== "object") {
        stats[stat] = { count: 0, total: 0 };
      }
      stats[stat].total++;

      if (inc) stats[stat].count++;
    } else {
      if (stats.totalGames == null) stats.totalGames = 0;
      stats.totalGames++;
    }
  }

  swapIdentity(player, winners) {
    //Swap Factions
    let tempFaction = this.faction;
    this.faction = player.faction;
    player.faction = tempFaction;

    // Swap sockets
    const thisWatcher = this.game.spectators.find((watcher) => watcher.exorcisedPlayer === this);
    const otherWatcher = this.game.spectators.find((watcher) => watcher.exorcisedPlayer === player);
    this.stopTyping();
    player.stopTyping();
    thisWatcher?.stopTyping();
    otherWatcher?.stopTyping();
    this.socket.clearListeners();
    player.socket.clearListeners();

    var tempSocket = this.user.socket;

    this.user.socket = player.user.socket;
    this.socket = player.user.socket;
    player.user.socket = tempSocket;
    player.socket = tempSocket;

    [this.connectionAccountId, player.connectionAccountId] =
      [player.connectionAccountId, this.connectionAccountId];
    [this.connectionGuestId, player.connectionGuestId] =
      [player.connectionGuestId, this.connectionGuestId];
    [this.left, player.left] = [player.left, this.left];

    if (this.exorcised !== player.exorcised) {
      [this.exorcised, player.exorcised] = [player.exorcised, this.exorcised];
      this.game.exorciseQueue.enqueue({ player: this, exorcised: this.exorcised });
      this.game.exorciseQueue.enqueue({ player, exorcised: player.exorcised });
    }
    for (const [seat, watcher] of [[this, otherWatcher], [player, thisWatcher]]) {
      if (seat.left) continue;
      if (watcher) {
        watcher.exorcisedPlayer = seat;
        watcher.user = seat.user;
        watcher.socketListeners();
      } else if (!seat.exorcised) {
        seat.socketListeners();
      }
      const participant = watcher || seat;
      participant.sendSelf();
      participant.sendSelfWill();
    }

    // Swap stats
    var tempStats = this.user.stats;
    this.user.stats = player.stats;
    player.stats = tempStats;

    // Swap alive/dead
    var tempAlive = this.alive;

    if (player.alive && !this.alive) this.game.queueRevival(this);
    else if (!player.alive && this.alive) this.game.queueDeath(this);

    if (tempAlive && !player.alive) this.game.queueRevival(player);
    else if (!tempAlive && player.alive) this.game.queueDeath(player);

    // Swap roles
    var tempRole = this.role;

    this.role = player.role;
    this.role.player = this;
    this.role.revealToSelf(true);

    player.role = tempRole;
    player.role.player = player;
    player.role.revealToSelf(true);

    //Swap Extra Roles
    var tempExtraRoles = this.ExtraRoles;
    this.ExtraRoles = player.ExtraRoles;
    player.ExtraRoles = tempExtraRoles;

    for (let extraRole of this.ExtraRoles) {
      extraRole.player = this;
    }
    for (let extraRole of player.ExtraRoles) {
      extraRole.player = player;
    }

    // Swap both customEmotes locations: user.customEmotes feeds
    // getPlayerInfo, and user.settings.customEmotes is read when quoted
    // messages are rendered. Same for customStickers.
    let tempEmotes = this.user.customEmotes;
    this.user.customEmotes = player.user.customEmotes;
    player.user.customEmotes = tempEmotes;

    let tempStickers = this.user.customStickers;
    this.user.customStickers = player.user.customStickers;
    player.user.customStickers = tempStickers;

    if (this.user.settings && player.user.settings) {
      let tempSettingsEmotes = this.user.settings.customEmotes;
      this.user.settings.customEmotes = player.user.settings.customEmotes;
      player.user.settings.customEmotes = tempSettingsEmotes;

      let tempSettingsStickers = this.user.settings.customStickers;
      this.user.settings.customStickers = player.user.settings.customStickers;
      player.user.settings.customStickers = tempSettingsStickers;
    }

    // Swap items and effects
    var tempItems = this.items;
    this.items = player.items;
    player.items = tempItems;

    for (let item of this.items) item.holder = this;

    for (let item of player.items) item.holder = player;

    var tempEffects = this.effects;
    this.effects = player.effects;
    player.effects = tempEffects;

    for (let effect of this.effects) effect.player = this;

    for (let effect of player.effects) effect.player = player;

    for (let alert of player.game.alertQueue.items) {
      if (!alert.recipients) {
        continue;
      }
      for (let i = 0; i < alert.recipients.length; i++) {
        let recipient = alert.recipients[i];
        if (recipient.id === player.id) {
          alert.recipients[i] = this;
        } else if (recipient.id === this.id) {
          alert.recipients[i] = player;
        }
      }
    }

    //Swap Winners
    if (winners) {
      let playerWin = Object.values(winners.groups)
        .flat()
        .find((p) => p === player);
      let thisPlayerWin = Object.values(winners.groups)
        .flat()
        .find((p) => p === this);
      let playerGroup = winners.findPlayerGroup(player);
      let thisPlayerGroup = winners.findPlayerGroup(this);
      winners.removePlayer(player, playerGroup);
      winners.removePlayer(this, thisPlayerGroup);
      if (playerWin) {
        winners.addPlayer(this, playerGroup);
      }
      if (thisPlayerWin) {
        winners.addPlayer(player, thisPlayerGroup);
      }
    }

    // Reveal disguiser to disguised player
    player.role.revealToPlayer(this, true);

    // Re-broadcast player info so each client's cached customEmotes map
    // for the two swapped players reflects the new appearance.
    for (let p of this.game.players) {
      p.send("players", this.game.getAllPlayerInfo(p));
    }
  }

  getVotePower(meeting) {
    return 1;
  }

  warnOfVoteKick() {
    if (!this.hasVotedInAllCoreMeetings()) {
      this.youAreBeingVoteKicked = true;
      this.send("youAreBeingVoteKicked", { status: true });
    }
  }

  checkVoteKick() {
    if (this.youAreBeingVoteKicked && this.hasVotedInAllCoreMeetings()) {
      this.youAreBeingVoteKicked = false;
      this.send("youAreBeingVoteKicked", { status: false });
    }
  }
};
