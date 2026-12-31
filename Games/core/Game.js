const Player = require("./Player");
const Event = require("./Event");
const Spectator = require("./Spectator");
const Message = require("./Message");
const History = require("./History");
const Queue = require("./Queue");
const PregameMeeting = require("./PregameMeeting");
const SpectatorMeeting = require("./SpectatorMeeting");
const Timer = require("./Timer");
const {
  readyCheckFields,
} = require("../../react_main/src/utils/timerSyncMath");
const Random = require("../../lib/Random");
const Utils = require("./Utils");
const ArrayHash = require("./ArrayHash");
const Action = require("./Action");
const Winners = require("./Winners");
const { games, deprecationCheck } = require("../games");
const { refundTargets, accountIdOf } = require("../../modules/heartRefund");
const events = require("events");
const models = require("../../db/models");
const redis = require("../../modules/redis");
const pushNotifications = require("../../modules/pushNotifications");
const roleData = require("../../data/roles");
const gameAchievements = require("../../data/Achievements");
const dailyChallengesData = require("../../data/DailyChallenge");
const modifierData = require("../../data/modifiers");
const gameSettingData = require("../../data/gamesettings");
const protips = require("../../data/protips");
const logger = require("../../modules/logging")("games");
const constants = require("../../data/constants");
const { isRoundPlayable, isRoundScoreable, UTC_DAY_MS } = require("../../modules/competitiveTiming");
const renamedRoleMapping = require("../../data/renamedRoles");
const renamedModifierMapping = require("../../data/renamedModifiers");
const routeUtils = require("../../routes/utils");
const devApiPolicy = require("../../modules/devApi/policy");
const PostgameMeeting = require("./PostgameMeeting");
const { KudosVote, isWinLossResult, pickBotVote } = require("./Kudos");
const dbStats = require("../../db/stats");
const { isTestBotPlayer } = require("./botPlayers");
const { isArmored = () => false } = require("../../modules/plotArmor");
const { getUnlinkedAccountIds } = require("../../modules/accountUnlink");
const kicksReminder = require("./kicksReminder");
const devControls = require("./devControls");
const gameEventLog = require("../../modules/gameEventLog");
const KUDOS_DISCONNECT_GRACE_MS = 20000;
const PREGAME_EXTENSION_MS = 60 * 60 * 1000;
const PREGAME_EXTENSION_WINDOW_MS = 60 * 1000;
const MAX_PREGAME_WAIT_HOURS = 6;
const VegKickMeeting = require("./VegKickMeeting");
const mongo = require("mongodb");
const ObjectID = mongo.ObjectID;
const axios = require("axios");
const fortunePoints = require("../../modules/fortunePoints");
const competitive = require("../../modules/competitive");
const competitiveFortune = require("../../modules/competitiveFortune");
const {
  syncRankedCompetitiveAccess,
} = require("../../modules/userEligibility");
const stockMarket = require("../../lib/StockMarket");
const skillRating = require("../../modules/skillRating");
const TutorialController = require("./tutorial/TutorialController");
const TUTORIAL_DISCONNECT_MS = 5 * 60 * 1000;
const TUTORIAL_IDLE_MS = 30 * 60 * 1000;
const RESTRICT_DIGEST_PATTERN = /^v1:[0-9a-f]{64}$/;

function restrictDigestOf(evidence) {
  const value = evidence && evidence.restrictDigest;
  return typeof value === "string" && RESTRICT_DIGEST_PATTERN.test(value) ? value : null;
}

module.exports = class Game {
  constructor(options) {
    this.id = options.id;
    this.hostId = options.hostId;
    this.port = options.port;
    this.Player = Player;
    this.events = new events();
    this.events.setMaxListeners(Infinity);
    this.stateLengths = options.settings.stateLengths;
    this.states = [
      {
        name: "Postgame",
      },
      {
        name: "Pregame",
      },
    ];
    this.currentState = -1;
    this.stateOffset = 0;
    this.stateIndexRecord = [];
    this.stateEvents = {};
    this.stateEventMessages = {};
    this.setup = options.settings.setup;
    this.lobby = options.settings.lobby;
    this.lobbyName = options.settings.lobbyName;
    this.private = options.settings.private;
    // Guests are allowed in every ranked and unranked game (not an option);
    // competitive stays account-only.
    this.guests = !options.settings.competitive;
    this.hasIntegrity = true;
    this.ranked = options.settings.ranked;
    this.competitive = options.settings.competitive;
    this.competitiveRound = options.settings.competitiveRound;
    // As the host set them. A leaver or veg makes the game unranked and
    // uncompetitive (makeUnranked); a rehost still uses these.
    this.originalRanked = Boolean(options.settings.ranked);
    this.originalCompetitive = Boolean(options.settings.competitive);
    // false when the lobby got the default "<host>'s lobby" name.
    this.lobbyNameCustom = options.settings.lobbyNameCustom;
    // Strictly true: the string "false" must not turn spectating on.
    this.spectating =
      options.settings.spectating === true ||
      options.settings.spectating === "true";
    this.readyCheck = options.settings.readyCheck;
    // A ranked or competitive game cannot be exempt from vegging: the setting
    // lets players idle through meetings without being removed, and the client
    // already hides it for those modes. Enforced here as well as in the host
    // route because a rehost replays the stored settings.
    this.noVeg =
      Boolean(options.settings.noVeg) && !this.ranked && !this.competitive;
    this.anonymousGame = options.settings.anonymousGame;
    this.anonymousDeck = options.settings.anonymousDeck;
    this.heartsChargedAtStart = false;
    this.heartsRefundedOnIntegrityBreak = false;
    // Who was charged at start, and who has had that heart given back.
    this.heartsCharged = null; // { userIds }
    this.heartsRefundedUserIds = new Set();
    // Accounts that broke the integrity of the game and therefore keep paying.
    this.integrityBreakUserIds = new Set();
    // A refund owed but not paid yet: the batch that broke the game can still
    // produce more responsible players.
    this.integrityRefundPending = false;
    // True only while the actions that broke the game are still being
    // processed (the vote timeout that vegs every non-voter runs as one loop).
    this.integrityBreakOpen = false;
    // Held by a caller that runs several actions as one batch, so the batch is
    // not closed between them.
    this.integrityBatchHeld = 0;
    this.readyCountdownLength =
      options.settings.readyCountdownLength != null
        ? options.settings.readyCountdownLength
        : 30000;
    // if game does not start after 1 hour, end it
    this.pregameWaitLength =
      options.settings.pregameWaitLength != null
        ? options.settings.pregameWaitLength
        : 1;
    this.pregameExtensions = 0;
    this.pregameCountdownLength =
      options.settings.pregameCountdownLength != null
        ? options.settings.pregameCountdownLength
        : process.env.NODE_ENV.includes("development") ? 1000 : 10000;
    // 5 minutes, if no one kicks the time is up
    this.vegKickCountdownLength =
      options.settings.vegKickCountdownLength != null
        ? options.settings.vegKickCountdownLength
        : 300000;
    // Kicks reminders already sent, keyed `${gameId}:${state}:${userId}:kicks`
    // (see kicksReminder.dedupeKey). In memory like the push subscriptions: a
    // restarted process has no game to remind anyone about either.
    this.kicksReminderSent = new Set();
    this.postgameLength = 1000 * 60 * 2;
    this.players = new ArrayHash();
    this.playersGone = {};
    // Players who gave up their pregame seat to spectate, by their old player
    // id, so chat keeps naming them after a refresh (see getAllPlayerInfo).
    this.pastPregamePlayers = {};
    // True from the moment start() begins until the game has started. Seats
    // cannot change hands in between.
    this.starting = false;
    this.spectators = [];
    this.spectatorsOld = [];
    this.spectatorLimit = constants.maxSpectators;
    this.history = new History(this);
    this.spectatorHistory = new History(this, "spectator");
    this.spectatorMeetFilter = { "*": true };
    // True roles at the start of each state, for omniscient spectators.
    this.omniscientRoles = {};
    this.timers = {};
    this.actions = [new Queue()];
    this.useObituaries = false;
    this.obituaryQueue = {};
    this.alertQueue = new Queue();
    this.deathQueue = new Queue();
    this.exorciseQueue = new Queue();
    this.revealQueue = new Queue();
    this.pregame = this.createMeeting(PregameMeeting);
    this.meetings = {
      [Symbol.iterator]: () => {
        var i = 0;
        var meetings = this.getMeetings();

        return {
          next: () => {
            if (i >= meetings.length) return { done: true };

            return { value: meetings[i++], done: false };
          },
        };
      },
    };
    this.processingActionQueue = false;
    this.banned = {};
    this.createTime = Date.now();
    this.finished = false;
    this.rehostId = options.settings.rehostId;
    this.scheduled = options.settings.scheduled;
    this.timeouts = [];
    this.isTest = options.isTest;

    this.anonymousGame = options.settings.anonymousGame;
    this.anonymousDeck = options.settings.anonymousDeck;
    this.beforeAnonPlayerInfo = [];
    this.pointsEarnedByPlayers = {};
    /** @type {Record<string, string>} playerId -> starting faction key for stats/payouts */
    this.startingFactions = {};
    this.hadVegKill = false;
    // Sticky: set once a dev test bot is seated, even if it later leaves.
    // Guests don't count.
    this.hadBots = false;

    this.numHostInGame = 0;
    this.originalHostId = options.hostId; // Track the original host for reassignment

    this.isReadyCheckActive = false;
    this.readyPlayers = {};
    // New-user tutorial: { storyline }. Unranked, private, one human, bots
    // driven by TutorialController. Nothing about it is persisted.
    this.tutorialSettings = options.settings.tutorial || null;
    this.tutorial = null;
    // Users who chose to spectate, or were moved here by a failed ready check.
    // A refresh must not hand them an open seat.
    this.pregameSpectatorUserIds = new Set();
    // Users already told they can /join since they last became a spectator,
    // so a refresh or reconnect does not repeat it.
    this.spectatorHintUserIds = new Set();
    // How long a spectator whose socket closed keeps their entry, so a
    // refresh takes it over instead of leaving and joining again.
    this.spectatorReconnectGraceMs = 10000;
    this.devControls = { timerScale: 1, seed: null, forcedRoles: {} };
    // Per-user recent successful setup suggestion timestamps (rolling window).
    this.setupSuggestionTimes = new Map();
  }

  runDevControl(command, args) {
    gameEventLog.server(this, "devControl", { command, args });
    return devControls.runDevControl(this, command, args);
  }

  async init() {
    try {
      await redis.createGame(this.id, {
        type: this.type,
        port: this.port,
        status: "Open",
        hostId: this.hostId,
        lobby: this.lobby,
        settings: {
          setup: this.setup.id,
          total: this.setup.total,
          lobbyName: this.lobbyName,
          lobbyNameCustom: this.lobbyNameCustom,
          private: this.private,
          guests: this.guests,
          ranked: this.ranked,
          competitive: this.competitive,
          originalRanked: this.originalRanked,
          originalCompetitive: this.originalCompetitive,
          rehostId: this.rehostId,
          scheduled: this.scheduled,
          spectating: this.spectating,
          readyCheck: this.readyCheck,
          noVeg: this.noVeg,
          stateLengths: this.stateLengths,
          anonymousGame: this.anonymousGame,
          anonymousDeck: this.anonymousDeck,
          gameTypeOptions: this.getGameTypeOptions(),
          // Lets the site recognise a tutorial lobby (Play again, Rehost).
          tutorial: this.tutorialSettings
            ? { storyline: this.tutorialSettings.storyline }
            : undefined,
        },
        createTime: this.createTime,
      });

      if (!this.scheduled) {
        await redis.joinGame(
          this.hostId,
          this.id,
          this.ranked,
          this.competitive
        );
        this.startHostingTimer();
        if (this.tutorialSettings) {
          this.scheduleTutorialDisconnect();
          this.resetTutorialIdle();
          await this.initTutorial();
        }
      } else {
        await redis.setHostingScheduled(this.hostId, this.id);
        this.queueScheduleNotifications();
      }
    } catch (e) {
      logger.error(e);
      // A tutorial without its bots is an empty lobby the player can do
      // nothing in. Close it and let the create request fail instead.
      if (this.tutorialSettings) {
        await this.abandonTutorialSetup();
        throw e;
      }
      // this.handleError(e);
    }
  }

  // Undo a tutorial whose setup failed: no one stays in it, and the host is
  // free to start another one.
  async abandonTutorialSetup() {
    try {
      await this.cancel();
    } catch (e) {
      logger.error(e);
    }
  }

  async initTutorial() {
    this.tutorial = new TutorialController(this, {
      storylineId: this.tutorialSettings.storyline,
      humanUserId: this.hostId,
      timing: this.tutorialSettings.timing,
    });
    this.tutorial.onComplete = () => this.markTutorialCompleted();
    this.tutorial.logError = (e) => logger.error(e);
    await this.tutorial.addBots();
  }

  // These wall-clock timers must survive phase changes and failed runs.
  isTutorial() {
    return Boolean(this.tutorialSettings || this.tutorial);
  }

  isTutorialHuman(player) {
    return this.isTutorial() && !player.isBot && !player.left &&
      player.connectionAccountId === this.hostId;
  }

  scheduleTutorialDisconnect(player, socket) {
    if (this._tutorialClosing || this.postgameOver) return;
    if (player && (!this.isTutorialHuman(player) || player.socket !== socket ||
        socket.readyState < 2)) return;
    clearTimeout(this._tutorialDisconnectTimer);
    const timeout = setTimeout(() => {
      if (this._tutorialDisconnectTimer !== timeout) return;
      if (player && (player.socket !== socket || socket.readyState < 2)) return;
      this.cancel().catch((e) => logger.error(e));
    }, TUTORIAL_DISCONNECT_MS);
    this._tutorialDisconnectTimer = timeout;
    timeout.unref?.();
  }

  tutorialSocketAttached(player, socket) {
    if (!this.isTutorialHuman(player) || this._tutorialClosing || this.postgameOver) return;
    if (socket.readyState >= 2) {
      this.scheduleTutorialDisconnect(player, socket);
      return;
    }
    clearTimeout(this._tutorialDisconnectTimer);
    this._tutorialDisconnectTimer = null;
    // Reconnect is not activity: refreshing or reconnecting cannot keep an
    // unattended tutorial alive indefinitely.
  }

  resetTutorialIdle() {
    clearTimeout(this._tutorialIdleTimer);
    const timeout = setTimeout(() => {
      if (this._tutorialIdleTimer === timeout)
        this.cancel().catch((e) => logger.error(e));
    }, TUTORIAL_IDLE_MS);
    this._tutorialIdleTimer = timeout;
    timeout.unref?.();
  }

  noteTutorialActivity(player, socket) {
    if (!this.isTutorialHuman(player) || this._tutorialClosing || this.postgameOver ||
        player.socket !== socket || socket.readyState !== 1) return;
    this.resetTutorialIdle();
  }

  stopTutorialLifecycle() {
    clearTimeout(this._tutorialDisconnectTimer);
    clearTimeout(this._tutorialIdleTimer);
    this._tutorialDisconnectTimer = this._tutorialIdleTimer = null;
    for (const timeout of this.timeouts) clearTimeout(timeout);
    this.tutorial?.destroy();
  }

  async markTutorialCompleted() {
    if (this.isTest) return;
    try {
      await models.User.updateOne(
        { id: this.hostId },
        { $set: { tutorialCompleted: true, tutorialCompletedAt: Date.now() } }
      ).exec();
      await redis.cacheUserInfo(this.hostId, true);
    } catch (e) {
      logger.error(e);
    }
  }

  getPlayerSummary() {
    try {
      const lines = [];
      for (const p of this.players) {
        const role = p.role?.name ?? "Unknown";
        const dead = p.alive ? "" : "*";
        const actions = this.actions[0]
          ? [...this.actions[0]]
              .filter((a) => a.actors?.includes(p))
              .map(
                (a) =>
                  `${a.labels.join("/")}${a.target ? ` → ${a.target.name}` : ""}`
              )
          : [];
        const actionStr =
          actions.length > 0 ? ` | ${actions.join(", ")}` : "";
        lines.push(`${dead}${p.name} (${role})${actionStr}`);
      }
      return lines.join("\n");
    } catch {
      return "Unable to retrieve player summary";
    }
  }

  async handleError(e) {
    var stack = e.stack.split("\n").slice(0, 6).join("\n");
    const playerSummary = this.getPlayerSummary();
    const discordAlert = JSON.parse(process.env.DISCORD_ERROR_HOOK);
    await axios({
      method: "post",
      url: discordAlert.hook,
      data: {
        content: `Error stack: \`\`\` ${stack}\`\`\`\nSetup: ${this.setup.name} (${this.setup.id})\nGame Link: ${process.env.BASE_URL}/game/${this.id}/review\nState: ${this.getStateName()}\nPlayers:\n\`\`\`\n${playerSummary}\n\`\`\``,
        username: "Errorbot",
        attachments: [],
        thread_name: `Game Error! ${e}`,
      },
    });
  }

  async cancel() {
    if (this._cancelPromise) return this._cancelPromise;
    if (this.isTutorial()) {
      if (this.postgameOver) return this._endPostgamePromise;
      // A finished tutorial still closes its postgame, and that path removes
      // the game; cancelling first would leave the postgame unclosed.
      if (this.finished && !this._endPostgameStarted) {
        this.stopTutorialLifecycle();
        // Start the postgame first: it refuses to run once cancellation has
        // been marked. The flag still marks this game as closing.
        const closing = this.endPostgame();
        this._tutorialClosing = true;
        return closing;
      }
      this._tutorialClosing = true;
      this.stopTutorialLifecycle();
      this.clearTimers();
    }
    return (this._cancelPromise = this.cancelAndRemove());
  }

  async cancelAndRemove() {
    for (let timeout of this.timeouts) clearTimeout(timeout);

    // A seat write already in flight must settle before deleteGame snapshots
    // the roster. Closing tutorials reject all subsequent seat attempts.
    if (this._tutorialSeatWrite) await this._tutorialSeatWrite.catch((e) => logger.error(e));

    for (let spectator of Array.from(this.spectators)) {
      spectator.leaveGame();
    }

    try {
      await redis.deleteGame(this.id);
      if (this.isTutorial()) await redis.leaveGame(this.hostId, this.id);
    } finally {
      if (this.isTutorial()) {
        for (const player of this.players) {
          if (player.left) continue;
          player.left = true;
          player.send("left");
          player.socket.clearListeners();
          if (player.socket.close) player.socket.close();
          else player.user.disconnect();
        }
        this.events.removeAllListeners();
      }
      gameEventLog.close(this);
      delete games[this.id];
      // Let a control-socket caller enqueue its acknowledgement first.
      setImmediate(() => deprecationCheck());
    }
  }

  startHostingTimer(delay = this.pregameWaitLength * 60 * 60 * 1000) {
    this.createTimer(
      "pregameWait",
      delay,
      () => {
        this.sendAlert(
          "Waited too long to start…This game will be closed in the next 30 seconds."
        );

        this.createTimer("pregameWait", 30 * 1000, async () => {
          if (this.started || this.starting || games[this.id] !== this) return;

          if (this.players.length == 0) {
            await this.cancel();
            return;
          }

          for (let p of Array.from(this.players)) {
            if (this.started || this.starting || games[this.id] !== this) return;
            await this.kickPlayer(p);
          }
        });
      }
    );
  }

  getPregameExtensionsLeft() {
    return Math.max(
      0,
      Math.floor(
        MAX_PREGAME_WAIT_HOURS - this.pregameWaitLength - this.pregameExtensions
      )
    );
  }

  canExtendPregameWait() {
    const timer = this.timers["pregameWait"];

    return (
      !this.started &&
      !!timer &&
      !timer.done &&
      timer.timeLeft() > 0 &&
      timer.timeLeft() <= PREGAME_EXTENSION_WINDOW_MS &&
      this.getPregameExtensionsLeft() > 0
    );
  }

  extendPregameWait() {
    const timeLeft = this.getTimeLeft("pregameWait");

    this.clearTimer("pregameWait");
    this.pregameExtensions++;
    this.startHostingTimer(timeLeft + PREGAME_EXTENSION_MS);
    this.sendAlert("The lobby was extended by 60 minutes.");
    this.broadcast("options", this.getOptionsPayload());
  }

  broadcast(eventName, data) {
    for (let player of this.players) player.send(eventName, data);

    for (let spectator of this.spectators) spectator.send(eventName, data);
  }

  sendAlert(message, recipients, extraStyle = {}, tags = []) {
    message = new Message({
      content: message,
      recipients: recipients,
      tags: tags,
      game: this,
      isServer: true,
      extraStyle: extraStyle,
    });

    message.send();
  }

  processAlertQueue() {
    for (let item of this.alertQueue)
      this.sendAlert(item.message, item.recipients, undefined, item.tags);

    this.alertQueue.empty();
  }

  queueAlert(message, priority, recipients, tags = []) {
    priority = priority || 0;
    this.alertQueue.enqueue({ message, priority, recipients, tags });
  }

  addToObituary(playerId, snippetKey, text) {
    if (!this.obituaryQueue[playerId]) {
      this.obituaryQueue[playerId] = {
        snippets: {},
      };
    }
    this.obituaryQueue[playerId].snippets[snippetKey] = text;
  }

  processObituaryQueue(source) {
    if (this.disableObituaries) {
      this.obituaryQueue = {};
      return;
    }
    const obituaries = [];

    for (let playerId in this.obituaryQueue) {
      const obituary = this.obituaryQueue[playerId];
      delete this.obituaryQueue[playerId];

      const player = this.getPlayer(playerId);
      if (!player || player.alive) {
        continue;
      }

      obituary.id = player.id;
      obituary.playerInfo = player.getPlayerInfo();
      obituaries.push(obituary);
    }

    const obituariesMessage = {
      id: `${this.currentState}:${source}`,
      obituaries: obituaries,
      source: source,
      time: Date.now(),
      dayCount: "dayCount" in this ? this.dayCount - 1 : 0,
    };

    if (obituaries.length > 0 || source === "Night") {
      this.history.addObituaries(obituariesMessage);
      this.addObituaries(obituariesMessage);
      this.broadcast("obituaries", obituariesMessage);
    }
  }

  processDeathQueue() {
    const deathSounds = [];

    for (let item of this.deathQueue) {
      this.recordDead(item.player, item.dead);
      this.syncDeadForDms(item.player);

      if (item.dead && !item.player.alive) {
        this.broadcast("death", item.player.id);
        const soundUrl = item.player.getDeathSoundUrl
          ? item.player.getDeathSoundUrl()
          : null;
        if (soundUrl) deathSounds.push(soundUrl);
      } else if (!item.dead && item.player.alive) {
        this.broadcast("revival", item.player.id);
      }
    }

    // Multiple death sounds: play one-by-one in random order (client queues them)
    if (deathSounds.length > 0) {
      this.broadcast("deathSounds", Random.randomizeArray(deathSounds));
    }

    this.deathQueue.empty();
  }

  processExorciseQueue() {
    for (let item of this.exorciseQueue) {
      this.recordExorcised(item.player, item.exorcised);

      this.broadcast("exorcised", {
        playerId: item.player.id,
        exorcised: item.exorcised,
      });
    }

    this.exorciseQueue.empty();
  }

  // Mirror a player's alive state into Redis so the chat server can tell a
  // dead player (DMs allowed) from an alive one (DMs locked in ranked and
  // competitive games). See modules/dmGate.js.
  syncDeadForDms(player) {
    const userId = player.connectionAccountId;
    if (!userId) return;
    return redis.setPlayerDead(this.id, userId, !player.alive).catch(() => {});
  }

  queueDeath(player) {
    player.stopTyping();
    player.alive = false;
    this.deathQueue.enqueue({ player, dead: true });
  }

  queueRevival(player) {
    player.alive = true;
    this.deathQueue.enqueue({ player, dead: false });
  }

  processRevealQueue() {
    for (let item of this.revealQueue) {
      this.recordRole(item.player, item.appearance);
      this.broadcast("reveal", {
        playerId: item.player.id,
        role: item.appearance,
      });
    }

    this.revealQueue.empty();
  }

  queueReveal(player, appearance) {
    this.revealQueue.enqueue({ player, appearance });
  }

  getPlayer(playerId) {
    return this.players[playerId];
  }

  getMeeting(meetingId, state) {
    state = state == null ? this.currentState : state;
    let meeting = this.history.states[state]?.meetings[meetingId];
    if (meeting) return meeting;

    return this.spectatorHistory.states[state]?.meetings[meetingId];
  }

  getMeetingByName(name) {
    return this.history.getMeetings().filter((m) => m.name == name)[0];
  }

  getMeetings() {
    return this.history.getMeetings();
  }

  getSetupInfo() {
    return this.setup;
  }

  // The account id behind a seat, preferring the authenticated connection's
  // account over anonymous display identities.
  seatAccountId(player) {
    if (!player) return undefined;
    return (
      player.connectionAccountId ||
      player.userId ||
      (player.user && player.user.id) ||
      accountIdOf(player)
    );
  }

  // Add the database's previously recorded IPs and restrict fingerprints to a
  // connection view. Current evidence can be changed between sessions, so the
  // stored evidence is unioned with it rather than trusted alone.
  evidenceView(entity, stored) {
    if (!entity || !stored) return entity;
    return {
      connectionIp: entity.connectionIp,
      ip: entity.ip,
      connectionFingerprint: entity.connectionFingerprint,
      fingerprint: entity.fingerprint,
      connectionRestrictDigest: entity.connectionRestrictDigest,
      restrictDigest: entity.restrictDigest,
      user: entity.user,
      storedEvidence: stored,
    };
  }

  async loadStoredEvidence(ids) {
    const unique = [
      ...new Set(
        (ids || []).filter((id) => typeof id === "string" && id.length > 0)
      ),
    ];
    if (!unique.length || !models.User || typeof models.User.find !== "function") {
      return new Map();
    }
    const docs = await models.User.find({ id: { $in: unique } })
      .select("id ip fingerprints -_id")
      .lean();
    return new Map(
      (docs || []).filter((doc) => doc && doc.id).map((doc) => [doc.id, doc])
    );
  }

  evidenceSummary(entity) {
    const summary = { ips: new Set(), devices: new Set() };
    if (!entity) return summary;

    const addIp = (value) => {
      if (Array.isArray(value)) {
        for (const item of value) addIp(item);
        return;
      }
      if (typeof value === "string" && value.trim()) summary.ips.add(value.trim());
    };
    const addDevice = (platform, digest) => {
      if (typeof platform !== "string" || !platform) return;
      const valid = restrictDigestOf({ restrictDigest: digest });
      if (valid) summary.devices.add(`${platform}\0${valid}`);
    };

    const currentUser = entity.user || null;
    addIp(
      entity.connectionIp ||
        entity.ip ||
        (currentUser && currentUser.ip)
    );
    const fp =
      entity.connectionFingerprint ||
      entity.fingerprint ||
      (currentUser && currentUser.fingerprint);
    const digest =
      entity.connectionRestrictDigest ||
      entity.restrictDigest ||
      (currentUser && currentUser.restrictDigest) ||
      (fp && fp.restrictDigest);
    if (fp) addDevice(fp.platform, digest);

    const stored = entity.storedEvidence;
    if (stored) {
      addIp(stored.ip);
      if (Array.isArray(stored.fingerprints)) {
        for (const record of stored.fingerprints) {
          if (record) addDevice(record.platform, record.restrictDigest);
        }
      }
    }
    return summary;
  }

  // Whether two connections look like the same network or device. Device
  // matching uses the approved restrict fingerprint tier (stable fields minus
  // canvasDigest, plus language and timezone) via the server-derived digest,
  // never the canvas-bearing stable hash; network matching uses the exact IP.
  // Both the current connection and previously recorded evidence are included.
  connectionsShareEvidence(a, b) {
    if (!a || !b) return false;
    const left = this.evidenceSummary(a);
    const right = this.evidenceSummary(b);
    for (const ip of left.ips) {
      if (right.ips.has(ip)) return true;
    }
    for (const device of left.devices) {
      if (right.devices.has(device)) return true;
    }
    return false;
  }

  // True when a seated human player shares this connection's network or
  // device, using both current and previously recorded evidence. this.players
  // is an ArrayHash (no .some), so go through filter. Plot-Armored dev/QA
  // accounts are exempt so a local guest smoke test can sit at the same table
  // as the tester's own account on one network.
  async hasConflictingSeat(user) {
    if (!user) return false;
    const unlinkedIds = new Set(await getUnlinkedAccountIds(user.id));
    const seated = this.players.filter(
      (p) =>
        p &&
        !p.left &&
        !p.isBot &&
        !isArmored(p.userId || (p.user && p.user.id)) &&
        !unlinkedIds.has(this.seatAccountId(p))
    );
    if (!seated.length) return false;
    const stored = await this.loadStoredEvidence([
      user.id,
      ...seated.map((p) => this.seatAccountId(p)),
    ]);
    const userView = this.evidenceView(user, stored.get(user.id));
    return seated.some((p) => {
      const id = this.seatAccountId(p);
      return this.connectionsShareEvidence(
        this.evidenceView(p, stored.get(id)),
        userView
      );
    });
  }

  // Real accounts outrank guests. When an account joins a lobby, any guest
  // whose current or previously recorded IP/device matches the account loses
  // its seat (moved to spectators); a guest may not take a seat beside a
  // matching player. Account-vs-account matches are intentionally ignored:
  // shared networks cause false positives and must not penalise real users.
  async guestSeatPriority(user, isBot, excludePlayer) {
    if (
      this.started ||
      this.starting ||
      this.currentState != -1 ||
      this.isTutorial() ||
      isBot
    ) {
      return { allowed: true };
    }
    if (!user || !user.id) return { allowed: true };
    const unlinkedIds = new Set(await getUnlinkedAccountIds(user.id));
    const seated = this.players.filter(
      (p) => p && !p.left && !p.isBot && p !== excludePlayer &&
        !unlinkedIds.has(this.seatAccountId(p))
    );
    if (!user.guest) {
      // Plot-Armored dev/QA accounts may join beside test guests on the same
      // local network instead of displacing them.
      if (isArmored(user.id)) return { allowed: true };
      const guestSeats = seated.filter((player) => player.isGuestAccount);
      if (!guestSeats.length) return { allowed: true };
      const stored = await this.loadStoredEvidence([
        user.id,
        ...guestSeats.map((p) => this.seatAccountId(p)),
      ]);
      const userView = this.evidenceView(user, stored.get(user.id));
      const matchingGuests = guestSeats.filter((player) => {
        const id = this.seatAccountId(player);
        return this.connectionsShareEvidence(
          this.evidenceView(player, stored.get(id)),
          userView
        );
      });
      if (matchingGuests.length > 0) {
        // Do not displace a guest for an account that cannot actually take a
        // seat (leave penalty, ranked/competitive lock, etc.).
        const refusal = await this.seatBlockReason(user);
        if (refusal) {
          return { allowed: false, cannotTakeSeat: true, reason: refusal };
        }
        for (const player of matchingGuests) {
          await this.demoteGuestToSpectator(player);
        }
      }
      return { allowed: true };
    }
    const candidates = seated.filter(
      (player) =>
        !isArmored(player.userId || (player.user && player.user.id))
    );
    if (!candidates.length) return { allowed: true };
    const stored = await this.loadStoredEvidence([
      user.id,
      ...candidates.map((p) => this.seatAccountId(p)),
    ]);
    const userView = this.evidenceView(user, stored.get(user.id));
    const conflict = candidates.find((player) => {
      const id = this.seatAccountId(player);
      return this.connectionsShareEvidence(
        this.evidenceView(player, stored.get(id)),
        userView
      );
    });
    if (conflict) {
      return {
        allowed: false,
        reason:
          "You can't take a seat because someone in this game is on the same network or device.",
      };
    }
    return { allowed: true };
  }

  async demoteGuestToSpectator(player) {
    if (!player || player.left || this.players[player.id] !== player) return null;
    const omniscient = await this.canSpectateOmnisciently(player.user);
    const refusal = await this.spectatorJoinRefusal(player.user, omniscient);
    if (refusal) {
      const reason =
        "You were removed from the game because a player on your network or device joined and you cannot spectate this game.";
      await this.removePregamePlayer(player, reason);
      return null;
    }
    const options = { deliberate: true };
    if (omniscient) options.omniscient = true;
    await this.movePlayerToSpectator(player, options);
    const spectator =
      (player.user && this.findSpectator(player.user)) ||
      this.spectators.find(
        (s) => s.connectionAccountId === player.connectionAccountId
      );
    if (spectator) {
      spectator.sendAlert(
        ":system: You were moved to spectators because a player on your network or device joined this game."
      );
    }
    return spectator;
  }

  // Remove a displaced guest who cannot watch. Unlike playerLeave, keep the
  // lobby alive when this was the only seat so the account that displaced them
  // can take the seat (and be handed the host role by seatPlayer).
  async removePregamePlayer(player, reason) {
    if (!player || player.left || this.players[player.id] !== player) return false;
    const user = player.user;
    const userId = user && user.id;
    const wasHost = userId && userId === this.hostId;
    if (this.isReadyCheckActive || this.timers["pregameCountdown"]) {
      this.cancelReadyCheck([player]);
    }
    this.pastPregamePlayers[player.id] = this.pastPlayerInfo(player);
    if (this.pregame) this.pregame.leave(player);
    this.dropChatMember(this.postgame, player);
    this.broadcast("playerLeave", player.id);
    delete this.players[player.id];
    if (userId) this.playersGone[userId] = this.createPlayerGoneObj(player);
    player.left = true;
    player.leaveReason = reason;
    player.stopTyping();
    const socket = player.socket;
    if (socket && socket.clearListeners) socket.clearListeners();
    if (userId) {
      pushNotifications.unregisterUser(userId);
      try {
        await redis.leaveGame(userId, this.id);
      } catch (e) {
        logger.error(e);
      }
    }
    if (socket) {
      try {
        socket.send("left", reason ? { reason } : undefined);
      } catch (e) {}
      setTimeout(() => {
        try {
          socket.terminate();
        } catch (e) {}
      }, 100);
    }
    if (wasHost) {
      if (this.players.length > 0) await this.reassignHost();
      else this._hostSeatVacated = true;
    }
    return true;
  }

  async userJoin(user, joinOptions) {
    const isBot = joinOptions === true || !!(joinOptions && joinOptions.isBot);
    const spectate = !this.isTutorial() && !!(
      joinOptions &&
      joinOptions !== true &&
      (joinOptions.spectate === true || joinOptions.spectate === "true")
    );

    try {
      var currentGame;

      if (!isBot) currentGame = await redis.inGame(user.id);

      // A closed lobby can leave a stale Redis seat behind.
      if (
        currentGame &&
        currentGame !== this.id &&
        (await redis.gameExists(currentGame))
      ) {
        user.send(
          "error",
          "You must leave your current game before joining a new one."
        );
        user.socket.terminate();
        return;
      }

      if (this._tutorialClosing || (this.isTutorial() && this.postgameOver)) {
        user.send("left");
        if (user.socket.close) user.socket.close();
        else user.disconnect();
        return;
      }
      if (this.isTutorial() && !isBot && user.id !== this.hostId) {
        user.send("error", "This is a private tutorial game.");
        user.socket.terminate();
        return;
      }

      var player = this.findJoinedPlayer(user, isBot);

      // The seat stays in game history after exorcism, but its connection
      // belongs to the spectator now, even if the old watcher entry expired.
      if (player?.exorcised && !player.left) {
        const omniscient = await this.canSpectateOmnisciently(user);
        if (player.left) return;
        const watcher = this.findSpectator(user);
        if (watcher) {
          this.reconnectSpectator(watcher, user, omniscient);
          player.socket = watcher.socket;
        } else {
          player.socket = player.user.socket = user.socket;
          this.addSpectator(player.user, omniscient, player);
        }
        return;
      }

      // A seated player opening ?spectate=true during pregame gives up the
      // seat through the same path as /spectate and the spectate event
      // (ready-check cancel and the only-player guard included).
      // Not in tutorials: the one human must keep their seat.
      if (
        player &&
        !player.left &&
        spectate &&
        !this.started &&
        !this.tutorial
      ) {
        await this.spectateFromSeat(player, { user: user });
        return;
      }

      // Refresh pregame evidence under the same lock as seat insertion. A
      // guest can be between its conflict check and the Redis seat write.
      if (player && !player.left) {
        if (!this.started && !this.starting && this.currentState == -1) {
          await this.joinMutexLock();
          try {
            // A leave or displacement may have removed this seat while we
            // waited. Fall through to the normal spectator/join handling.
            if (player.left || this.players[player.id] !== player) {
              player = null;
            } else {
              player = player.setUser(user);
              if (!this.started && !this.starting && this.currentState == -1) {
                const priority = await this.guestSeatPriority(user, false, player);
                if (!priority.allowed && !priority.cannotTakeSeat) {
                  await this.demoteGuestToSpectator(player);
                  return;
                }
              }
            }
          } finally {
            this.joinMutexUnlock();
          }
        } else {
          player = player.setUser(user);
        }
      }

      if (player && !player.left) {
        // If the original host is reconnecting and host status was reassigned, restore it
        if (
          user.id === this.originalHostId &&
          this.hostId !== this.originalHostId &&
          !this.started
        ) {
          const oldHostId = this.hostId;
          this.hostId = this.originalHostId;
          await redis.setGameHost(this.id, this.hostId);
          this.sendAlert(
            `${player.name} has reconnected and is now hosting.`,
            undefined,
            undefined,
            ["info"]
          );
          this.broadcast("hostId", this.hostId);
          logger.info(
            `Game ${this.id}: Original host ${this.hostId} reconnected, host restored from ${oldHostId}`
          );
        }

        this.sendAllGameInfo(player);
        player.send("loaded");
        if (this.tutorial) this.tutorial.resync(player);
        return;
      }

      var spectator = this.findSpectator(user);

      // Someone left watching a game that does not allow it (an older ready
      // check moved them there) gets their seat back instead of a refusal.
      if (
        spectator &&
        !spectate &&
        !this.started &&
        (await this.spectatingClosedFor(user))
      ) {
        if (spectator.socket && spectator.socket.clearListeners) {
          spectator.socket.clearListeners();
        }
        this.removeSpectator(spectator);
        spectator = null;
      }

      // Tutorials seat only their human and their scripted bots.
      if (this.isTutorial()) {
        if (!player && this.currentState === -1 && !this._tutorialClosing)
          await this.seatPlayer(user, isBot);
        if (this._tutorialClosing || this.postgameOver) {
          user.send("left");
          if (user.socket.close) user.socket.close();
          else user.disconnect();
        }
        return;
      }

      const omniscient = await this.canSpectateOmnisciently(user);

      // Reconnect if already a spectator. Do this before seating so a refresh
      // during pregame cannot take an open seat.
      if (spectator) {
        this.reconnectSpectator(spectator, user, omniscient);
        return;
      }

      let rememberedSpectator =
        !isBot &&
        !this.started &&
        user.id &&
        this.pregameSpectatorUserIds.has(user.id);

      // Remembering a spectator only makes sense when they may spectate.
      if (
        rememberedSpectator &&
        !spectate &&
        (await this.spectatingClosedFor(user))
      ) {
        this.forgetPregameSpectator(user.id);
        rememberedSpectator = false;
      }

      const spectateIntent =
        (spectate || rememberedSpectator) && !this.started;

      if (spectateIntent) {
        const refusal = await this.spectatorJoinRefusal(user, omniscient);
        if (refusal) {
          user.send("error", refusal);
          return;
        }

        // The host is added to redis at create time. Spectators must not keep
        // that player membership or they count as a filled seat.
        if (user.id && (await redis.inGame(user.id)) == this.id) {
          await redis.leaveGame(user.id);
        }

        // Two connections can reach here at once (two tabs opening the game
        // with ?spectate=true). Whoever wins adds the spectator; the other must
        // take over that entry rather than add a second one, and must not
        // invent a spectator for an account that just won a seat.
        if (this.findJoinedPlayer(user, isBot)) return;

        const raced = this.findSpectator(user);
        if (raced) {
          this.reconnectSpectator(raced, user, omniscient);
          return;
        }

        // No await between the check above and this insert.
        await this.sendSpectatorJoinHint(this.addSpectator(user, omniscient));
        return;
      }

      // Join the game as a new player if possible
      if (
        !player &&
        this.currentState == -1 &&
        !this.banned[user.id]
      ) {
        // Direct initial seating must re-check guest eligibility and
        // competitive rules even when a token reached the worker without the
        // HTTP connect flow (other gates stay in seatBlockReason/takeSeat and
        // the HTTP /connect route, which now issues game-bound tokens).
        // Unit-test games (isTest) have no Redis identities to check.
        if (!isBot && (user.guest || (this.competitive && !this.isTest))) {
          const reason = await this.seatBlockReason(user);
          if (reason) {
            user.send("error", reason);
            return;
          }
        }
        const seatOutcome = {};
        const seated = await this.seatPlayer(user, isBot, seatOutcome);
        if (seated) return;
        if (seatOutcome.refusal) {
          user.send("error", seatOutcome.refusal);
          return;
        }

        // seatPlayer also returns null when a racing join seated this account
        // first; adding them to spectators here lists the same account twice.
        if (this.findJoinedPlayer(user, isBot)) return;
      }

      const refusal = await this.spectatorJoinRefusal(user, omniscient);
      if (refusal) {
        user.send("error", refusal);
        return;
      }

      await this.sendSpectatorJoinHint(this.addSpectator(user, omniscient));
    } catch (e) {
      logger.error(e);
      // this.handleError(e);
    }
  }

  findJoinedPlayer(user, isBot) {
    for (const player of this.players) {
      if (!isBot && user.id && player.connectionAccountId === user.id) return player;
      if (isBot && user.guestId && player.connectionGuestId === user.guestId) return player;
    }

    return null;
  }

  // Hand a spectator entry to the connection that now owns it. Shared by the
  // ordinary reconnect path and the spectate-intent path, where a second
  // connection can arrive before the first has added its spectator entry.
  reconnectSpectator(spectator, user, omniscient) {
    // Two join packets on one authenticated connection share a socket.
    // Player.setUser sends "left" and terminates the socket it is handed, so
    // calling it here would hang up the very connection it is meant to keep.
    const sameSocket =
      spectator.socket && user.socket && spectator.socket === user.socket;

    if (!sameSocket) spectator.setUser(user);

    spectator.omniscient = omniscient;
    this.restoreSpectatorMeetings(spectator);
    this.sendAllGameInfo(spectator);
    // The history above is the shared spectator view, which is not a member of
    // any meeting, so it never says this spectator can talk. Send their own
    // Pregame / Spectator Meeting info too, or the chat box is gone.
    spectator.sendMeetings();
    spectator.send("loaded");
    return spectator;
  }

  findSpectator(user) {
    for (let s of this.spectators) {
      if (user.id && s.connectionAccountId === user.id) return s;
      if (
        user.guestId &&
        s.connectionGuestId === user.guestId
      ) {
        return s;
      }
    }

    return null;
  }

  async spectatorJoinRefusal(user, omniscient) {
    if (user.id && this.banned[user.id])
      return "You are banned from this game.";

    const canSpectateAny =
      user.id &&
      (await routeUtils.verifyPermission(user.id, "canSpectateAny"));
    if (omniscient === undefined)
      omniscient = await this.canSpectateOmnisciently(user);

    if (!this.spectating && !canSpectateAny && !omniscient) {
      return "Spectating is not enabled for this game";
    }

    if (
      this.spectators.length >= this.spectatorLimit &&
      !canSpectateAny &&
      !omniscient
    ) {
      return "Spectator limit reached";
    }

    return null;
  }

  // Spectating is off for this game and the user has no permission to watch
  // anyway.
  async spectatingClosedFor(user) {
    if (this.spectating) return false;
    if (!user || !user.id) return true;
    return !(await routeUtils.verifyPermission(user.id, "canSpectateAny"));
  }

  forgetPregameSpectator(userId) {
    if (!userId) return;
    this.pregameSpectatorUserIds.delete(userId);
    this.spectatorHintUserIds.delete(userId);
  }

  // Bans, ranked/competitive permission, hearts, and leave penalty. Same gates
  // as a normal (non-spectate) connect.
  async seatBlockReason(user) {
    if (this.banned[user.id]) return "You are banned from this game.";

    if (user.id && user.guest && !this.isTutorial()) {
      if (this.competitive) {
        return "Competitive games require an account. Sign in to play.";
      }
      const guestDoc = await models.User.findOne({ id: user.id })
        .select("guestGamesPlayed")
        .lean();
      if (
        guestDoc &&
        Number(guestDoc.guestGamesPlayed || 0) >= constants.guestGameLimit
      ) {
        return "You have played " + constants.guestGameLimit + " games as a guest. Create an account to keep playing.";
      }
    }

    if (user.id) {
      const leavePenalty = await models.LeavePenalty.findOne({
        userId: user.id,
      }).select("canPlayAfter");

      if (leavePenalty && Date.now() < leavePenalty.canPlayAfter) {
        const minutesUntilCanPlayAgain = Math.trunc(
          (leavePenalty.canPlayAfter - Date.now()) / 60000
        );
        return `You are unable to play games for another ${minutesUntilCanPlayAgain} minutes due to leaving game(s).`;
      }
    }

    if (this.ranked) {
      if (!(await routeUtils.verifyPermission(user.id, "playRanked"))) {
        return "You are unable to play ranked games. Please contact an admin if this is in error.";
      }
    }

    if (this.competitive) {
      if (!isRoundPlayable(await this.getBoundCompetitiveRound())) {
        return "This competitive round is no longer open.";
      }
      if (!(await routeUtils.verifyPermission(user.id, "playCompetitive"))) {
        return "You are unable to play competitive games. Please contact an admin if this is in error.";
      }

      const info = await redis.getUserInfo(user.id);
      if (!info || info.goldHearts <= 0) {
        return "You cannot play competitive games because your Gold Hearts are depleted.";
      }

      return competitiveFortune.checkFortune(info.points);
    }

    return null;
  }

  // Callers that need the refusal reason pass an optional third argument
  // (a plain outcome object); the two-argument signature stays compatible
  // with callers and source-inspecting tests that expect it verbatim.
  async seatPlayer(user, isBot) {
    const outcome = arguments[2] || {};
    const { spectator, socket } = outcome;
    const spectatorIsCurrent = () =>
      this.spectators.includes(spectator) && spectator.socket === socket;
    const pregameSeatOpen = () => !this.started && !this.starting && this.currentState == -1;
    await this.joinMutexLock();

    var player = null;

    try {
      if (this._tutorialClosing || this.currentState != -1) return null;

      if (spectator) {
        if (!pregameSeatOpen() || !spectatorIsCurrent()) return null;
        const reason = await this.seatBlockReason(user);
        if (reason) {
          outcome.refusal = reason;
          return null;
        }
        if (!pregameSeatOpen() || !spectatorIsCurrent()) return null;
      }
      if (this.banned[user.id]) return null;

      // A competing packet can seat the same user while this one waited for the
      // lock; two Player objects for one account show up as a duplicate row and
      // corrupt the seat count. Callers must treat null as "not seated by me".
      const alreadySeated = this.players.filter(
        (p) => p && (p.userId || (p.user && p.user.id)) === user.id
      );
      if (alreadySeated.length) return null;

      // Real accounts outrank matching guests even in a full pregame lobby:
      // displace first, then check capacity. If the account cannot actually
      // take the seat, guestSeatPriority refuses without displacing anyone.
      if (!isBot && !user.guest) {
        const priority = await this.guestSeatPriority(user, isBot);
        if (!priority.allowed) {
          outcome.refusal = priority.reason;
          return null;
        }
      }

      if (this.players.length >= this.setup.total) return null;

      // Guest joins still refuse conflicts once a seat is open, and never
      // bypass the capacity check above (a full lobby sends them to spectators).
      if (!isBot && user.guest) {
        const priority = await this.guestSeatPriority(user, isBot);
        if (!priority.allowed) {
          outcome.refusal = priority.reason;
          return null;
        }
      }
      // A guest may never hold a seat beside a connection from the same
      // network or device (see guestSeatPriority).
      if (user.guest && !isBot && (await this.hasConflictingSeat(user))) {
        return null;
      }

      if (spectator && (!pregameSeatOpen() || !spectatorIsCurrent())) return null;

      const seatWrite = redis.joinGame(user.id, this.id, this.ranked, this.competitive);
      if (this.isTutorial()) this._tutorialSeatWrite = seatWrite;
      try {
        await seatWrite;
      } finally {
        if (this.isTutorial()) this._tutorialSeatWrite = null;
      }
      if (this._tutorialClosing) return null;

      if (spectator) {
        // Keep the live watcher intact until we can commit the seat. Never
        // clear a newer connection's listeners or seat a departed spectator.
        if (!spectatorIsCurrent() || !pregameSeatOpen() || this.banned[user.id]) {
          await redis.leaveGame(user.id, this.id);
          return null;
        }
        this.removeSpectator(spectator);
        if (socket && socket.clearListeners) socket.clearListeners();
      }

      player = new this.Player(user, this, isBot);
      player.init();

      if (this.playersGone[user.id]) {
        player.id = this.playersGone[user.id].id;
        player.joinTime =
          this.playersGone[user.id].joinTime || player.joinTime;
        delete this.playersGone[user.id];
      }

      this.players.push(player);
      // A tutorial bot that shares the player's name is renamed before the
      // player is sent the player list.
      if (this.tutorial) this.tutorial.humanJoined(player);
      // If the previous sole host was displaced to spectators/removed, pass
      // hosting to a seated player now that the replacement seat exists.
      if (this._hostSeatVacated) {
        this._hostSeatVacated = false;
        let hostSeated = false;
        for (const seatedPlayer of this.players) {
          if (
            seatedPlayer &&
            !seatedPlayer.left &&
            seatedPlayer.user &&
            seatedPlayer.user.id === this.hostId
          ) {
            hostSeated = true;
            break;
          }
        }
        if (!hostSeated) await this.reassignHost();
      }
      // Seated now; becoming a spectator again is a new transition.
      if (user.id) this.spectatorHintUserIds.delete(user.id);
      if (isTestBotPlayer(player)) {
        this.hadBots = true;
        // A bot game is free; give back hearts already charged.
        await this.refundHeartsForBotGame();
      }

      // If the original host is rejoining, restore their host status
      if (
        user.id === this.originalHostId &&
        this.hostId !== this.originalHostId
      ) {
        const oldHostId = this.hostId;
        this.hostId = this.originalHostId;
        await redis.setGameHost(this.id, this.hostId);
        this.sendAlert(
          `${player.name} has returned and is now hosting.`,
          undefined,
          undefined,
          ["info"]
        );
        this.broadcast("hostId", this.hostId);
        logger.info(
          `Game ${this.id}: Original host ${this.hostId} returned, host restored from ${oldHostId}`
        );
      }
    } finally {
      this.joinMutexUnlock();
    }

    if (!player) return null;

    this.sendPlayerJoin(player);
    this.pregame.join(player);
    this.sendAllGameInfo(player);
    player.send("loaded");
    this.checkGameStart();
    return player;
  }

  addSpectator(user, omniscient, exorcisedPlayer) {
    const spectator = new Spectator(user, this);
    if (exorcisedPlayer) {
      spectator.exorcisedPlayer = exorcisedPlayer;
      spectator.connectionAccountId = exorcisedPlayer.connectionAccountId;
      spectator.connectionGuestId = exorcisedPlayer.connectionGuestId;
      spectator.name = exorcisedPlayer.name;
      spectator.anonId = exorcisedPlayer.anonId;
    }
    this.reusePastSpectatorId(spectator);
    spectator.omniscient = !!omniscient;
    spectator.init();

    this.spectators.push(spectator);
    this.spectatorsOld.push(spectator);

    if (user.id) this.pregameSpectatorUserIds.add(user.id);

    // Pregame spectators can speak and read in Pregame. The spectator meeting
    // does not exist until the game starts.
    this.restoreSpectatorMeetings(spectator);

    this.sendAllGameInfo(spectator);
    spectator.sendMeetings();
    spectator.send("loaded");

    this.broadcast("spectatorCount", this.spectators.length);
    redis.setSpectatorCount(this.id, this.spectators.length);
    this.broadcastSpectators();
    return spectator;
  }

  // A reconnecting spectator talks where a new one would: Pregame before the
  // start, the spectator meeting after it.
  restoreSpectatorMeetings(spectator) {
    if (this.finished) {
      if (this.postgame && !this.postgame.finished && !this.postgame.members[spectator.id])
        this.postgame.join(spectator, this.postgame);
      return;
    }
    if (
      !this.started &&
      !this.starting &&
      this.pregame &&
      !this.pregame.finished &&
      !this.pregame.members[spectator.id]
    )
      this.pregame.join(spectator);

    if (
      this.spectatorMeeting &&
      !this.spectatorMeeting.finished &&
      !this.spectatorMeeting.members[spectator.id]
    )
      this.spectatorMeeting.join(spectator);
  }

  // Someone who spectated this game before (a refresh after the reconnect
  // grace time, or back from a seat) keeps their old spectator id, so the
  // spectators map has one entry per user and old chat still names them.
  reusePastSpectatorId(spectator) {
    const userId = spectator.connectionAccountId;
    if (!userId) return;

    const past = this.spectatorsOld.filter(
      (s) =>
        s.spectator &&
        s !== spectator &&
        s.connectionAccountId === userId &&
        this.spectators.indexOf(s) == -1
    )[0];
    if (!past) return;

    spectator.id = past.id;
    this.spectatorsOld.splice(this.spectatorsOld.indexOf(past), 1);
  }

  // A refresh closes the old socket just before the new one connects. Keep
  // the spectator for a short grace time so the reconnect takes the entry
  // over (same id, no leave/join broadcasts, no repeat hint).
  scheduleSpectatorRemoval(spectator, socket) {
    if (spectator.reconnectTimer) clearTimeout(spectator.reconnectTimer);
    spectator.reconnectTimer = null;

    const grace = this.spectatorReconnectGraceMs;
    if (!(grace > 0)) {
      this.removeSpectator(spectator, { forget: false });
      return;
    }

    const timer = setTimeout(() => {
      spectator.reconnectTimer = null;
      if (spectator.socket !== socket) return; // reconnected
      // Keep the user id so a refresh during pregame stays spectating.
      this.removeSpectator(spectator, { forget: false });
    }, grace);
    if (timer.unref) timer.unref();
    spectator.reconnectTimer = timer;
    this.timeouts.push(timer);
  }

  // Name and avatar for a player who is no longer seated, for chat only.
  pastPlayerInfo(player) {
    const user = player.user || {};
    return {
      id: player.id,
      userId: user.id,
      name: player.name,
      guest: player.isBot ? undefined : user.guest ? true : undefined,
      avatar: user.avatar,
      emojis: user.emojis,
      textColor: user.textColor,
      nameColor: user.nameColor,
      customEmotes: user.customEmotes,
      alive: player.alive,
      left: true,
    };
  }

  dropPregameMember(person) {
    if (!this.pregame || !person || !this.pregame.members[person.id]) return;

    person.stopTyping();
    delete this.pregame.members[person.id];

    // Spectator history is shared. leftMeeting() would delete Pregame for
    // every spectator, so only tell this client the tab closed.
    if (person.spectator) person.send("leftMeeting", this.pregame.id);
    else person.leftMeeting(this.pregame);
  }

  removePregameSpectators() {
    for (let spectator of this.spectators) this.dropPregameMember(spectator);
  }

  // options.deliberate: the player chose to spectate (/spectate, the Spectate
  // button, ?spectate=true) and spectateFromSeatRefusal already allowed it,
  // which with spectating off is only staff with canSpectateAny. Nothing else
  // (a failed ready check) may move a player to spectators when spectating
  // is off.
  async movePlayerToSpectator(player, options) {
    options = options || {};
    if (!this.spectating && !options.deliberate) return null;
    // Seats are fixed once the start has begun.
    if (this.started || this.starting) return null;

    const user = options.user || player.user;
    const userId = player.user && player.user.id;
    const wasHost = userId && userId === this.hostId;

    // Look up the spectator's view before the seat is touched. Everything from
    // removing the seat to adding the spectator entry below must run without
    // an await, or a reconnect landing in the gap finds neither role, takes a
    // fresh seat, and the user ends up seated and spectating at once.
    // Deliberate moves already waited for permission before the last-seat check.
    const omniscient = options.deliberate
      ? options.omniscient
      : await this.canSpectateOmnisciently(user);

    if (this.started || this.starting) return null;
    if (this.players[player.id] !== player) return null;

    // A seat opening breaks a running ready check or start countdown, the
    // same as leaving does. Without this the game could start one short.
    if (this.isReadyCheckActive || this.timers["pregameCountdown"]) {
      this.cancelReadyCheck([player]);
    }

    this.pastPregamePlayers[player.id] = this.pastPlayerInfo(player);
    this.dropPregameMember(player);
    this.broadcast("playerLeave", player.id);
    delete this.players[player.id];

    const sameSocket = player.socket === user.socket;
    if (player.socket && player.socket.clearListeners) {
      player.socket.clearListeners();
    }
    if (!sameSocket && player.socket && player.socket.terminate) {
      try {
        player.socket.terminate();
      } catch (e) {
        // The old page is already going away.
      }
    }

    // The spectator entry goes in before any await so a reconnect finds it.
    const spectator = this.addSpectator(user, omniscient);

    // Spectators must not hold a seat or count as in a game.
    if (userId) await redis.leaveGame(userId);

    if (wasHost) {
      if (this.players.length > 0) await this.reassignHost();
      else this._hostSeatVacated = true;
    }

    if (options.alert) {
      this.sendAlert(options.alert, undefined, undefined, ["info"]);
    }

    await this.sendSpectatorJoinHint(spectator);
    return spectator;
  }

  // Tells someone who just became a pregame spectator (joined to watch,
  // missed the ready check, or typed /spectate) how to sit down. Only they
  // see it. Skipped once the game has started or when a gate (ban, ranked or
  // competitive lock, leave penalty) would refuse the seat anyway. Sent once
  // per user until they take a seat or leave, so a refresh or reconnect does
  // not repeat it.
  async sendSpectatorJoinHint(spectator) {
    if (!spectator || !spectator.user || spectator.user.isBot) return;
    if (this.started || this.currentState != -1) return;
    // "/join" only reads well where spectating is a normal option.
    if (!this.spectating) return;

    // A guest whose device/network is already seated must not be invited back
    // to a seat.
    if (spectator.user.guest && (await this.hasConflictingSeat(spectator.user))) {
      return;
    }

    const reason = await this.seatBlockReason(spectator.user);
    if (reason) return;

    // The check above is async; the game may have started or they may have
    // taken a seat in the meantime.
    if (this.started || this.currentState != -1) return;
    if (this.spectators.indexOf(spectator) == -1) return;

    const userId = spectator.user.id;
    if (userId) {
      if (this.spectatorHintUserIds.has(userId)) return;
      this.spectatorHintUserIds.add(userId);
    }

    spectator.sendAlert(
      ":system: You are spectating. Type /join to take a seat at the table."
    );
  }

  // options.viaCommand: the request came from the /join chat command, so a
  // refusal is shown as a system message in chat instead of a pop-up.
  async takeSeat(spectator, options) {
    if (!spectator) return;
    options = options || {};

    const refuse = (target, reason) => {
      if (options.viaCommand) target.sendAlert(`:system: ${reason}`);
      else target.send("takeSeatFailed", reason);
    };

    if (this.started || this.starting || this.currentState != -1) {
      refuse(spectator, "You can only take a seat during pregame.");
      return;
    }

    if (this.spectators.indexOf(spectator) == -1) {
      refuse(spectator, "You are not spectating this game.");
      return;
    }

    const seatOutcome = { spectator, socket: spectator.socket };
    const player = await this.seatPlayer(spectator.user, false, seatOutcome);
    if (!player) {
      if (this.spectators.includes(spectator) && spectator.socket === seatOutcome.socket) {
        refuse(spectator, seatOutcome.refusal || "No open seats.");
      }
      return;
    }

    player.send("isSpectator", false);
    return player;
  }

  // Why a seated player may not move to spectators right now, or null.
  // Every reason is a full sentence ending in a period.
  async spectateFromSeatRefusal(player) {
    if (this.started || this.starting || this.currentState != -1) {
      return "You can only move to spectators during pregame.";
    }

    if (!this.players[player.id] || player.left) {
      return "You are not seated in this game.";
    }

    // The tutorial's one human must keep their seat.
    if (this.isTutorial()) {
      return "You cannot move to spectators during the tutorial.";
    }

    const refusal = await this.spectatorJoinRefusal(player.user);
    if (refusal) return /[.!?]$/.test(refusal) ? refusal : `${refusal}.`;

    return null;
  }

  // A seated pregame player gives up the seat and watches. Used by /spectate,
  // the "spectate" socket event and opening the game with ?spectate=true, so
  // all three cancel a running ready check, keep the only-player guard and
  // hand off host the same way.
  // options.viaCommand: refusals are shown as a system message in chat.
  //   Otherwise the client gets "spectateFailed" with the reason string.
  // options.user: a new connection for this seat (?spectate=true). On a
  //   refusal the player is reconnected on it and keeps the seat.
  // Returns the new spectator, or null when refused.
  async spectateFromSeat(player, options) {
    options = options || {};
    if (!player || player.spectator) return null;

    let reason = await this.spectateFromSeatRefusal(player);
    const omniscient =
      !reason &&
      (await this.canSpectateOmnisciently(options.user || player.user));

    // Anyone may have left during the lookup. Do not await again before
    // exchanging the seat for a spectator slot.
    if (!reason && (this.started || this.starting || this.currentState != -1))
      reason = "You can only move to spectators during pregame.";
    else if (!reason && (this.players[player.id] !== player || player.left))
      reason = "You are not seated in this game.";
    else if (!reason && this.players.length <= 1)
      reason =
        "You are the only player in this game, so you cannot move to spectators. Leave the game instead, or wait for another player to join.";
    if (reason) {
      if (options.user) {
        player = player.setUser(options.user);
        this.sendAllGameInfo(player);
        player.send("loaded");
      }
      if (options.viaCommand) player.sendAlert(`:system: ${reason}`);
      else player.send("spectateFailed", reason);
      return null;
    }

    // Giving up a seat breaks a running ready check or start countdown, the
    // same as leaving the lobby does.
    if (this.isReadyCheckActive || this.timers["pregameCountdown"]) {
      this.cancelReadyCheck([player]);
    }

    return this.movePlayerToSpectator(player, {
      user: options.user,
      alert: `${player.name} is now spectating.`,
      deliberate: true,
      omniscient,
    });
  }

  joinMutexLock() {
    return new Promise((res, rej) => {
      if (!this.joinMutex) {
        this.joinMutex = true;
        res();
      } else {
        var count = 0;
        var lockInt = setInterval(() => {
          if (!this.joinMutex) {
            this.joinMutex = true;
            clearInterval(lockInt);
            res();
          } else {
            count++;

            if (count == 100) rej();
          }
        }, 100);
      }
    });
  }

  joinMutexUnlock() {
    this.joinMutex = false;
  }

  async userLeave(userId) {
    const player = this.findJoinedPlayer({ id: userId }, false);

    if (this.isTutorial() && userId === this.hostId) {
      await this.cancel();
      return;
    }

    if (!player && userId != this.hostId) return;
    else if (!player) {
      await redis.leaveGame(userId, this.id);

      if (this.players.length == 0) {
        await this.cancel();
      }

      return;
    }
    this.announcePlayerLeave(player);
    await this.playerLeave(player);
  }

  announcePlayerLeave(player) {
    if (player.spectator) return;

    // Everyone hears that a living player left. A dead player's departure is
    // only news while their participation still matters (a graveyard game),
    // but when it is, it is still news to the whole game, not just the dead.
    if (
      player.alive ||
      (this.graveyardParticipation == true && player.exorcised === false) ||
      (this.type === "Mafia" && player.requiresGraveyardParticipation())
    ) {
      this.sendAlert(`${player.name} has left.`, undefined, undefined, ["info"]);
    }
  }

  async playerLeave(player) {
    // The tutorial's human leaving (in-game Leave, or the tutorial box's
    // "Back to Play") closes the whole game, so nothing keeps them in-game.
    if (this.isTutorialHuman(player)) {
      await this.cancel();
      return;
    }
    // Leave removes push subscriptions; disconnect alone does not. Use the
    // connection account because a Disguiser swap can move it to another seat.
    const userId = player.connectionAccountId;
    if (userId) {
      pushNotifications.unregisterUser(userId);
    }

    // player.leaveReason: why the server removed them, shown on their page.
    const reason = player.leaveReason;
    const socket = player.socket;
    player.stopTyping();
    player.left = true;
    const watcher = this.spectators.find((spectator) => spectator.exorcisedPlayer === player);
    if (watcher) this.removeSpectator(watcher);
    this.dropChatMember(this.postgame, player);

    this.kudosVoterLeft(player);
    const releaseConnection = async () => {
      try {
        if (userId) await redis.leaveGame(userId, this.id);
      } finally {
        socket.send("left", reason ? { reason } : undefined);
        // Let "left" flush before closing the captured socket; the disguise may
        // be undone before this callback runs.
        setTimeout(() => {
          try {
            socket.terminate();
          } catch (e) {
            // Socket may already be closed by the client navigating away.
          }
        }, 100);
      }
    };

    if (!this.started && this.players[player.id]) {
      this.cancelReadyCheck();
      this.pregame.leave(player);
      this.broadcast("playerLeave", player.id);

      const wasHost = player.user.id === this.hostId;

      delete this.players[player.id];
      this.playersGone[player.user.id] = this.createPlayerGoneObj(player);
      await releaseConnection();

      if (this.players.length == 0) {
        await this.cancel();
        return;
      }

      // Reassign host if the current host left during pregame
      if (wasHost) {
        await this.reassignHost();
      }
    } else {
      if (this.started && !this.finished && (player.alive || (this.graveyardParticipation == true && !player.exorcised) || (this.type == "Mafia" && player.requiresGraveyardParticipation()))) {
        this.broadcast("audio", "veg");
        const wasCompetitive = this.competitive;
        this.makeUnranked();
        this.makeUncompetitive();

        if (this.breakIntegrity(player)) {
          if (wasCompetitive) this.queueIntegrityRefund();
          if (!player.isBot) {
            this.penalizePlayerForLeaving(userId);
          }
        } else {
          this.noteIntegrityResponsible(player);
        }

        await this.settleIntegrityBreak();
      }

      // Release even the last player, whose path starts postgame cleanup and
      // returns before that asynchronous work finishes.
      await releaseConnection();
      if (!this.postgameOver && this.players[player.id]) {
        var remainingPlayer = false;

        for (let player of this.players) {
          if (!player.left) {
            remainingPlayer = true;
            break;
          }
        }

        if (!remainingPlayer) {
          await this.onAllPlayersLeft();
          return;
        }
      }
    }
  }

  async onAllPlayersLeft() {
    if (!this.finished) this.immediateEnd();
    else if (!this.postgameOver) this.endPostgame();
  }

  async vegPlayer(player) {
    if (player.hasEffect("Unveggable")) return;
    if (player.left) return;
    this.broadcast("audio", "veg");
    const wasCompetitive = this.competitive;
    this.makeUnranked();
    this.makeUncompetitive();

    // Apply veg immediately so the player is marked dead/exorcised before
    // any win checks. Queued veg actions can be skipped in delay-action
    // states (e.g. Night) if the game ends before the queue is processed.
    player.kill("veg", player);
    this.exorcisePlayer(player);

    if (this.breakIntegrity(player)) {
      if (wasCompetitive) this.queueIntegrityRefund();
      if (!player.isBot) {
        const userId = player.userId || player.user.id;
        this.penalizePlayerForLeaving(userId);
      }
    } else {
      // Vegging in the same batch that broke the game: still responsible, so
      // still not refunded.
      this.noteIntegrityResponsible(player);
    }

    await this.settleIntegrityBreak();
  }

  exorcisePlayer(player) {
    if (player.exorcised) return;
    player.stopTyping();
    player.exorcised = true;
    this.events.emit("exorcise", player);
    this.exorciseQueue.enqueue({ player, exorcised: true });
    this.spectatorLimit = this.spectatorLimit + 1;
    player.socket.clearListeners();
    this.addSpectator(player.user, false, player);
  }

  // Returns if the integrity of the game was broken for the first time or not
  breakIntegrity(player) {
    const hadIntegrity = this.hasIntegrity;
    this.hasIntegrity = false;

    if (hadIntegrity) {
      this.queueAlert("The game is now safe to leave without penalty.");

      // Responsibility lasts for this batch of actions only. When a vote times
      // out without a majority, Meeting.finish() vegs every non-voter in one
      // synchronous loop: those players broke the game together. Anything
      // afterwards — a leave later in the same phase as much as in a later one
      // — is someone declining to play out an unranked game, and is refunded.
      this.integrityBreakOpen = true;
    }

    this.noteIntegrityResponsible(player);

    return hadIntegrity;
  }

  // Records an account that took part in breaking the game's integrity. Only
  // the players acting in the batch that broke it are responsible; a later veg
  // or leave, even in the same phase, leaves the heart with the player.
  noteIntegrityResponsible(player) {
    if (!this.integrityBreakOpen) return;
    if (this.heartsRefundedOnIntegrityBreak) return;

    const userId = accountIdOf(player);
    if (userId) this.integrityBreakUserIds.add(userId);
  }

  // The refund is owed as soon as integrity breaks, but it is paid when the
  // phase ends: paying immediately refunded the rest of a mass veg.
  queueIntegrityRefund() {
    if (!this.heartsChargedAtStart) return;
    if (this.integrityRefundPending || this.heartsRefundedOnIntegrityBreak)
      return;

    this.integrityRefundPending = true;
  }

  // A caller that runs several actions as one batch holds responsibility open
  // across them: Meeting.finish() vegs every non-voter in one loop.
  beginIntegrityBreakBatch() {
    this.integrityBatchHeld++;
  }

  // Releases the batch. The last release ends responsibility and pays.
  endIntegrityBreakBatch() {
    if (this.integrityBatchHeld > 0) this.integrityBatchHeld--;

    if (this.integrityBatchHeld > 0) return Promise.resolve();
    if (!this.integrityBreakOpen && !this.integrityRefundPending)
      return Promise.resolve();

    this.integrityBreakOpen = false;

    return this.flushIntegrityRefund().catch((e) =>
      logger.warn(`flushIntegrityRefund failed for game ${this.id}: ${e.message}`)
    );
  }

  // Called at the end of a single action: closes the batch unless a caller is
  // holding it open, so a lone veg or leave pays straight away and a later
  // action in the same phase can never join it.
  settleIntegrityBreak() {
    if (!this.integrityBreakOpen || this.integrityBatchHeld > 0)
      return Promise.resolve();

    return this.endIntegrityBreakBatch();
  }

  // Paying twice would be a money bug, so an in-flight payment is shared rather
  // than started again — callers can await it and see the writes settle.
  flushIntegrityRefund() {
    if (!this.integrityRefundPromise) {
      if (!this.integrityRefundPending) return Promise.resolve();

      this.integrityRefundPending = false;
      this.integrityRefundPromise = this.refundHeartsForIntegrityBreak();
    }

    return this.integrityRefundPromise;
  }

  async refundHeartsForIntegrityBreak() {
    if (!this.heartsChargedAtStart) return;
    if (this.heartsRefundedOnIntegrityBreak) return;

    this.heartsRefundedOnIntegrityBreak = true;

    // Pay back everyone who was charged at start. Walking the seats instead
    // skipped players who had died and left before the break: they paid in full
    // and are no longer seated, so they were left a heart short silently.

    if (!this.heartsRefundedUserIds) this.heartsRefundedUserIds = new Set();

    for (const userId of refundTargets({
      charged: this.heartsCharged,
      excludedUserIds: this.integrityBreakUserIds,
      refunded: this.heartsRefundedUserIds,
    })) {
      this.heartsRefundedUserIds.add(userId);
      await models.User.updateOne(
        { id: userId },
        { $inc: { goldHearts: 1 } }
      ).exec();
      await redis.cacheUserInfo(userId, true);
    }
  }

  // Only competitive games without test bots cost a gold heart.
  async chargeHeartsAtStart() {
    if (!this.competitive) return;
    if (this.hasTestBots()) return;
    const charged = { userIds: [] };
    for (let player of this.players) {
      if (player.isBot) continue;
      const userId = player.userId || player.user.id;
      await models.User.updateOne(
        { id: userId },
        { $inc: { goldHearts: -1 } }
      ).exec();
      await redis.cacheUserInfo(userId, true);
      charged.userIds.push(userId);
    }
    this.heartsCharged = charged;
    this.heartsChargedAtStart = true;
  }

  // Bot games don't cost hearts. Hearts are charged at start, so if a test
  // bot turns up after that (or the start charge ran anyway), give every
  // charged player their heart back, leavers included. Safe to call often.
  async refundHeartsForBotGame() {
    if (!this.heartsChargedAtStart || !this.heartsCharged) return;
    if (!this.hasTestBots()) return;
    const { userIds } = this.heartsCharged;
    for (const userId of userIds) {
      if (this.heartsRefundedUserIds.has(userId)) continue;
      this.heartsRefundedUserIds.add(userId);
      await models.User.updateOne(
        { id: userId },
        { $inc: { goldHearts: 1 } }
      ).exec();
      await redis.cacheUserInfo(userId, true);
    }
  }

  makeUnranked() {
    const wasRanked = this.ranked;
    this.ranked = false;

    if (wasRanked) {
      this.queueAlert("The game is now unranked.");
      this.broadcastOptions();
    }
  }

  makeUncompetitive() {
    const wasCompetitive = this.competitive;
    this.competitive = false;

    if (wasCompetitive) {
      this.queueAlert("The game is now unranked.");
      this.broadcastOptions();
    }
  }

  createPlayerGoneObj(player) {
    this.spectatorsOld.push(player);
    return {
      id: player.id,
      userId: player.user.id,
      name: player.name,
      guest: player.isBot ? undefined : player.user.guest ? true : undefined,
      avatar: player.user.avatar,
      emojis: player.user.emojis,
      textColor: player.user.textColor,
      nameColor: player.user.nameColor,
      customEmotes: player.user.customEmotes,
      alive: player.alive,
      left: true,
      playerListPosition: this.players.indexOf(player),
      joinTime: player.joinTime, // Preserve join time for host reassignment
    };
  }

  removeSpectator(spectator, options) {
    options = options || {};
    const index = this.spectators.indexOf(spectator);
    if (index == -1) return;

    if (spectator.reconnectTimer) {
      clearTimeout(spectator.reconnectTimer);
      spectator.reconnectTimer = null;
    }

    spectator.stopTyping();
    this.spectators.splice(index, 1);
    this.dropPregameMember(spectator);
    this.dropChatMember(this.spectatorMeeting, spectator);
    this.dropChatMember(this.postgame, spectator);

    if (options.forget !== false && spectator.user && spectator.user.id) {
      this.pregameSpectatorUserIds.delete(spectator.user.id);
      this.spectatorHintUserIds.delete(spectator.user.id);
    }

    this.broadcast("spectatorCount", this.spectators.length);
    redis.setSpectatorCount(this.id, this.spectators.length);
    this.broadcastSpectators();
  }

  dropChatMember(meeting, player) {
    if (meeting?.members[player.id]?.player !== player) return;
    // Keep the shared transcript; only remove the departing chat member.
    delete meeting.members[player.id];
    for (const member of meeting.getPlayers()) member.sendMeetingMembers(meeting);
  }

  async kickPlayer(player, permanent) {
    if (this.started) return;

    if (permanent) this.banned[player.user.id] = true;

    await this.playerLeave(player);
  }

  kickSpectator(spectator, permanent) {
    if (permanent && spectator.user.id) this.banned[spectator.user.id] = true;

    spectator.leaveGame();
  }

  async reassignHost() {
    // Find the player who has been in the game the longest (earliest joinTime)
    let nextHost = null;
    let earliestJoinTime = Infinity;

    for (let player of this.players) {
      if (player.joinTime < earliestJoinTime) {
        earliestJoinTime = player.joinTime;
        nextHost = player;
      }
    }

    if (nextHost) {
      const oldHostId = this.hostId;
      this.hostId = nextHost.user.id;

      // Update host in Redis
      await redis.setGameHost(this.id, this.hostId);

      // Notify all players of the host change
      this.sendAlert(`${nextHost.name} is now hosting.`, undefined, undefined, [
        "info",
      ]);

      // Broadcast updated host info to all players
      this.broadcast("hostId", this.hostId);

      logger.info(
        `Game ${this.id}: Host reassigned from ${oldHostId} to ${this.hostId}`
      );

      return true;
    }

    return false;
  }

  alivePlayers() {
    return this.players.filter((p) => p.alive);
  }

  // Alive players who have not been sent to the safehouse.
  playersInPlay() {
    return this.players.filter((p) => p.alive && !p.housed);
  }

  getSafehouseQuota() {
    const quota = Number(this.getGameSetting("Safehouse"));
    if (!quota || quota < 0) return 0;
    return quota;
  }

  deadPlayers() {
    return this.players.filter((p) => !p.alive);
  }

  getAllPlayerInfo(recipient) {
    var allPlayerInfo = {};

    for (let player of this.players)
      allPlayerInfo[player.id] = player.getPlayerInfo(recipient);

    for (let userId in this.playersGone) {
      let player = this.playersGone[userId];
      allPlayerInfo[player.id] = player;
    }

    // Their pregame messages still carry the old player id. Listed as left so
    // no player list shows them.
    for (let playerId in this.pastPregamePlayers) {
      if (!allPlayerInfo[playerId])
        allPlayerInfo[playerId] = this.pastPregamePlayers[playerId];
    }

    for (let playerInfo of this.beforeAnonPlayerInfo) {
      allPlayerInfo[playerInfo.id] = playerInfo;
    }
    /*
    for (let spectator of this.spectators)
      allPlayerInfo[spectator.id] = spectator.getPlayerInfo(recipient);
    */

    return allPlayerInfo;
  }

    getAllSpectatorInfo(recipient) {
    var allPlayerInfo = {};

    for (let player of this.spectators){
      allPlayerInfo[player.id] = player.getPlayerInfo(recipient);
    }

    for (let player2 of this.spectatorsOld){
      allPlayerInfo[player2.id] = player2.getPlayerInfo(recipient);
    }

    // Old entries stay so chat can still name past spectators. "watching" is
    // always a boolean: true for who is spectating right now (the pregame
    // spectators list), false for past spectators.
    const current = new Set(this.spectators.map((player) => player.id));
    for (let id in allPlayerInfo) {
      allPlayerInfo[id].watching = current.has(id);
    }

    return allPlayerInfo;
  }

  // Who may see who is spectating. Everyone in pregame. Once the game has
  // started, only spectators (players see just the count), until it ends.
  canSeeSpectatorList(recipient) {
    if (!this.started || this.finished) return true;
    return !!(recipient && recipient.spectator);
  }

  // The spectators payload for one recipient. A player in a started game
  // gets only the spectators who spoke in pregame, so that chat can still
  // name them, each with "watching": false, so they never learn who is
  // watching now.
  getSpectatorInfoFor(recipient) {
    const all = this.getAllSpectatorInfo(recipient);
    if (this.canSeeSpectatorList(recipient)) return all;

    const spoke = new Set();
    const pregameMessages = (this.pregame && this.pregame.messages) || [];
    for (let message of pregameMessages)
      if (message && message.sender && message.sender.spectator)
        spoke.add(message.sender.id);

    const limited = {};
    for (let id of spoke) {
      if (!all[id]) continue;
      limited[id] = { ...all[id], watching: false };
    }
    return limited;
  }

  // Sends the spectators list to everyone allowed to see it.
  broadcastSpectators() {
    if (this.canSeeSpectatorList(null)) {
      this.broadcast("spectators", this.getAllSpectatorInfo());
      return;
    }
    const all = this.getAllSpectatorInfo();
    for (let spectator of this.spectators) spectator.send("spectators", all);
  }

  getOptionsPayload() {
    return {
      lobby: this.lobby,
      private: this.private,
      ranked: this.ranked,
      competitive: this.competitive,
      spectating: this.spectating,
      guests: this.guests,
      stateLengths: this.stateLengths,
      gameTypeOptions: this.getGameTypeOptions(),
      anonymousGame: this.anonymousGame,
      anonymousDeck: this.anonymousDeck,
      graveyardParticipation: this.graveyardParticipation,
      lobbyName: this.lobbyName,
      lobbyNameCustom: this.lobbyNameCustom,
      originalRanked: this.originalRanked,
      originalCompetitive: this.originalCompetitive,
      readyCheck: this.readyCheck,
      noVeg: this.noVeg,
      pregameExtensionsLeft: this.getPregameExtensionsLeft(),
    };
  }

  /**
   * A participant rehosted this (finished) game. Invite everyone still here,
   * players and spectators, except the person who rehosted it. Kept on the game
   * so a reconnecting client still gets the invite.
   */
  announceRehost({ gameId, hostId = null, hostName = null, setup = null } = {}) {
    if (!this.finished || !gameId || gameId === this.id) return false;

    this.rehostInfo = { gameId, hostId, hostName, setup };

    for (let player of this.players) {
      if (player.left || this.isRehoster(player)) continue;
      player.send("rehosted", this.rehostInfo);
    }

    for (let spectator of this.spectators) {
      if (this.isRehoster(spectator)) continue;
      spectator.send("rehosted", this.rehostInfo);
    }

    return true;
  }

  isRehoster(participant) {
    if (!this.rehostInfo || !this.rehostInfo.hostId) return false;

    // Anonymous players keep their real id in originalProfile.
    const userId =
      (participant.user && participant.user.id) ||
      (participant.originalProfile && participant.originalProfile.userId);
    return userId === this.rehostInfo.hostId;
  }

  broadcastOptions() {
    this.broadcast("options", this.getOptionsPayload());
  }

  setGraveyardParticipation(value) {
    if (this.graveyardParticipation === value) return;
    this.graveyardParticipation = value;
    this.broadcastOptions();
  }

  sendAllGameInfo(player) {
    player.sendSelf();
    player.send("players", this.getAllPlayerInfo(player));
    player.send("options", this.getOptionsPayload());
    player.sendHistory();
    player.sendStateInfo();
    player.send("stateEvents", Object.keys(this.stateEvents));
    player.sendSelfWill();
    player.send("setup", this.getSetupInfo());
    player.send("emojis", this.emojis);
    player.send("isStarted", this.started);
    if (this.rehostInfo && !this.isRehoster(player))
      player.send("rehosted", this.rehostInfo);
    player.send("spectatorCount", this.spectators.length);
    player.send("spectators", this.getSpectatorInfoFor(player));

    if (!player.user.playedGame && !player.isBot) player.send("firstGame");

    if (player.user.dev && !player.isBot) player.send("dev");

    if (this.kudosVote)
      player.send("kudos", this.kudosVote.stateFor(player.id));

    if (this.isReadyCheckActive && !player.spectator) {
      const endTime = Date.now() + this.getTimeLeft("pregameCountdown");
      player.send("readyCheck init", this.readyCheckInitPayload(endTime));
    }

    this.resendTimers(player);
  }

  sendPlayerJoin(newPlayer) {
    for (let player of this.players) {
      if (player != newPlayer)
        player.send("playerJoin", newPlayer.getPlayerInfo(player));
    }

    for (let spectator of this.spectators) {
      spectator.send("playerJoin", newPlayer.getPlayerInfo(spectator));
    }
    this.sendAlert(`${newPlayer.name} has joined.`, undefined, undefined, [
      "info",
    ]);
    if (newPlayer.user && newPlayer.user.Protips == false) {
      let allTips = protips[this.type].filter((p) => p);
      for (let tip of protips["Any"]) {
        allTips.push(tip);
      }
      //allTips = allTips.push(protips["Any"]);
      newPlayer.sendAlert(
        `Protip: ${Random.randArrayVal(allTips)}`,
        undefined,
        { color: " #cc57f7" }
      );
    }
  }

  sendStateEventMessages() {
    for (let stateEvent in this.stateEvents) {
      var message = this.stateEventMessages(stateEvent);

      if (this.stateEvents[stateEvent] && message) this.queueAlert(message);
    }
  }

  checkGameStart() {
    if (this.players.length == this.setup.total) {
      if (!this.isTest) {
        if (this.readyCheck) this.startReadyCheck();
        else this.startPregameCountdown();
      } else this.start();
    }
  }

  /**
   * Out-of-band nudge for players who are not looking at the page. Fire-and-forget:
   * a push failing must never hold up or break a game state transition.
   */
  pushToPlayers(payload) {
    try {
      const userIds = this.players
        .filter((player) => player.user && !player.isBot && !player.user.guestId)
        .map((player) => player.user.id);

      if (userIds.length === 0) return;

      pushNotifications
        .notifyUsers(userIds, {
          ...payload,
          gameId: this.id,
          url: `${process.env.BASE_URL || ""}/game/${this.id}`,
          tag: `game-${this.id}`,
        })
        .catch((e) => logger.error(e));
    } catch (e) {
      logger.error(e);
    }
  }

  /**
   * Nudge every player who still owes an action to a meeting that will veg them,
   * once per player per kicks window. Called from checkVeg(), i.e. on the one
   * path into kicks -- there is no timer or poll behind it.
   *
   * Not awaited: checkVeg() has already moved the game into kicks, and a push
   * must neither hold that up nor be able to break it. kicksReminder.notify
   * records the dedupe markers before sending, logs a structured summary, and
   * never rejects.
   */
  pushKicksReminder() {
    kicksReminder.notify(this, this.kicksReminderSent);
  }

  readyCheckInitPayload(endTime) {
    return readyCheckFields(
      endTime,
      Date.now(),
      Object.keys(this.readyPlayers || {})
    );
  }

  startReadyCheck() {
    this.isReadyCheckActive = true;
    this.readyPlayers = {};

    this.pushToPlayers({
      kind: "ready-check",
      title: "Your game is ready!",
      body: this.spectating
        ? "Ready up now or you will be moved to spectators."
        : "Ready up now or you will be removed from the game.",
    });

    const endTime = Date.now() + this.readyCountdownLength;
    const readyPayload = this.readyCheckInitPayload(endTime);
    for (let player of this.players) player.send("readyCheck init", readyPayload);

    this.createTimer("pregameCountdown", this.readyCountdownLength, () =>
      this.failReadyCheck()
    );
    this.sendAlert("Game filled, @everyone please ready up to start the game.");
  }

  cancelReadyCheck(exclude) {
    this.clearTimer("pregameCountdown");
    this.isReadyCheckActive = false;
    this.readyPlayers = {};
    this.sendReadyCheckCancel(exclude);
  }

  // Moved players must not receive cancel: that event stops their bell.
  sendReadyCheckCancel(exclude) {
    const skip = new Set(exclude || []);

    for (let player of this.players) {
      if (!skip.has(player)) player.send("readyCheck cancel", {});
    }

    for (let spectator of this.spectators) {
      if (!skip.has(spectator)) spectator.send("readyCheck cancel", {});
    }
  }

  playerReady(player) {
    if (!this.isReadyCheckActive) return;
    if (this.readyPlayers[player.id]) return;

    this.readyPlayers[player.id] = true;

    this.sendAlert(`${player.name} is ready.`, undefined, undefined, ["info"]);
    this.broadcast("readyCheck update", { playerId: player.id });
    this.checkAllPlayersReady();
  }

  checkAllPlayersReady() {
    if (!this.isReadyCheckActive) return;

    for (let player of this.players) {
      if (!this.readyPlayers[player.id]) return;
    }

    this.isReadyCheckActive = false;
    this.startPregameCountdown();
    this.sendAlert("Everyone is ready, starting the game!");
  }

  async failReadyCheck() {
    const unready = [];
    for (let player of this.players) {
      if (!this.readyPlayers[player.id]) unready.push(player);
    }

    // Clear before moving so sendAllGameInfo does not send a fresh init
    // (that would stop the failed player's bell).
    this.clearTimer("pregameCountdown");
    this.isReadyCheckActive = false;
    this.readyPlayers = {};

    const moved = [];
    for (let player of unready) {
      // With spectating off, everyone (staff included) is removed like a
      // pregame leave (no penalty) so the seat is free and they can rejoin.
      // Staff can still choose to spectate such a game themselves.
      if (!this.spectating) {
        await this.removeUnreadyPlayer(player);
        continue;
      }

      const spectator = await this.movePlayerToSpectator(player, {
        alert: `${player.name} was moved to spectators for not readying.`,
      });
      if (spectator) moved.push(spectator);
      // Not moved (spectating was turned off meanwhile, or the seat changed):
      // never leave an unready player seated.
      else if (this.players[player.id] && !player.left)
        await this.removeUnreadyPlayer(player);
    }

    this.sendReadyCheckCancel(moved);

    for (let spectator of moved) spectator.send("readyCheck failed", {});

    if (this.players.length == 0) await this.cancel();
  }

  async removeUnreadyPlayer(player) {
    const userId = player.user && player.user.id;
    this.forgetPregameSpectator(userId);

    this.sendAlert(
      `${player.name} was removed from the game for not readying.`,
      undefined,
      undefined,
      ["info"]
    );
    // Sent with the one "left" event, so the page leaves, clears its in-game
    // banner, then shows why. It rides on the player because game types
    // override playerLeave(player) without extra arguments.
    player.leaveReason =
      "You were removed from the game for not readying in time. You can rejoin from the lobby.";
    await this.playerLeave(player);
  }

  startPregameCountdown() {
    this.clearTimer("pregameCountdown");
    this.broadcast("readyCheck success", {}); 

    // With a ready check the players have just tapped "ready", so they are already
    // looking at the page and startReadyCheck did the nudging.
    if (!this.readyCheck) {
      this.pushToPlayers({
        kind: "game-starting",
        title: "Your game is starting!",
        body: `${this.setup?.name || "Your game"} is about to begin.`,
      });
    }
    
    this.createTimer("pregameCountdown", this.pregameCountdownLength, () =>
      this.start()
    );
  }

  tableIsFull() {
    return !!this.setup && this.players.length >= this.setup.total;
  }

  // start() found fewer players than the setup needs. Back to pregame with
  // the seat open: hearts charged for this start are returned, the ready
  // check is cleared and pregame spectators can talk in Pregame again.
  async abortStart() {
    logger.warn(
      `Game ${this.id}: start cancelled with ${this.players.length} of ${
        this.setup && this.setup.total
      } players.`
    );
    this.starting = false;
    this.startTime = null;
    await this.refundHeartsChargedAtStart();
    redis.setGameStatus(this.id, "Open");

    this.clearTimer("pregameCountdown");
    this.isReadyCheckActive = false;
    this.readyPlayers = {};
    this.sendReadyCheckCancel();

    if (this.pregame) {
      for (let spectator of this.spectators) {
        if (this.pregame.members[spectator.id]) continue;
        this.pregame.join(spectator);
        spectator.sendMeetings();
      }
    }

    this.sendAlert(
      "A seat opened before the game could start, so the start was cancelled. The game will start when the table is full again."
    );
  }

  // Undoes chargeHeartsAtStart for a start that did not happen.
  async refundHeartsChargedAtStart() {
    if (!this.heartsChargedAtStart || !this.heartsCharged) return;
    const { userIds } = this.heartsCharged;
    this.heartsCharged = null;
    this.heartsChargedAtStart = false;
    for (const userId of userIds) {
      if (this.heartsRefundedUserIds.has(userId)) continue;
      await models.User.updateOne(
        { id: userId },
        { $inc: { goldHearts: 1 } }
      ).exec();
      await redis.cacheUserInfo(userId, true);
    }
    this.heartsRefundedUserIds = new Set();
  }

  async start() {
    if (this.started || this.starting) return;

    // Roles are only ever assigned to a full table.
    if (!this.tableIsFull()) {
      await this.abortStart();
      return;
    }
    this.starting = true;
    if (this.competitive && !this.isTest) {
      let round;
      try {
        round = await this.getBoundCompetitiveRound();
      } catch (err) {
        logger.error(err);
        await this.abortStart();
        return;
      }
      if (!this.tableIsFull() || !isRoundPlayable(round)) {
        await this.abortStart();
        if (!isRoundPlayable(round)) this.sendAlert("This competitive round is no longer open.");
        return;
      }
    }

    // Pregame spectators stop being members of Pregame. makeMeetings keeps
    // them in the spectator meeting.
    this.removePregameSpectators();

    // Subscriptions are deliberately *not* dropped here: they now cover the
    // whole game, not just the wait for it to fill, because pushes also go out
    // when a game enters kicks (pushKicksReminder). They are dropped when the
    // player leaves (playerLeave) or when the client unsubscribes.

    // Set game in progress in redis db
    redis.setGameStatus(this.id, "In Progress");

    // Record start time
    this.startTime = Date.now();
    this.clearTimer("pregameWait");

    // Charge competitive hearts at game start so players cannot queue extra games before deduction.
    if (this.ranked || this.competitive) {
      await this.chargeHeartsAtStart();

      // Capture stock/shareholders snapshot for dividends
      this.shareholderSnapshots = {};
      this.familyShareholderSnapshots = {};
      this.playerToFamilyMap = {};
      try {
        const playerIds = this.players.filter(p => !p.isBot).map(p => p.userId || p.user.id);
        
        // Find all active stocks for these players
        const stocks = await models.PlayerStock.find({ userId: { $in: playerIds }, isIpoed: true }).lean().exec();
        const ipoedUserIds = stocks.map(s => s.userId);
        
        if (ipoedUserIds.length > 0) {
          const holders = await models.Shareholder.find({ subjectId: { $in: ipoedUserIds }, sharesOwned: { $gt: 0 } }).lean().exec();
          
          for (const stock of stocks) {
            const stockHolders = holders.filter(h => h.subjectId === stock.userId);
            this.shareholderSnapshots[stock.userId] = {
              shareSupply: stock.shareSupply,
              holders: stockHolders.map(h => ({
                holderId: h.holderId,
                sharesOwned: h.sharesOwned
              }))
            };
          }
        }

        // Family ETF Snapshotting
        const users = await models.User.find({ id: { $in: playerIds } }).select("_id id").lean().exec();
        const userIdToObjectIdMap = {};
        const objectIds = [];
        for (const u of users) {
          userIdToObjectIdMap[u.id] = u._id;
          objectIds.push(u._id);
        }

        if (objectIds.length > 0) {
          const inFamilies = await models.InFamily.find({ user: { $in: objectIds } }).populate("family").lean().exec();
          const playerIdToFamilyIdMap = {};
          const familyIds = [];
          
          for (const inf of inFamilies) {
            if (inf.family && inf.family.id) {
              const matchingUser = users.find(u => u._id.toString() === inf.user.toString());
              if (matchingUser) {
                playerIdToFamilyIdMap[matchingUser.id] = inf.family.id;
                familyIds.push(inf.family.id);
              }
            }
          }

          if (familyIds.length > 0) {
            const familyStocks = await models.FamilyStock.find({ familyId: { $in: familyIds }, isIpoed: true }).lean().exec();
            const ipoedFamilyIds = familyStocks.map(fs => fs.familyId);

            if (ipoedFamilyIds.length > 0) {
              const familyHolders = await models.FamilyShareholder.find({ familyId: { $in: ipoedFamilyIds }, sharesOwned: { $gt: 0 } }).lean().exec();

              for (const fs of familyStocks) {
                const stockHolders = familyHolders.filter(h => h.familyId === fs.familyId);
                this.familyShareholderSnapshots[fs.familyId] = {
                  shareSupply: fs.shareSupply,
                  holders: stockHolders.map(h => ({
                    holderId: h.holderId,
                    sharesOwned: h.sharesOwned
                  }))
                };
              }
              this.playerToFamilyMap = playerIdToFamilyIdMap;
            }
          }
        }
      } catch (err) {
        logger.error(`Error snapshotting shareholders: ${err.message}`);
      }
    }

    // Someone may have left during the waits above. Never deal roles to a
    // short table: go back to pregame instead.
    if (!this.tableIsFull()) {
      await this.abortStart();
      return;
    }

    // Tell clients the game started, assign roles, and move to the next state
    devControls.withDevSeed(this, () => this.assignRoles());
    this.captureStartingFactions();
    this.started = true;
    this.starting = false;
    gameEventLog.server(this, "start", { roles: this.originalRoles, seed: this.devControls.seed });
    this.broadcast("start");
    this.broadcastOptions();
    this.events.emit("start");

    // Got to initial state
    this.calculateStateOffset();
    this.gotoNextState();
  }

  generateClosedRoleset() {
    if (this.setup.useRoleGroups) {
      return this.generateClosedRolesetUsingRoleGroups();
    }

    var roleset = {};
    var rolesByAlignment = {};
    this.banishedRoles = [];
    this.PossibleRoles = [];
    this.PossibleEvents = [];
    this.CurrentEvents = [];
    this.BanishedEvents = [];

    for (let role in this.setup.roles[0]) {
      let roleName = role.split(":")[0];
      let isBanished =
        role.split(":")[1] &&
        role.split(":")[1].toLowerCase().includes("banished");
      let isEvent = this.getRoleAlignment(roleName) == "Event";
      const roleFromRoleData = roleData[this.type][roleName];
      if (!roleFromRoleData) {
        this.sendAlert(
          `Failed to start game with invalid role: ${roleName}. We would appreciate if you can make a bug report.`
        );
        return;
      }

      let alignment = roleFromRoleData.alignment;
      if (!isEvent) {
        this.PossibleRoles.push(role);
      }
      if (!isBanished && !isEvent) {
        if (!rolesByAlignment[alignment]) rolesByAlignment[alignment] = [];

        for (let i = 0; i < this.setup.roles[0][role]; i++)
          rolesByAlignment[alignment].push(role);
      } else {
        if (!isEvent) {
          this.banishedRoles.push(role);
        } else if (!isBanished) {
          this.PossibleEvents.push(role);
        } else {
          this.BanishedEvents.push(role);
        }
      }
    }

    for (let alignment in rolesByAlignment) {
      for (let i = 0; i < this.setup.count[alignment]; i++) {
        let role = Random.randArrayVal(rolesByAlignment[alignment]);

        if (this.setup.unique && this.setup.uniqueWithoutModifier) {
          rolesByAlignment[alignment] = rolesByAlignment[alignment].filter(
            (_role) => _role.split(":")[0] != role.split(":")[0]
          );
        } else if (this.setup.unique && !this.setup.uniqueWithoutModifier) {
          rolesByAlignment[alignment] = rolesByAlignment[alignment].filter(
            (_role) => _role != role
          );
        }

        if (roleset[role] == null) roleset[role] = 0;

        roleset[role]++;
      }
    }
    this.CurrentEvents = this.PossibleEvents.filter((e) => e);
    return roleset;
  }

  generateClosedRolesetUsingRoleGroups() {
    let finalRoleset = {};
    this.banishedRoles = [];
    this.PossibleRoles = [];
    this.PossibleEvents = [];
    this.CurrentEvents = [];
    this.BanishedEvents = [];

    for (let i in this.setup.roles) {
      let size = this.setup.roleGroupSizes[i];
      let roleset = this.setup.roles[i];

      // has common logic with generatedClosedRoleset, can be refactored in future
      let rolesetArray = [];
      for (let role in roleset) {
        let isBanished =
          role.split(":")[1] &&
          role.split(":")[1].toLowerCase().includes("banished");
        let isEvent = this.getRoleAlignment(role.split(":")[0]) == "Event";
        if (!isEvent) {
          this.PossibleRoles.push(role);
        }
        if (!isBanished && !isEvent) {
          for (let i = 0; i < roleset[role]; i++) {
            rolesetArray.push(role);
          }
        } else {
          if (!isEvent) {
            this.banishedRoles.push(role);
          } else if (!isBanished) {
            this.PossibleEvents.push(role);
          } else {
            this.BanishedEvents.push(role);
          }
        }
      }

      for (let i = 0; i < size; i++) {
        let role = Random.randArrayVal(rolesetArray);

        if (this.setup.unique && this.setup.uniqueWithoutModifier) {
          rolesetArray = rolesetArray.filter(
            (_role) => _role.split(":")[0] != role.split(":")[0]
          );
        } else if (this.setup.unique && !this.setup.uniqueWithoutModifier) {
          rolesetArray = rolesetArray.filter((_role) => _role != role);
        }

        if (finalRoleset[role] == null) finalRoleset[role] = 0;

        finalRoleset[role]++;
      }
    }
    this.CurrentEvents = this.PossibleEvents.filter((e) => e);
    return finalRoleset;
  }

  patchRenamedRoles() {
    // patch this.setup.roles
    let mappedRoles = renamedRoleMapping[this.type];
    let mappedModifiers = renamedModifierMapping[this.type];
    if (!mappedRoles && !mappedModifiers) return;

    for (let j in this.setup.roles) {
      let roleSet = this.setup.roles[j];
      let newRoleSet = {};
      for (let originalRoleName in roleSet) {
        let [roleName, modifiers] = originalRoleName.split(":");

        var newName = "";
        if (!modifiers || modifiers.length == 0) {
          newName = mappedRoles[roleName] || roleName;
        } else {
          let modifierNames = modifiers.split("/");
          let newModifierNames = [];
          for (let originalModifierName of modifierNames) {
            let newModifierName =
              mappedRoles[originalModifierName] || originalModifierName;
            newModifierNames.push(newModifierName);
          }
          const newModifierNamesString = newModifierNames.join("/");
          let newRoleName = mappedRoles[roleName] || roleName;
          newName = [newRoleName, newModifierNamesString].join(":");
        }

        if (!newRoleSet[newName]) newRoleSet[newName] = 0;

        newRoleSet[newName] += roleSet[originalRoleName];
      }
      this.setup.roles[j] = newRoleSet;
    }
    return;
  }

  // "No Event" used to be a blank entry in the event pool. Setups that still
  // include it get the same per-slot skip chance, then the role is dropped.
  applyNoEventChanceFromRetiredRole() {
    if (this.type !== "Mafia") return;
    const groups = this.setup && this.setup.roles;
    if (!Array.isArray(groups)) return;

    let noEvent = 0;
    let events = 0;
    for (const roleset of groups) {
      if (!roleset || typeof roleset !== "object") continue;
      let setNoEvent = 0;
      let setEvents = 0;
      for (const key of Object.keys(roleset)) {
        const name = key.split(":")[0];
        const mods = key.split(":")[1] || "";
        const banished = mods.toLowerCase().includes("banished");
        const count = Number(roleset[key]) || 0;
        if (name === "No Event") {
          if (!banished) {
            setNoEvent += count;
            setEvents += count;
          }
          delete roleset[key];
          continue;
        }
        const alignment =
          roleData[this.type] &&
          roleData[this.type][name] &&
          roleData[this.type][name].alignment;
        if (alignment === "Event" && !banished) setEvents += count;
      }
      if (setNoEvent > 0) {
        noEvent += setNoEvent;
        events += setEvents;
      }
    }

    if (
      (this.setup.NoEventChance === undefined ||
        this.setup.NoEventChance === null) &&
      noEvent > 0 &&
      events > 0
    ) {
      const chance = Math.round((100 * noEvent) / events);
      this.NoEventChance = chance;
      this.setup.NoEventChance = chance;
    }
  }

  generateRoleset() {
    this.applyNoEventChanceFromRetiredRole();
    this.patchRenamedRoles();
    var roleset;
    this.PossibleRoles = [];
    this.banishedRoles = [];
    this.PossibleEvents = [];
    this.CurrentEvents = [];
    this.BanishedEvents = [];

    for (let i in this.setup.roles) {
      roleset = this.setup.roles[i];

      for (let role in roleset) {
        for (let i = 0; i < roleset[role]; i++) {
          let roleName = role.split(":")[0];
          const roleFromRoleData = roleData[this.type][roleName];
          if (!roleFromRoleData) {
            this.sendAlert(
              `Bug report automatically filed. Thank you for your patience.`
            );
            throw new Error(
              `Unknown role "${roleName}" in ${this.type} setup.`
            );
          }
          let isBanished =
            role.split(":")[1] &&
            role.split(":")[1].toLowerCase().includes("banished");
          let isEvent = this.getRoleAlignment(roleName) == "Event";
          if (isEvent) {
            if (isBanished) this.BanishedEvents.push(role);
            else this.PossibleEvents.push(role);
          } else {
            if (isBanished) {
              this.banishedRoles.push(role);
            }
            this.PossibleRoles.push(role);
          }
        }
      }
    }

    if (!this.setup.closed)
      roleset = { ...Random.randArrayVal(this.setup.roles) };
    else roleset = this.generateClosedRoleset();

    return roleset;
  }

  getDeduplicatedDeckProfiles() {
    let deckProfiles = [];
    for (let deck of this.anonymousDeck) {
      deckProfiles = deckProfiles.concat(deck.profiles);
    }
    for (let profile of deckProfiles) {
      for (let profile2 of deckProfiles) {
        profile.id = deckProfiles.indexOf(profile);
        if (profile != profile2 && profile.name == profile2.name) {
          deckProfiles = deckProfiles.filter((p) => p != profile2);
        }
      }
    }
    return deckProfiles;
  }

  makeGameAnonymous(assignments) {
    if (this.anonymousDeck.length == 1) {
      this.queueAlert(
        `Randomising names with deck: ${this.anonymousDeck[0].name}`
      );
    } else {
      let Decknames = this.anonymousDeck.map((d) => d.name);
      this.queueAlert(`Randomising names with decks: ${Decknames.join(", ")}`);
    }

    let deckProfiles = this.getDeduplicatedDeckProfiles();
    assignments = assignments || {};

    // Build the set of profile ids already claimed by the host's assignments
    let usedProfileIds = new Set();
    for (let playerId in assignments) {
      let profile = assignments[playerId];
      if (profile) usedProfileIds.add(profile.id);
    }

    // The remaining profiles for players without an assignment
    let remainingProfiles = Random.randomizeArray(
      deckProfiles.filter((p) => !usedProfileIds.has(p.id))
    );
    let remainingIndex = 0;

    for (let playerId in this.players) {
      let p = this.players[playerId];
      this.beforeAnonPlayerInfo.push(this.createPlayerGoneObj(p));

      let chosen = assignments[p.id];
      if (!chosen) {
        chosen = remainingProfiles[remainingIndex];
        remainingIndex++;
      }

      p.makeAnonymous(chosen);
      this.players[p.id] = p;
    }

    // shuffle player order
    let randomPlayers = Random.randomizeArray(this.players.array());
    this.players = new ArrayHash();
    randomPlayers.map((p) => this.players.push(p));

    for (let p of this.players) {
      p.sendSelf();
      p.send("players", this.getAllPlayerInfo(p));
    }
  }

  assignRoles() {
    var roleset = this.generateRoleset();

    var hasHost = Object.keys(roleset).some(
      (roleName) => roleName.split(":")[0] === "Host"
    );

    if (this.anonymousGame && !hasHost) {
      this.makeGameAnonymous();
    } else if (this.anonymousGame && hasHost) {
      this.deferredAnonymous = true;
    }

    let players = this.players.array();
    this.StartingRoleset = [];
    for (let r in roleset) {
      if (
        r.split(":")[1] &&
        r.split(":")[1].toLowerCase().includes("banished")
      ) {
        continue;
      }
      if (this.getRoleAlignment(r) == "Event") {
        continue;
      }
      if (r.split(":")[1]) {
        this.StartingRoleset.push(`${r.split(":")[0]}:${r.split(":")[1]}`);
      } else {
        this.StartingRoleset.push(`${r.split(":")[0]}:`);
      }
    }
    //this.sendAlert(`${this.StartingRoleset.join(", ")}`);
    /*
    if (
      this.setup.AllExcessRoles &&
      this.PossibleRoles &&
      this.type == "Mafia"
    ) {
      let AllRoles = Object.entries(roleData.Mafia)
        .filter((m) => m[1].alignment != "Event")
        .map((r) => r[0]);
      this.PossibleRoles = this.PossibleRoles.concat(AllRoles);
    }
    */
    // force assign "Host" role to the current game host
    let hostCount = 0;
    let toDelete = [];
    this.originalRoles = {};
    for (let roleName in roleset) {
      let role = roleName.split(":")[0];
      let modifiers = roleName.split(":")[1];
      if (this.getRoleAlignment(role) == "Event") {
        toDelete.push(roleName);
        if (!this.BanishedEvents.includes(roleName)) {
          this.CurrentEvents.push(roleName);
        }
      } else if (modifiers && modifiers.toLowerCase().includes("banished")) {
        toDelete.push(roleName);
      }
      if (role != "Host") {
        continue;
      }
      this.HaveHostingState = true;
      // Assign Host role(s) to the current game host first
      for (let j = 0; j < roleset[roleName]; j++) {
        if (j === 0) {
          // Find the current host player
          let hostPlayer = players.find((p) => p.user.id === this.hostId);
          if (hostPlayer) {
            hostPlayer.setRole(roleName);
            hostCount += 1;
            this.originalRoles[hostPlayer.id] = roleName;
          } else {
            // Fallback to first player if host not found
            players[hostCount].setRole(roleName);
            hostCount += 1;
            this.originalRoles[players[hostCount].id] = roleName;
          }
        } else {
          // Additional Host roles go to subsequent players
          players[hostCount].setRole(roleName);
          hostCount += 1;
          this.originalRoles[players[hostCount].id] = roleName;
        }
      }

      toDelete.push(roleName);
    }
    toDelete.map((r) => delete roleset[r]);

    this.numHostInGame = hostCount;
    let remainingToAssign = players.slice(hostCount);
    var randomPlayers = devControls.orderPlayersForForcedRoles(
      Random.randomizeArray(remainingToAssign),
      roleset,
      this.devControls.forcedRoles
    );
    if (this.tutorial)
      randomPlayers = this.tutorial.orderPlayers(randomPlayers, roleset);

    var i = 0;

    if (
      this.HaveHostingState &&
      this.type == "Mafia" &&
      this.advancedHosting == true
    ) {
      for (let player of randomPlayers) {
        player.setRole("Contestant", undefined, false, true, true);
        this.originalRoles[player.id] = "Contestant";
      }
    } else {
      for (let roleName in roleset) {
        for (let j = 0; j < roleset[roleName]; j++) {
          let player = randomPlayers[i];
          //player.setRole(roleName);
          if (!player) continue;
          player.setRole(roleName, undefined, false, true, true);
          this.originalRoles[player.id] = roleName;
          i++;
        }
      }
    }
    this.SpecialInteractionRoles = [];
    this.AddedRoles = [];
    this.AddedEvents = [];
    let tempSInteraction;
    for (let z = 0; z < this.PossibleRoles.length; z++) {
      if (this.PossibleRoles[z].split(":")[0] == "Magus") {
        this.MagusPossible = true;
      }
      if (
        this.getRoleTags(this.PossibleRoles[z].split(":")[0]).includes(
          "Exorcise Village Meeting"
        )
      ) {
        this.ExorciseVillageMeeting = true;
      }
      if (this.getRoleTags(this.PossibleRoles[z]).includes("Treasure Chest")) {
        this.HaveTreasureChestState = true;
      }
      if (this.getRoleTags(this.PossibleRoles[z]).includes("Pregame Actions")) {
        this.HavePrologueState = true;
      }
      if (this.getSpecialInteractions(this.PossibleRoles[z]) != null) {
        this.SpecialInteractionRoles.push(this.PossibleRoles[z]);
      }
      if (this.getAddOtherRoles(this.PossibleRoles[z]) != null) {
        for (let role of this.getAddOtherRoles(this.PossibleRoles[z])) {
          if (role == "All Roles") {
            let rolesW = Object.entries(roleData.Mafia)
              .filter((roleData) => roleData[1].alignment != "Event")
              .map((roleData) => `${roleData[0]}`);
            for (role of rolesW) {
              this.AddedRoles.push(role);
            }
          } else if (role == "All Mafia Roles") {
            let rolesW = Object.entries(roleData.Mafia)
              .filter((roleData) => roleData[1].alignment === "Mafia")
              .map((roleData) => `${roleData[0]}`);
            for (role of rolesW) {
              this.AddedRoles.push(role);
            }
          } else if (role == "All Cult Roles") {
            let rolesW = Object.entries(roleData.Mafia)
              .filter((roleData) => roleData[1].alignment === "Cult")
              .map((roleData) => `${roleData[0]}`);
            for (role of rolesW) {
              this.AddedRoles.push(role);
            }
          } else {
            this.AddedRoles.push(`${role}`);
          }
        }
      }
    }
    for (let z = 0; z < this.PossibleEvents.length; z++) {
      if (this.PossibleEvents[z].split(":")[0] == "Famine") {
        this.FamineEventPossible = true;
      }
      if (
        this.getRoleTags(this.PossibleEvents[z]).includes("Pregame Actions")
      ) {
        this.HavePrologueState = true;
      }
      if (this.getSpecialInteractions(this.PossibleEvents[z]) != null) {
        this.SpecialInteractionRoles.push(this.PossibleEvents[z]);
      }
      if (this.getAddOtherRoles(this.PossibleEvents[z]) != null) {
        for (let role of this.getAddOtherRoles(this.PossibleEvents[z])) {
          if (role == "All Roles") {
            let rolesW = Object.entries(roleData.Mafia)
              .filter((roleData) => roleData[1].alignment != "Event")
              .map((roleData) => `${roleData[0]}`);
            for (role of rolesW) {
              this.AddedRoles.push(role);
            }
          } else if (role == "All Mafia Roles") {
            let rolesW = Object.entries(roleData.Mafia)
              .filter((roleData) => roleData[1].alignment === "Mafia")
              .map((roleData) => `${roleData[0]}`);
            for (role of rolesW) {
              this.AddedRoles.push(role);
            }
          } else if (role == "All Cult Roles") {
            let rolesW = Object.entries(roleData.Mafia)
              .filter((roleData) => roleData[1].alignment === "Cult")
              .map((roleData) => `${roleData[0]}`);
            for (role of rolesW) {
              this.AddedRoles.push(role);
            }
          } else {
            this.AddedRoles.push(`${role}`);
          }
        }
      }
    }
    for (let w = 0; w < this.AddedRoles.length; w++) {
      if (this.getAddOtherRoles(`${this.AddedRoles[w]}`) != null) {
        for (let role of this.getAddOtherRoles(this.AddedRoles[w])) {
          if (role == "All Roles") {
            let rolesW = Object.entries(roleData.Mafia)
              .filter((roleData) => roleData[1].alignment != "Event")
              .map((roleData) => `${roleData[0]}`);
            for (role of rolesW) {
              if (!this.AddedRoles.includes(role)) {
                this.AddedRoles.push(role);
              }
            }
          } else if (role == "All Mafia Roles") {
            let rolesW = Object.entries(roleData.Mafia)
              .filter((roleData) => roleData[1].alignment === "Mafia")
              .map((roleData) => `${roleData[0]}`);
            for (role of rolesW) {
              if (!this.AddedRoles.includes(role)) {
                this.AddedRoles.push(role);
              }
            }
          } else if (role == "All Cult Roles") {
            let rolesW = Object.entries(roleData.Mafia)
              .filter((roleData) => roleData[1].alignment === "Cult")
              .map((roleData) => `${roleData[0]}`);
            for (role of rolesW) {
              if (!this.AddedRoles.includes(role)) {
                this.AddedRoles.push(role);
              }
            }
          } else if (!this.AddedRoles.includes(role)) {
            this.AddedRoles.push(`${role}`);
          }
        }
      }
    }
    for (let w = 0; w < this.AddedRoles.length; w++) {
      if (this.getSpecialInteractions(`${this.AddedRoles[w]}`) != null) {
        this.SpecialInteractionRoles.push(`${this.AddedRoles[w]}`);
      }
    }

    this.PossibleRoles = this.PossibleRoles.filter(
      (r) => !r.split(":")[0].includes("Banished")
    );
    if (this.banishedRoles) {
      this.banishedRoles = this.banishedRoles.filter(
        (r) => !r.split(":")[0].includes("Banished")
      );
    }
    this.players.map((p) => this.events.emit("replaceWithBanished", p));

    this.rollQueue = [];

    while (this.rollQueue.length < 0) {
      this.events.emit("replaceWithBanished", rollQueue[0]);
      this.rollQueue.shift();
    }

    if (this.setup.closed && this.banishedRoles.length > 0) {
      this.players.map((p) => this.events.emit("addBanished", p));

      this.rollQueue = [];

      while (this.rollQueue.length < 0) {
        this.events.emit("addBanished", rollQueue[0]);
        this.rollQueue.shift();
      }

      this.players.map((p) => this.events.emit("BanishedAddOrRemove", p));

      this.rollQueue = [];

      while (this.rollQueue.length < 0) {
        this.events.emit("BanishedAddOrRemove", rollQueue[0]);
        this.rollQueue.shift();
      }

      this.players.map((p) => this.events.emit("removeBanished", p));

      this.rollQueue = [];

      while (this.rollQueue.length < 0) {
        this.events.emit("removeBanished", rollQueue[0]);
        this.rollQueue.shift();
      }
    }

    if (this.setup.closed) {
      this.players.map((p) => this.events.emit("addRequiredRole", p));

      this.rollQueue = [];

      while (this.rollQueue.length < 0) {
        this.events.emit("addRequiredRole", rollQueue[0]);
        this.rollQueue.shift();
      }

      this.players.map((p) => this.events.emit("removeRequiredRole", p));

      this.rollQueue = [];

      while (this.rollQueue.length < 0) {
        this.events.emit("removeRequiredRole", rollQueue[0]);
        this.rollQueue.shift();
      }
    }

    this.players.map((p) => this.events.emit("ReplaceAlways", p));

    this.rollQueue = [];

    while (this.rollQueue.length < 0) {
      this.events.emit("ReplaceAlways", rollQueue[0]);
      this.rollQueue.shift();
    }

    this.players.map((p) => this.events.emit("SwitchRoleBefore", p));

    this.rollQueue = [];

    while (this.rollQueue.length < 0) {
      this.events.emit("SwitchRoleBefore", rollQueue[0]);
      this.rollQueue.shift();
    }

    if (this.FamineEventPossible) {
      this.players.map((p) => p.holdItem("Bread"));
      this.players.map((p) => p.queueGetItemAlert("Bread"));
    }

    this.players.map((p) => p.role.revealToSelf(false));
    this.players.map((p) => this.events.emit("roleAssigned", p));
  }

  getRoleClass(roleName) {
    const roleFromRoleData = roleData[this.type][roleName];
    if (!roleFromRoleData) {
      this.sendAlert(
        `Failed to start game with invalid role: ${roleName}. We would appreciate if you can make a bug report.`
      );
      return;
    }

    const alignment = roleFromRoleData.alignment;
    roleName = Utils.pascalCase(roleName);
    return Utils.importGameClass(
      this.type,
      "roles",
      `${alignment}/${roleName}`
    );
  }

  getMeetingClass(meetingType) {
    if (!meetingType)
      return Utils.importGameClass(this.type, "core", "Meeting");

    meetingType = Utils.pascalCase(meetingType);
    return Utils.importGameClass(this.type, "meetings", `${meetingType}`);
  }

  calculateStateOffset() {
    let start = this.setup.startState;
    if (this.type === "Mafia") {
      if (this.getGameSetting("Day Start")) {
        start = "Day";
      } else {
        // Conversion phases sit immediately before Night. Starting at Night
        // would skip them on the first night; empty phases still skip themselves.
        start = "Night";
        for (let state of this.states) {
          if (state.name == "Night (Becoming)") {
            start = "Night (Becoming)";
            break;
          }
        }
      }
    }
    if (this.HaveHostingState == true) {
      start = "Hosting";
    } else if (this.HaveTreasureChestState == true) {
      start = "Treasure Chest";
    } else if (this.HavePrologueState == true) {
      start = "Prologue";
    }

    if (!start) return;

    for (let i = 2; i < this.states.length; i++) {
      if (this.states[i].name == start) {
        this.stateOffset = i - 2;
        return;
      }
    }
  }

  getAllAlignments() {
    return constants.alignments[this.type];
  }

  getRoleAlignment(role) {
    return roleData[this.type][role.split(":")[0]].alignment;
  }

  getSpecialInteractions(role) {
    if (roleData[this.type][role.split(":")[0]].SpecialInteractions) {
      return roleData[this.type][role.split(":")[0]].SpecialInteractions;
    } else {
      return null;
    }
  }

  getAddOtherRoles(role) {
    if (roleData[this.type][role.split(":")[0]].RolesMadeBy) {
      return roleData[this.type][role.split(":")[0]].RolesMadeBy;
    } else {
      return null;
    }
  }

  getRoleTags(role) {
    let roleFull = role;
    let modifiers = roleFull.split(":")[1];
    if (modifiers) {
      //this.sendAlert(`Modifiers ${modifiers}`,undefined);
      modifiers = modifiers.split("/");
      if (!Array.isArray(modifiers)) {
        modifiers = [modifiers];
      }
      //this.sendAlert(`Modifiers ${modifiers}`,undefined);
    }
    let modTags;
    let roleTags = [];
    for (let tag of roleData[this.type][roleFull.split(":")[0]].tags) {
      roleTags.push(tag);
    }
    if (roleData[this.type][roleFull.split(":")[0]].tagsHidden) {
      for (let tag of roleData[this.type][roleFull.split(":")[0]].tagsHidden) {
        roleTags.push(tag);
      }
    }
    if (modifiers && modifiers.length > 0) {
      //this.sendAlert(`Modifiers Pre loop ${modifiers}`,undefined);
      for (let modifier of modifiers) {
        if (
          modifierData[this.type][modifier] &&
          modifierData[this.type][modifier].tags
        ) {
          //this.sendAlert(`Modifiers Tags ${modifierData[this.type][modifier].tags}`,undefined);
          roleTags = roleTags.concat(modifierData[this.type][modifier].tags);
          //this.sendAlert(`Role Tags ${roleTags}`,undefined);
        }
      }
    }
    /*
    if ((modifiers != null && modifiers != "") && modifiers.length > 0) {
      let modifiersArray = roleFull.split(":")[1].split("/");
      //this.sendAlert(`Set modifiersArray ${modifiersArray} Length ${modifiersArray.length}`,undefined);
      this.sendAlert(
      `Stuff Full ${roleFull} Mods Split ${roleFull.split(":")[1]} Mods ${modifiers} First Mod ${modifiersArray[0]}`,
      undefined,
      { color: "#F1F1F1" }
    );
    
      for (let w = 0; w < modifiersArray.length; w++) {
        modTags = modifierData[this.type][modifiersArray[w]].tags;
        this.sendAlert(`Set modTags ${modTags} Length ${modTags.length}`,undefined);
        for (let u = 0; u < modTags.length; u++) {
          roleTags.push(modTags[u]);
        }
      }
    }
    */
    //this.sendAlert(`return roleTags ${roleTags}`,undefined);
    return roleTags;
  }

  getEventClass(eventName) {
    eventName = Utils.pascalCase(eventName);
    eventName = eventName.split("-").join("");
    return Utils.importGameClass(this.type, "events", `${eventName}`);
  }

  checkEvent(eventName, eventMod) {
    let temp = this.createGameEvent(eventName, eventMod);
    let valid = temp.getRequirements();
    return valid;
  }

  createGameEvent(eventName, eventMods) {
    const eventClass = this.getEventClass(eventName);
    const event = new eventClass(eventMods, this);
    return event;
  }

  getAchievement(ID) {
    for (let achievement of Object.entries(gameAchievements[this.type]).filter(
      (achievementData) => ID == achievementData[1].ID
    )) {
      return `${achievement[0]}- ${achievement[1].description} (${achievement[1].reward} Coins)`;
    }
  }

  getDailyChallenge(ID, extraData) {
    for (let daily of Object.entries(dailyChallengesData).filter(
      (day) => ID == day[1].ID
    )) {
      return `${daily[0].replace(
        `ExtraData`,
        extraData
      )}- ${daily[1].description.replace(`ExtraData`, extraData)} (${
        daily[1].reward
      } Coins)`;
    }
  }

  getAchievementReward(ID) {
    for (let achievement of Object.entries(gameAchievements[this.type]).filter(
      (achievementData) => ID == achievementData[1].ID
    )) {
      return achievement[1].reward;
    }
  }

  addObituaries(obituaries) {
    for (let _player of this.players) _player.history.addObituaries(obituaries);

    this.spectatorHistory.addObituaries(obituaries);
  }

  recordRole(player, appearance) {
    for (let _player of this.players)
      _player.history.recordRole(player, appearance);

    this.spectatorHistory.recordRole(player, appearance);
  }

  recordDead(player, dead) {
    for (let _player of this.players) _player.history.recordDead(player, dead);

    this.spectatorHistory.recordDead(player, dead);
  }

  recordExorcised(player, exorcised) {
    for (let _player of this.players)
      _player.history.recordExorcised(player, exorcised);

    this.spectatorHistory.recordExorcised(player, exorcised);
  }

  gotoNextState() {
    // Once the game has finished there is no next state. Advancing again would
    // clear the postgame timer and finish the postgame meeting, leaving the
    // game stuck in postgame until everyone leaves. This happens when the day
    // vote that ends the game also re-runs checkAllMeetingsReady (it calls
    // gotoNextState from its Day branch, then again from its generic loop,
    // which now sees only the always-ready postgame meeting).
    if (this.finished) return;

    var stateInfo = this.getStateInfo();

    // Clear current timers
    this.clearTimers();

    //Unveggable
    if (this.type == "Mafia" && this.getStateName() == "Day") {
      for (let player of this.players) {
        if (player.hasVotedInAllCoreMeetings()) {
          player.giveEffect("Unveggable");
        }
      }
    }
    // Finish all meetings and take actions
    this.finishMeetings();

    // Take snapshot of roles
    this.history.recordAllRoles();

    // Take snapshot of dead players
    this.history.recordAllDead();

    // Check if states will be skipped
    var [index, skipped] = this.getNextStateIndex();

    // Do actions
    if (!stateInfo.delayActions || skipped > 0) this.processActionQueue();

    // Check win conditions
    if (this.checkGameEnd()) return;

    const previousStateName = this.getStateName();

    // Set next state
    this.incrementState(index, skipped);
    this.stateEvents = {};
    stateInfo = this.getStateInfo();

    // Tell clients the new state
    this.addStateToHistories(stateInfo.name);
    redis.setGameState(this.id, stateInfo.name);

    this.broadcastState();
    this.events.emit("effectAge", stateInfo);
    this.events.emit("state", stateInfo);

    // Send state events
    this.addStateEventsToHistories(this.stateEvents);
    this.addStateExtraInfoToHistories(stateInfo.extraInfo);
    this.broadcast("stateEvents", Object.keys(this.stateEvents));
    this.events.emit("stateEvents", this.stateEvents);
    this.sendStateEventMessages();

    if (this.setup.gameStartPrompt && this.currentState == 0)
      [
        this.sendAlert(
          `:lore: ${this.setup.name}: ${this.setup.gameStartPrompt}`,
          undefined,
          { color: "#F1F1F1" }
        ),
      ];
    if (this.isTalkingDead() && this.currentState == 0)
      [
        this.sendAlert(
          `:rip: ${this.setup.name}: This setup is using the Talking Dead game setting so Dead Players can speak during the Village meeting!`,
          undefined,
          { color: "#F1F1F1" }
        ),
      ];
    if (this.isVotingDead() && this.currentState == 0)
      [
        this.sendAlert(
          `:rip: ${this.setup.name}: This setup is using the Voting Dead game setting so Dead Players can Vote during the Village meeting!`,
          undefined,
          { color: "#cc322d" }
        ),
      ];
    if (this.MagusPossible && this.currentState == 0) {
      [
        this.sendAlert(
          `:star: ${this.setup.name}: While many fear that the Mafia or the Cult lurk in the shadows, others aren't so sure. It is rumored that a powerful Magus has arrived in town and is responsible for the chaos. However, if the villagers are wrong and there is no Magus, the Evildoers will take advantage of the situation and wipe out the villagers!`,
          undefined,
          { color: "#d1cdab" }
        ),
      ];
    }
    if (this.ExorciseVillageMeeting && this.currentState == 0) {
      [
        this.sendAlert(
          `:scream: ${this.setup.name}: Dead players can be voted in the Village meeting. If the Poltergeist is condemned when dead they are exorcised.`,
          undefined,
          { color: " #713cfe" }
        ),
      ];
    }
    if (this.isMajorityVoting() && this.currentState == 0) {
      [
        this.sendAlert(
          `:crystal2: ${this.setup.name}: This setup is using Majority Voting! A player must get at least 50% of the vote to be condemned`,
          undefined,
          { color: " #713cfe" }
        ),
      ];
    }
    if (this.getSafehouseQuota() > 0 && this.currentState == 0) {
      const quota = this.getSafehouseQuota();
      const noun = quota == 1 ? "player" : "players";
      [
        this.sendAlert(
          `:house: ${this.setup.name}: Safehouse is on. The Village wins when ${quota} Village-aligned ${noun} ${quota == 1 ? "is" : "are"} sent to the safehouse.`,
          undefined,
          { color: "#d1cdab" }
        ),
      ];
    }
    if (this.isHiddenConverts() && this.currentState == 0) {
      [
        this.sendAlert(
          `:crystal: ${this.setup.name}: This Setup is using Hidden Converts! Players who change roles will not be told about the role changes.`,
          undefined,
          { color: " #cc57f7" }
        ),
      ];
    }
    if (this.isCleansingDeaths() && this.currentState == 0) {
      [
        this.sendAlert(
          `:crystal: ${this.setup.name}: This Setup is using Cleansing Deaths! Players who die will have any malicious effects they have removed.`,
          undefined,
          { color: " #cc57f7" }
        ),
      ];
    }
    if (this.isRoleSharing() && this.currentState == 0) {
      [
        this.sendAlert(
          `:message: ${this.setup.name}: This Setup is has Role Sharing Enabled! During the day select Role Share and a player to offer a role share to them`,
          undefined,
          { color: "#F1F1F1" }
        ),
      ];
    }
    if (this.isAlignmentSharing() && this.currentState == 0) {
      [
        this.sendAlert(
          `:message: ${this.setup.name}: This Setup is has Alignment Sharing Enabled! During the day select Alignment Share and a player to offer an alignment share to them.`,
          undefined,
          { color: "#F1F1F1" }
        ),
      ];
    }
    if (this.isPrivateRevealing() && this.currentState == 0) {
      [
        this.sendAlert(
          `:message: ${this.setup.name}: This Setup has Private Revealing enabled! During the day select Private Reveal and a player to reveal your role to them.`,
          undefined,
          { color: "#F1F1F1" }
        ),
      ];
    }
    if (this.isPublicRevealing() && this.currentState == 0) {
      [
        this.sendAlert(
          `:message: ${this.setup.name}: This Setup has Public Revealing enabled! During the day select Public Reveal and a player to publicly reveal your role.`,
          undefined,
          { color: "#F1F1F1" }
        ),
      ];
    }
    /*
    if (this.setup.AllExcessRoles && this.currentState == 0) {
      [
        this.sendAlert(
          `:crystal2: ${this.setup.name}: This setup is using All Excess Roles! Every role on the Site will be considered an Excess role in this setup.`,
          undefined,
          { color: " #713cfe" }
        ),
      ];
    }
    */
    if (this.isHostileVsMafia() && this.currentState == 0) {
      [
        this.sendAlert(
          `:crystal2: ${this.setup.name}: This setup is using Hostiles Vs Mafia! Mafia/Cult will have to kill all Hostile Independents in order to win.`,
          undefined,
          { color: " #713cfe" }
        ),
      ];
    }
    if (this.isCultVsMafia() && this.currentState == 0) {
      [
        this.sendAlert(
          `:crystal2: ${this.setup.name}: This setup is using Competing Evil Factions! Mafia/Cult must remove any other evil factions in order to win.`,
          undefined,
          { color: " #713cfe" }
        ),
      ];
    }

    // Check for inactivity
    this.inactivityCheck();

    // Make meetings and send deaths, reveals, alerts
    this.processObituaryQueue(previousStateName);
    this.processDeathQueue();
    this.processExorciseQueue();
    this.processRevealQueue();
    this.makeMeetings();
    this.processAlertQueue();
    this.events.emit("meetingsMade");

    this.vegKickMeeting = undefined;

    // Create next state timer
    this.createNextStateTimer(stateInfo);
  }

  createNextStateTimer(stateInfo) {
    // The phase clock is paused in tutorials (see checkAllMeetingsReady).
    if (this.isTutorial()) return;
    if (this.isTest) {
      this.createTimer("main", stateInfo.length, () => this.gotoNextState());
    } else {
      this.createTimer("main", stateInfo.length, () => this.checkVeg());
    }
    this.checkAllMeetingsReady();
  }

  checkVeg() {
    this.clearTimer("main");
    this.clearTimer("secondary");
    // after this timer, proceed to the next state
    this.createTimer("vegKickCountdown", this.vegKickCountdownLength, () =>
      this.gotoNextState()
    );

    this.vegKickMeeting = this.createMeeting(VegKickMeeting, "vegKickMeeting");

    for (let player of this.players) {
      let canKick = player.alive && player.hasVotedInAllMeetings();
      if (!canKick) {
        player.sendAlert(
          ":system: You will be kicked if you fail to take your actions."
        );
      }
      this.vegKickMeeting.join(player, canKick);
    }

    this.vegKickMeeting.init();
    this.vegKickMeeting.getKickState();

    for (let player of this.players) {
      player.sendMeeting(this.vegKickMeeting);
    }

    for (let player of this.players) {
      player.warnOfVoteKick();
    }

    // The one funnel into kicks (base and every type override end up here), so
    // this is where the reminder belongs. Claimed before checkAllMeetingsReady,
    // which can advance the state synchronously and would leave the recipients
    // looking like the next phase's. Fire-and-forget: it cannot throw.
    this.pushKicksReminder();

    this.checkAllMeetingsReady();
  }

  // Games with hidden per-player state override this to redact it per viewer.
  stateInfoForViewer(stateInfo, viewer) {
    return stateInfo;
  }

  broadcastState(stateInfo = this.getStateInfo()) {
    //this.broadcast("effectAge", stateInfo);
    gameEventLog.server(this, "phase", stateInfo);
    this.broadcast("state", stateInfo);
  }

  addStateToHistories(name, state) {
    this.history.addState(name, state);
    this.spectatorHistory.addState(name, state);
    this.omniscientRoles[state == null ? this.currentState : state] =
      this.getTrueRoles();

    for (let player of this.players) player.addStateToHistory(name, state);
  }

  addStateEventsToHistories(events, state) {
    this.history.addStateEvents(events, state);
    this.spectatorHistory.addStateEvents(events, state);

    for (let player of this.players)
      player.addStateEventsToHistory(events, state);
  }

  addStateExtraInfoToHistories(extraInfo, state) {
    this.history.addStateExtraInfo(extraInfo, state);
    this.spectatorHistory.addStateExtraInfo(extraInfo, state);

    for (let player of this.players)
      player.addStateExtraInfoToHistory(extraInfo, state);
  }

  incrementState(index, skipped) {
    // Safety net: the refund is paid on the tick after the break, so this is
    // normally a no-op.
    this.flushIntegrityRefund().catch((e) =>
      logger.warn(`flushIntegrityRefund failed for game ${this.id}: ${e.message}`)
    );

    this.currentState++;

    if (index === undefined || skipped === undefined) {
      [index, skipped] = this.getNextStateIndex();
    }
    this.stateIndexRecord.push(index);
    return skipped;
  }

  getNextStateIndex() {
    var lastStateIndex =
      this.stateIndexRecord[this.stateIndexRecord.length - 1];
    var skipped = -1;
    var nextStateIndex, shouldSkip;

    if (lastStateIndex == null) nextStateIndex = 2 + this.stateOffset - 1;
    else nextStateIndex = lastStateIndex;

    do {
      nextStateIndex++;
      skipped++;

      if (nextStateIndex == this.states.length) nextStateIndex = 2;

      let skipChecks = this.states[nextStateIndex].skipChecks;

      if (skipChecks != null && skipChecks.length > 0) {
        shouldSkip = true;

        for (let skipCheck of skipChecks)
          shouldSkip = shouldSkip && skipCheck();
      } else shouldSkip = false;
    } while (shouldSkip);

    return [nextStateIndex, skipped];
  }

  getStateInfo(state) {
    var info;
    state = state || this.currentState;

    if (state >= 0) info = this.states[this.stateIndexRecord[state]];
    else info = this.states[state + 2];

    info.id = state;
    return info;
  }

  getPrevStateInfo() {
    return this.getStateInfo(this.currentState - 1);
  }

  getStateName(state) {
    var info = this.getStateInfo(state);
    return info.name.replace(/[0-9]*/g, "").trim();
  }

  getPrevStateName(state) {
    var info = this.getPrevStateInfo(state);
    return info.name.replace(/[0-9]*/g, "").trim();
  }

  inactivityCheck() {}

  getTime() {
    if (!this.started) return 0;

    return Math.floor(Date.now() - this.startTime);
  }

  createTimer(name, delay, then, clients) {
    this.timers[name] = new Timer({
      name,
      delay:
        name == "pregameWait"
          ? delay
          : devControls.scaleTimerDelay(delay, this.devControls.timerScale),
      then,
      game: this,
      clients,
    });
    devControls.startTimer(this, this.timers[name]);
  }

  getTimeLeft(timerName) {
    const timer = this.timers[timerName];
    if (!timer) {
      return 0;
    }

    return timer.timeLeft();
  }

  clearTimer(timer) {
    if (typeof timer == "string") timer = this.timers[timer];

    if (!timer) return;

    timer.clear();
    delete this.timers[timer.name];
  }

  clearTimers() {
    for (let timerName in this.timers) this.clearTimer(timerName);
  }

  syncPlayerTimers(player) {
    for (let timerName in this.timers)
      this.timers[timerName].syncClient(player);
  }

  // timerInfo first, then relative time. Reconnect (sendAllGameInfo) and
  // getTimerInfo both use this so a client never has to render from time alone.
  resendTimers(player) {
    this.sendTimersToPlayer(player);
    this.syncPlayerTimers(player);
  }

  sendTimersToPlayer(player) {
    for (let timerName in this.timers)
      if (this.timers[timerName].clients.indexOf(player) != -1)
        this.timers[timerName].sendInfoToClient(player);
  }

  addStateType(name, index, length, delayActions, shouldSkip) {
    var existingState;

    for (let state of this.states) {
      if (state.name == name) {
        existingState = state;
        break;
      }
    }

    if (!existingState) {
      this.states.splice(index, 0, {
        name,
        length,
        delayActions,
        skipChecks: [shouldSkip],
      });
    } else {
      if (existingState.skipChecks == null) existingState.skipChecks = [];

      existingState.skipChecks.push(shouldSkip);
    }
  }

  removeStateType(name) {
    for (let i in this.states) {
      if (this.states[i].name == name) {
        this.states.splice(i, 1);
        break;
      }
    }
  }

  setStateLength(name, length) {
    for (let i in this.states) {
      if (this.states[i].name == name) {
        this.states[i].length = length;
        break;
      }
    }
  }

  setStateDelayActions(name, delayActions) {
    for (let i in this.states) {
      if (this.states[i].name == name) {
        this.states[i].delayActions = delayActions;
        break;
      }
    }
  }

  setStateShouldSkip(name, shouldSkip) {
    for (let i in this.states) {
      if (this.states[i].name == name) {
        if (this.states[i].skipChecks == null) this.states[i].skipChecks = [];
        this.states[i].skipChecks.push(shouldSkip);
        break;
      }
    }
  }

  createMeeting(type, name) {
    var meeting = typeof type == "function" ? type : this.getMeetingClass(type);
    meeting = new meeting(this, name);

    if (!this.isSpectatorOnlyMeeting(meeting))
      this.history.addMeeting(meeting);

    if (
      this.isSpectatorOnlyMeeting(meeting) ||
      this.isSpectatorMeeting(meeting)
    )
      this.spectatorHistory.addMeeting(meeting);

    return meeting;
  }

  makeMeetings() {
    for (let player of this.players) player.meet();
    if(this.spectating){
    this.spectatorMeeting = this.createMeeting(SpectatorMeeting);
    for (let spectator of this.spectators) this.spectatorMeeting.join(spectator);
    }

    this.initMeetings();
    this.sendMeetings();
  }

  initMeetings() {
    for (let meeting of this.meetings) meeting.init();
    if(this.spectating){
      this.spectatorMeeting.init();
    }
  }

  sendMeetings(players) {
    players = players || this.players;
    for (let player of players) player.sendMeetings();

    this.sendSpectatorMeetings();
  }

  // Sends only the given meetings, so open chat meetings and their messages
  // are not resent to everyone who joins a one-off action meeting.
  sendNewMeetings(meetings, players) {
    for (let player of players)
      for (let meeting of meetings)
        if (meeting.hasJoined(player)) player.sendMeeting(meeting);

    for (let spectator of this.spectators)
      for (let meeting of meetings)
        if (this.isSpectatorMeeting(meeting)) spectator.sendMeeting(meeting);
  }

  removeMeeting(meeting) {
    if (!this.isSpectatorOnlyMeeting(meeting))
      this.history.removeMeeting(meeting);

    if (this.isSpectatorOnlyMeeting(meeting))
      this.spectatorHistory.removeMeeting(meeting);
  }

  checkAllMeetingsReady() {
    // Tutorials never advance on their own: the player clicks Continue
    // (TutorialController.onContinue calls gotoNextState directly).
    if (this.isTutorial() && this.started && !this.finished) return;

    var allReady = true;

    if (this.type == "Mafia" && this.getStateName() == "Day") {
      for (let meeting of this.meetings) {
        let extraConditionDuringKicks = true;
        if (this.vegKickMeeting !== undefined) {
          extraConditionDuringKicks =
            meeting.name !== "Vote Kick" && !meeting.noVeg;
        }

        // during kicks, we need to exclude the votekick and noveg meetings
        if (meeting.Important != true) {
          continue;
        }
        if (!meeting.ready && extraConditionDuringKicks) {
          allReady = false;
          break;
        }
      }
      if (allReady) {
        for (let player of this.players) {
          if (player.hasVotedInAllCoreMeetings()) {
            player.giveEffect("Unveggable");
          }
        }
        this.gotoNextState();
        // The state has already changed. The loop below would inspect the new
        // state's meetings and, when nobody has one, skip that state. A
        // conversion night with no living actor must still run its clock.
        return;
      }
    }

    for (let meeting of this.meetings) {
      let extraConditionDuringKicks = true;
      if (this.vegKickMeeting !== undefined) {
        extraConditionDuringKicks =
          meeting.name !== "Vote Kick" && !meeting.noVeg;
      }

      // during kicks, we need to exclude the votekick and noveg meetings.
      // In postgame (currentState === -2), always require every meeting to be ready
      // so the noVeg exclusion does not cause a vote to freeze after one voter.
      if (
        !meeting.ready &&
        (extraConditionDuringKicks || this.currentState === -2)
      ) {
        allReady = false;
        break;
      }
    }

    if (allReady) this.gotoNextState();
  }

  finishMeetings() {
    for (let meeting of this.meetings) if (!meeting.finished) meeting.finish();
  }

  isSpectatorOnlyMeeting(meeting) {
    return meeting.name === "Spectator Meeting";
  }

  isSpectatorMeeting(meeting) {
    return (
      this.spectatorMeetFilter[meeting.name] ||
      (this.spectatorMeetFilter["*"] &&
        this.spectatorMeetFilter[meeting.name] != false)
    );
  }

  sendSpectatorMeetings() {
    for (let spectator of this.spectators) spectator.sendMeetings();
  }

  /*
   * Omniscient spectating: users with the Developer permission (devApi)
   * spectating a Testing lobby game see every meeting, vote, whisper and
   * private alert, plus everyone's true role. Decided here on the server;
   * normal spectators keep the filtered spectator view.
   */
  async canSpectateOmnisciently(user) {
    if (!user || !user.id || user.isTest) return false;
    if (!devApiPolicy.isTestingGame(this)) return false;
    if (!devApiPolicy.devApiEnabled()) return false;
    return await routeUtils.verifyPermission(user.id, "devApi");
  }

  getOmniscientSpectators() {
    return this.spectators.filter((s) => s.omniscient);
  }

  getTrueRoles() {
    const roles = {};
    for (let player of this.players)
      if (player.role)
        roles[player.id] = `${player.role.name}:${player.role.modifier}`;
    return roles;
  }

  getOmniscientMessageInfo(message) {
    const info = message.getMessageInfo();
    if (!info) return;

    const recipients = message.recipients;
    if (
      !message.meeting &&
      !message.globalAlert &&
      Array.isArray(recipients) &&
      recipients.length > 0 &&
      recipients.length < this.players.length
    ) {
      const names = recipients.map((r) => r && r.name).filter(Boolean);
      if (names.length) info.prefix = `to ${names.join(", ")}`;
    } else if (message.abilityName == "Whisper" && message.abilityTarget) {
      const target = this.getPlayer && this.getPlayer(message.abilityTarget);
      info.prefix = `whisper to ${target ? target.name : "?"}`;
    }

    return info;
  }

  getOmniscientMeetingInfo(meeting) {
    const info = meeting.getMeetingInfo();
    info.messages = meeting.messages.reduce((msgs, m) => {
      m = this.getOmniscientMessageInfo(m);
      if (m) msgs.push(m);
      return msgs;
    }, []);

    if (!meeting.group) {
      const names = meeting.members
        .array()
        .map((m) => m.player && m.player.name)
        .filter(Boolean);
      if (names.length) info.name = `${info.name} (${names.join(", ")})`;
    }

    // Item actions normally live in the owner's inventory; list them inline.
    info.itemId = null;
    info.omniscient = true;
    return info;
  }

  getOmniscientHistoryInfo(spectator, targetState) {
    const res = {};

    for (let state in this.history.states) {
      if (targetState != null && targetState != state) continue;

      const master = this.history.states[state];
      const spec = this.spectatorHistory.states[state] || {};
      const meetings = {};
      const alerts = [];

      for (let id in master.meetings)
        meetings[id] = this.getOmniscientMeetingInfo(master.meetings[id]);

      for (let id in spec.meetings || {})
        if (!meetings[id])
          meetings[id] = spec.meetings[id].getMeetingInfo(spectator);

      for (let alert of master.alerts) {
        alert = this.getOmniscientMessageInfo(alert);
        if (alert) alerts.push(alert);
      }

      const roles = {
        ...(spec.roles || {}),
        ...(this.omniscientRoles[state] || {}),
      };
      if (state == this.currentState) Object.assign(roles, this.getTrueRoles());

      res[state] = {
        name: master.name,
        meetings,
        alerts,
        stateEvents: Object.keys(master.stateEvents),
        obituaries: spec.obituaries || master.obituaries,
        roles,
        dead: { ...master.dead, ...(spec.dead || {}) },
        exorcised: { ...master.exorcised, ...(spec.exorcised || {}) },
        winners: master.winners || null,
        extraInfo: master.extraInfo,
      };
    }

    if (targetState != null) return res[targetState];
    return res;
  }

  omniscientSpectatorsHear(message) {
    for (let spectator of this.getOmniscientSpectators()) {
      // Pregame members already heard it as recipients.
      if (message.recipients && message.recipients.indexOf(spectator) != -1)
        continue;
      spectator.hearOmniscient(message);
    }
  }

  spectatorsHear(message) {
    for (let spectator of this.spectators) {
      // Omniscient spectators get every message via omniscientSpectatorsHear.
      if (spectator.omniscient) continue;

      // Members already heard this as recipients. A second copy doubles chat.
      if (message.recipients && message.recipients.indexOf(spectator) != -1)
        continue;

      // A whisper only reaches here once it has leaked to the whole meeting;
      // isVisibleToSpectators keeps the private ones out.
      spectator.hear(message);
    }
  }

  spectatorsHearQuote(quote) {
    for (let spectator of this.spectators) {
      // Omniscient spectators get every message via omniscientSpectatorsHear.
      if (spectator.omniscient) continue;
      // Members (pregame spectators, spectator chat) already heard this as
      // recipients. A second copy showed every quote twice.
      if (quote.recipients && quote.recipients.indexOf(spectator) != -1)
        continue;

      spectator.hearQuote(quote);
    }
  }

  omniscientSpectatorsSee(event, info) {
    for (let spectator of this.getOmniscientSpectators())
      spectator[event](info);
  }

  spectatorsSeeVote(vote) {
    for (let spectator of this.spectators)
        if (!spectator.omniscient) spectator.seeVote(vote);
  }

  spectatorsSeeUnvote(info) {
    for (let spectator of this.spectators)
        if (!spectator.omniscient) spectator.seeUnvote(info);
  }

  queueAction(action, instant) {
    var delay = action.delay;

    if (this.processingActionQueue && !instant) {
      delay++;
    }

    while (this.actions.length <= delay) this.actions.push(new Queue());

    this.actions[delay].enqueue(action);
  }

  dequeueAction(action, force) {
    for (let i in this.actions) {
      if (!force && this.processingActionQueue && i == 0) continue;

      this.actions[i].remove(action);
    }
  }

  processActionQueue() {
    for (let player of this.players) player.queueNonmeetActions();

    this.events.emit("actionsNext", this.actions[0]);
    this.processingActionQueue = true;

    for (let action of this.actions[0]) action.do();

    this.events.emit("afterActions");
    this.actions.push(new Queue());

    for (let i = 1; i < this.actions.length; i++)
      this.actions[i - 1] = this.actions[i];

    this.actions.pop();
    this.processingActionQueue = false;
  }

  instantAction(action, meeting) {
    this.events.emit("instantAction", action);
    action.do();

    if (this.checkGameEnd()) return;

    this.checkAllMeetingsReady();
    this.processDeathQueue();
    this.processExorciseQueue();
    this.processRevealQueue();
    this.processAlertQueue();
    this.processObituaryQueue(`instant-${Date.now()}`);
  }

  // A test branch version of this.makeMeetings()
  // will refactor into makeMeetings when stable
  instantMeeting(meetings, players) {
    const initialized = [];
    const meetingIdsBefore = new Set(
      this.history.getMeetings().map((m) => m.id)
    );

    for (let player of players) {
      player.joinMeetings(meetings);
    }

    const newMeetings = this.history
      .getMeetings()
      .filter((m) => !meetingIdsBefore.has(m.id));

    for (let meetingName in meetings) {
      const options = meetings[meetingName];
      let toMeet = newMeetings.find(
        (m) => m.name === meetingName && m.item === options.item
      );

      if (!toMeet) {
        toMeet = newMeetings.find((m) => m.name === meetingName);
      }

      if (!toMeet) {
        toMeet = this.getMeetingByName(meetingName);
      }

      if (toMeet) {
        toMeet.init();
        initialized.push(toMeet);
      }
    }

    if (this.sendOnlyNewInstantMeetings) this.sendNewMeetings(initialized, players);
    else this.sendMeetings(players);

    if (this.vegKickMeeting !== undefined) {
      this.vegKickMeeting.resetKicks();
    }
  }

  //Game Settings Section

  isDayStart() {
    if (this.getGameSetting("Day Start")) {
      return true;
    }
    return false;
  }

  isWhispers() {
    if (this.getGameSetting("Whispers")) {
      return true;
    }
    return false;
  }

  getWhisperLeakChance() {
    const leakPercentage = this.getGameSetting("Whisper Leak Chance");
    if (leakPercentage) {
      return leakPercentage;
    }
    return 0;
  }

  isMustAct() {
    if (this.getGameSetting("Must Act")) {
      return true;
    }
    return false;
  }

  isMustCondemn() {
    if (this.getGameSetting("Must Condemn")) {
      return true;
    }
    return false;
  }

  getFixedDayLength() {
    const dayLength = this.getGameSetting("Fixed Day Length");
    if (dayLength) {
      return dayLength;
    }
    return 0;
  }

  getFixedNightLength() {
    const nightLength = this.getGameSetting("Fixed Night Length");
    if (nightLength) {
      return nightLength;
    }
    return 0;
  }

  isTimerScaling() {
    if (this.getGameSetting("Scaling Timer")) {
      return true;
    }
    return false;
  }

  getTimerDecayAmount() {
    const decay = this.getGameSetting("Timer Decay");
    if (decay) {
      return decay;
    }
    return 0;
  }

  isNoReveal() {
    if (this.getGameSetting("No Reveal")) {
      return true;
    }
    return false;
  }

  isBroadcastClosedRoles() {
    if (this.getGameSetting("Broadcast Closed Roles")) {
      return true;
    }
    return false;
  }

  isAlignmentOnlyReveal() {
    if (this.getGameSetting("Alignment Only Reveal")) {
      return true;
    }
    return false;
  }

  isHiddenVotes() {
    if (this.getGameSetting("Hidden Votes")) {
      return true;
    }
    return false;
  }

  isTalkingDead() {
    if (this.getGameSetting("Talking Dead")) {
      return true;
    }
    return false;
  }

  isVotingDead() {
    if (this.getGameSetting("Voting Dead")) {
      return true;
    }
    return false;
  }

  isMajorityVoting() {
    if (this.getGameSetting("Majority Voting")) {
      return true;
    }
    return false;
  }

  isRoleSharing() {
    if (this.getGameSetting("Role Sharing")) {
      return true;
    }
    return false;
  }

  isAlignmentSharing() {
    if (this.getGameSetting("Alignment Sharing")) {
      return true;
    }
    return false;
  }

  isPrivateRevealing() {
    if (this.getGameSetting("Private Revealing")) {
      return true;
    }
    return false;
  }

  isPublicRevealing() {
    if (this.getGameSetting("Public Revealing")) {
      return true;
    }
    return false;
  }

  isHiddenConverts() {
    if (this.getGameSetting("Hidden Conversions")) {
      return true;
    }
    return false;
  }

  isSilentMafia() {
    if (this.getGameSetting("Silent Mafia")) {
      return true;
    }
    return false;
  }

  isSilentCult() {
    if (this.getGameSetting("Silent Cult")) {
      return true;
    }
    return false;
  }

  isDisorganizedMafia() {
    if (this.getGameSetting("Disorganized Mafia")) {
      return true;
    }
    return false;
  }

  isDisorganizedCult() {
    if (this.getGameSetting("Disorganized Cult")) {
      return true;
    }
    return false;
  }

  isCleansingDeaths() {
    if (this.getGameSetting("Cleansing Deaths")) {
      return true;
    }
    return false;
  }

    isPostConvertDeathReveals() {
    if (this.getGameSetting("Sensible Death Reveals")) {
      return true;
    }
    return false;
  }

  isLastWills() {
    if (this.getGameSetting("Last Wills")) {
      return true;
    }
    return false;
  }

  isHostileVsMafia() {
    if (this.getGameSetting("Hostiles Vs Mafia")) {
      return true;
    }
    return false;
  }

  isCultVsMafia() {
    if (this.getGameSetting("Competing Evil Factions")) {
      return true;
    }
    return false;
  }

  getGameSetting(gameSetting) {
    //Object.entries(gameSettingData[this.type]).map((m) => m[1].in)
    if (this.setup.gameSettings && gameSetting in this.setup.gameSettings) {
      return this.setup.gameSettings[gameSetting];
    }
    return null;
  }

  //End Game Settings Section

  isNoVeg() {
    return this.noVeg;
  }

  isNoAct() {
    return false;
  }

  isKudosEligible() {
    return this.ranked || this.competitive || this.hasTestBots();
    //return true;
  }

  // A dev test bot (the Test button / "?bot") was ever seated in this game.
  // Guests don't count. Such a game is a test run: kudos are on in test mode
  // and never saved, and nothing that counts is recorded.
  hasTestBots() {
    return (
      !!this.hadBots ||
      this.players.filter((p) => isTestBotPlayer(p)).length > 0
    );
  }

  // A game with a test bot in it must not change any player's score: no
  // skill rating, no fortune/points, no competitive scoring, no setup/role
  // win stats, no player win/loss stats, no ranked-only rewards, no hearts.
  countsForRankings() {
    return !this.hasTestBots();
  }

  // Daily challenges don't pay or advance in a bot game.
  dailyChallengesAllowed() {
    return !this.hasTestBots();
  }

  // Opens postgame kudos voting for ranked/competitive games that ended in a
  // real win/loss. Safe to call more than once.
  startKudosVote() {
    if (this.kudosVote !== undefined) return;
    this.kudosVote = null;
    // No kudos in tutorial games.
    if (this.tutorial || this.tutorialSettings) return;

    if (!this.isKudosEligible() || !this.winners) return;
    const info = this.winners.getWinnersInfo();
    if (
      !isWinLossResult({
        winnerGroups: info.groups,
        winnerPlayerIds: info.players,
        meteor: this.MeteorLanded,
      })
    )
      return;

    // Every player who was dealt a role can receive kudos, including those
    // who left before the game ended (e.g. died and left from the
    // graveyard). Only players still in the lobby (and not bots) can vote.
    const candidates = [];
    for (let player of this.players) {
      if (!this.originalRoles[player.id]) continue;
      candidates.push({
        id: player.id,
        alignment: this.getKudosAlignment(player),
      });
    }
    if (candidates.length == 0) return;

    // In a bot game (test mode) bots vote too; nothing is saved.
    // Guests never vote (no account), test bots only in test mode.
    const testMode = this.hasTestBots();
    const voters = this.players
      .filter((p) => !p.left && (!p.isBot || (testMode && isTestBotPlayer(p))))
      .map((p) => p.id);

    this.kudosVote = new KudosVote({ candidates, voters, testMode });
    this.broadcastKudos();
    if (testMode) this.scheduleBotKudosVotes();
  }

  // Test mode: each dev bot casts one vote per row after a short random delay
  // (a bot tab can still vote by hand before then). See pickBotVote.
  scheduleBotKudosVotes(minDelay = 3000, maxDelay = 12000) {
    const vote = this.kudosVote;
    if (!vote || !vote.testMode) return;
    const favorites = {};
    for (const row of vote.rows)
      favorites[row.key] =
        row.candidates[Math.floor(Math.random() * row.candidates.length)];
    this.botKudosTimers = this.botKudosTimers || [];
    for (const player of this.players) {
      if (player.left || !isTestBotPlayer(player)) continue;
      if (!vote.voters.has(player.id)) continue;
      for (const row of vote.rows) {
        const delay = minDelay + Math.random() * (maxDelay - minDelay);
        this.botKudosTimers.push(
          setTimeout(() => {
            try {
              if (this.kudosVote !== vote || player.left) return;
              const mine = vote.ballots[player.id];
              if (mine && row.key in mine) return; // voted by hand already
              this.castKudosVote(
                player,
                row.key,
                pickBotVote(row.candidates, player.id, favorites[row.key])
              );
            } catch (e) {
              logger.warn(
                `bot kudos vote failed for game ${this.id}: ${e.message}`
              );
            }
          }, delay)
        );
      }
    }
  }

  // A voter who leaves the postgame is dropped from every row they have not
  // voted in (see KudosVote.removeVoter). Votes they already cast stay.
  // Dropping them can settle a row immediately: remaining() no longer counts
  // them, so evaluateKudos can lock a winner in as soon as nobody left can
  // change the outcome.
  kudosVoterLeft(player) {
    if (!this.kudosVote || !this.finished || this.postgameOver) return;
    try {
      if (!this.kudosVote.voters.has(player.id)) return;
      this.kudosVote.removeVoter(player.id);
      this.evaluateKudos(false);
      this.broadcastKudos();
    } catch (e) {
      logger.warn(`kudos leave failed for game ${this.id}: ${e.message}`);
    }
  }

  // A voter whose socket closed in postgame and who hasn't reconnected
  // after the grace time has left, as far as kudos go.
  scheduleKudosDisconnect(player, socket, graceMs = KUDOS_DISCONNECT_GRACE_MS) {
    if (!this.kudosVote || !this.finished || this.postgameOver) return;
    if (!this.kudosVote.voters.has(player.id)) return;
    this.botKudosTimers = this.botKudosTimers || [];
    this.botKudosTimers.push(
      setTimeout(() => {
        if (player.socket === socket) this.kudosVoterLeft(player);
      }, graceMs)
    );
  }

  // Kudos timers (bot votes, disconnect grace) live outside this.timers so a
  // state change can't cancel them; they stop with the postgame.
  clearBotKudosTimers() {
    if (!this.botKudosTimers) return;
    this.botKudosTimers.forEach(clearTimeout);
    this.botKudosTimers = [];
  }

  // Coins for kudos voting (see KudosVote.voterCoins), by player id, after
  // the final settlement. Bot games (test mode) pay nothing.
  kudosVoterCoins() {
    if (!this.kudosVote || !this.kudosVote.finalized) return {};
    if (this.kudosVote.testMode || this.hasTestBots()) return {};
    return this.kudosVote.voterCoins();
  }

  // Tells each voter still here what voting earned them (or would have, in
  // test mode).
  alertKudosVoterCoins() {
    if (!this.kudosVote || !this.kudosVote.finalized) return;
    const test = this.kudosVote.testMode || this.hasTestBots();
    const coins = this.kudosVote.voterCoins();
    for (const playerId in coins) {
      const player = this.players[playerId];
      if (!player || player.left || player.isBot) continue;
      const n = coins[playerId];
      const what = `${n} coin${n === 1 ? "" : "s"} for kudos voting`;
      player.sendAlert(
        test
          ? `Test mode: you would have earned ${what}.`
          : `You earned ${what}!`
      );
    }
  }

  // User ids to save as kudos receivers when the postgame closes. Bot games
  // (test mode) save nothing: no kudosReceivers, no user kudos increments.
  kudosReceiverUserIds() {
    if (!this.kudosVote || this.kudosVote.testMode || this.hasTestBots())
      return [];
    return this.kudosVote
      .awardedIds()
      .map((id) => this.players[id])
      .filter((p) => p && p.user && !p.isBot)
      .map((p) => p.user.id);
  }

  getKudosAlignment(player) {
    try {
      if (player.role && player.role.alignment) return player.role.alignment;
      return this.getRoleAlignment(this.originalRoles[player.id]);
    } catch (e) {
      return "Independent";
    }
  }

  broadcastKudos() {
    if (!this.kudosVote) return;
    for (let player of this.players)
      if (!player.left)
        player.send("kudos", this.kudosVote.stateFor(player.id));
    for (let spectator of this.spectators)
      spectator.send("kudos", this.kudosVote.stateFor(spectator.id));
  }

  castKudosVote(player, rowKey, target) {
    if (this.tutorial || this.tutorialSettings) return;
    if (!this.kudosVote || !this.finished || this.postgameOver) return;

    const error = this.kudosVote.castVote(player.id, rowKey, target);
    if (error) player.sendAlert(error);
    else this.evaluateKudos(false);

    player.send("kudos", this.kudosVote.stateFor(player.id));
  }

  // Awards anyone who is now guaranteed kudos (or, with `final`, settles
  // every row on the votes cast so far).
  evaluateKudos(final) {
    if (!this.kudosVote) return [];
    const fresh = this.kudosVote.evaluate(final);

    for (let playerId of fresh) {
      const player = this.players[playerId];
      if (!player) continue;
      this.sendAlert(
        `${player.name} has received kudos!`,
        undefined,
        undefined,
        ["info"]
      );
    }

    if (fresh.length > 0 || final) this.broadcastKudos();
    return fresh;
  }

  achievementsAllowed() {
    // Achievements are only earned in ranked/competitive games, and a game
    // with a bot in it doesn't count.
    return (this.ranked || this.competitive) && this.countsForRankings();
    //return true;
  }

  canSuggestSetup() {
    if (this.competitive == true) return false;
    if (this.started == true) return false;
    if (this.finished == true) return false;
    return true;
  }

  async suggestSetup(setupID, player) {
    if (!player) return;
    if (player.left || this.players[player.id] !== player) return;

    if (this.canSuggestSetup() != true) {
      player.sendAlert(`A setup cannot be suggested right now.`);
      return;
    }

    let setup = setupID ? await models.Setup.findOne({ id: setupID }) : null;

    // The lookup yields; the lobby can start, fill, or lose this player.
    if (this.canSuggestSetup() != true) {
      player.sendAlert(`A setup cannot be suggested right now.`);
      return;
    }
    if (player.left || this.players[player.id] !== player) return;

    if (!setup || !setup.total) {
      player.sendAlert(`Setup not found.`);
      return;
    }

    if (setup.gameType != this.type) {
      player.sendAlert(`The setup must be a ${this.type} setup.`);
      return;
    }

    if (setup.total < this.players.length) {
      player.sendAlert(
        `The setup must have at least ${this.players.length} players.`
      );
      return;
    }

    const fixedPlayerTotal = constants.fixedPlayerTotals?.[this.type];
    if (
      fixedPlayerTotal != null &&
      Number(setup.total) !== fixedPlayerTotal
    ) {
      player.sendAlert(
        `${this.type} only supports ${fixedPlayerTotal}-player setups.`
      );
      return;
    }

    if (
      this.type === "Bounce" &&
      this.teams >= 2 &&
      Number(setup.total) < this.teams
    ) {
      player.sendAlert(
        `Bounce with ${this.teams} teams needs a setup with at least ${this.teams} players.`
      );
      return;
    }

    if (this.ranked && !setup.ranked) {
      player.sendAlert(`The setup has not been approved for ranked play.`);
      return;
    }

    const userId = this.seatAccountId(player);
    const now = Date.now();
    const windowStart = now - constants.setupSuggestionRateWindowMs;
    const recentSuggestions = (
      this.setupSuggestionTimes.get(userId) || []
    ).filter((time) => time > windowStart);
    if (recentSuggestions.length >= constants.setupSuggestionRateLimit) {
      const retryAfterSeconds = Math.max(
        1,
        Math.ceil(
          (recentSuggestions[0] +
            constants.setupSuggestionRateWindowMs -
            now) /
            1000
        )
      );
      player.sendAlert(
        `You can only suggest ${constants.setupSuggestionRateLimit} setups per minute. Try again in ${retryAfterSeconds}s.`
      );
      return;
    }
    recentSuggestions.push(now);
    this.setupSuggestionTimes.set(userId, recentSuggestions);

    const message = new Message({
      content: `${player.name} suggested the setup: ${setup.name} (${setup.total} players)`,
      game: this,
      isServer: true,
      setupSuggestion: {
        setupId: setup.id || setupID,
        setupName: setup.name,
      },
    });
    message.send();
  }

  canChangeSetup() {
    if (this.competitive == true) {
      this.sendAlert(
        `The setup cannot be changed in competitive games.`,
        this.players.filter((p) => p.user.id == this.hostId)
      );
      return false;
    }
    if (this.started == true) {
      this.sendAlert(
        `The setup cannot be changed midgame.`,
        this.players.filter((p) => p.user.id == this.hostId)
      );
      return false;
    }
    if (this.finished == true) {
      return false;
    }
    return true;
  }

  async changeSetup(setupID) {
    if (!setupID) {
      this.sendAlert(
        `The setup not found, enter a valid Setup ID.`,
        this.players.filter((p) => p.user.id == this.hostId)
      );
      return;
    }

    if (this.canChangeSetup() != true) {
      return;
    }
    let setup = await models.Setup.findOne({
      id: setupID,
    });
    /*.select(
        "id gameType name roles closed useRoleGroups roleGroupSizes count total -_id"
      );*/
    if (setup && setup.total) {
      //setup = setup.toJSON();
      if (setup.total < this.players.length) {
        this.sendAlert(
          `The setup must have at least ${this.players.length} players.`,
          this.players.filter((p) => p.user.id == this.hostId)
        );
        return;
      }
      if (setup.gameType != this.type) {
        this.sendAlert(
          `The setup must be a ${this.type} setup.`,
          this.players.filter((p) => p.user.id == this.hostId)
        );
        return;
      }
      const fixedPlayerTotal = constants.fixedPlayerTotals?.[this.type];
      if (
        fixedPlayerTotal != null &&
        Number(setup.total) !== fixedPlayerTotal
      ) {
        this.sendAlert(
          `${this.type} only supports ${fixedPlayerTotal}-player setups.`,
          this.players.filter((p) => p.user.id == this.hostId)
        );
        return;
      }
      if (
        this.type === "Bounce" &&
        this.teams >= 2 &&
        Number(setup.total) < this.teams
      ) {
        this.sendAlert(
          `Bounce with ${this.teams} teams needs a setup with at least ${this.teams} players.`,
          this.players.filter((p) => p.user.id == this.hostId)
        );
        return;
      }
      if (this.ranked && !setup.ranked) {
        this.sendAlert(
          `The setup has not been approved for ranked play.`,
          this.players.filter((p) => p.user.id == this.hostId)
        );
        return;
      }
      this.setup = setup.toJSON();
      this.setup.roles = JSON.parse(this.setup.roles);
      if (this.type == "Mafia") {
        this.noDeathLimit = this.setup.noDeathLimit;
        this.ForceMustAct = this.setup.ForceMustAct;
        this.EventsPerNight = this.setup.EventsPerNight;
        this.NoEventChance = Math.min(
          100,
          Math.max(
            0,
            Math.round(Number(this.setup && this.setup.NoEventChance) || 0)
          )
        );
        this.GameEndEvent = this.setup.GameEndEvent;
        //Timer Stuff
    this.TimerDecayAmount = this.getTimerDecayAmount() * 1000 * 60;
    this.BaseDayLength = this.OptionsDayLength;
    this.BaseNightLength = this.OptionsNightLength;
    if (this.getFixedDayLength() > 0) {
      this.BaseDayLength = this.getFixedDayLength() * 1000 * 60;
    }
    if (this.getFixedNightLength() > 0) {
      this.BaseNightLength = this.getFixedNightLength() * 1000 * 60;
    }
        for(let state of this.states){
          if(state.name == "Day"){
            state.length = this.BaseDayLength;
          }
          if(state.name == "Night"){
            state.length = this.BaseNightLength;
          }
        }
        
      } else if (this.type == "Texas Hold Em") {
        this.hasHost = this.setup.roles[0]["Host:"];
      } else if (this.type == "Cheat") {
        this.hasHost = this.setup.roles[0]["Host:"];
      } else if (this.type == "Ratscrew") {
        this.hasHost = this.setup.roles[0]["Host:"];
      } else if (this.type == "Liars Dice") {
        this.hasHost = this.setup.roles[0]["Host:"];
      } else if (this.type == "Wacky Words") {
        this.applySetupFlags();
      } else if (this.type == "Spot It") {
        this.isWell = this.setup.roles?.[0]?.["Welldigger:"] > 0;
      } else if (this.type == "Draw It") {
        // TODO Wave 8 verify: Draw It currently has no host/optional-role flags
        // to mirror; setup-time flags (if any) would be wired here. Settings
        // like roundAmt/wordDeckId are read from options.settings in DrawItGame.
      }

      this.sendAlert(`The setup has been changed to ${this.setup.name}.`);
      // Set game in progress in redis db
      redis.setGameSetup(this.id, setupID, this.setup.total);
      this.broadcast("setup", this.getSetupInfo());
      this.checkGameStart();
    } else {
      this.sendAlert(
        `Setup not found.`,
        this.players.filter((p) => p.user.id == this.hostId)
      );
    }
  }

  checkGameEnd() {
    var [finished, winners] = this.checkWinConditions();

    if (finished) this.endGame(winners);

    return finished;
  }

  checkWinConditions() {
    return [false];
  }

  getGameTypeOptions() {
    return {};
  }

  immediateEnd() {
    this.endNow = true;

    // Clear current timers
    this.clearTimers();

    // Finish all meetings and take actions
    this.finishMeetings();

    // Take snapshot of roles
    this.history.recordAllRoles();

    // Take snapshot of dead players
    this.history.recordAllDead();

    var winners = new Winners(this);
    winners.addGroup("No one");
    this.endGame(winners);
  }

  async endGame(winners) {
    try {
      if (this.finished) return;

      const winnersInfo = winners.getWinnersInfo();

      this.finished = true;
      this.gameEndedAt = Date.now();
      // Count the result now, before a guest can leave the postgame and take
      // a new seat. Waiting for the postgame meeting to close was too late.
      await this.recordGuestGamesPlayed();
      this.clearTimers();
      if (this.competitive && this.competitiveRound && !this.isTest) {
        const { season, number } = this.competitiveRound;
        await redis.markCompetitiveResultPending(season, number, this.id, this.gameEndedAt)
          .catch((err) => logger.error(err));
      }

      await this.flushIntegrityRefund().catch((e) =>
        logger.warn(
          `flushIntegrityRefund failed for game ${this.id}: ${e.message}`
        )
      );

      if (this._tutorialClosing) return;
      this.winners = winners;
      this.currentState = -2;

      let stateInfo = this.getStateInfo();
      stateInfo.winners = winnersInfo;
      gameEventLog.server(this, "end", winnersInfo);
      await redis.setGameState(this.id, stateInfo.name).catch((e) => logger.error(e));
      if (this._tutorialClosing) return;
      this.broadcastState(stateInfo);
      this.addStateToHistories(stateInfo.name);
      this.addStateExtraInfoToHistories(stateInfo.extraInfo);
      this.broadcast("winners", winnersInfo);
      redis.setWinnersInfo(this.id, winnersInfo);

      this.events.emit("aboutToFinish");

      this.history.recordAllRoles();
      this.history.recordAllDead();
      this.history.recordWinners();

      // Mafia games display win messages in newspapers instead of alerts
      if (this.type !== "Mafia") {
        winners.queueAlerts();
      }
      this.processObituaryQueue("Postgame");
      this.processDeathQueue();
      this.processExorciseQueue();
      this.processRevealQueue();
      this.processAlertQueue();

      for (let player of this.players) {
        this.broadcast("reveal", {
          playerId: player.id,
          role: `${player.role.name}:${player.role.modifier}`,
        });
        player.removeAllEffects();
        if (this.anonymousGame) {
          player.makeNotAnonymous();
        }
      }

      this.players.map((p) => p.send("players", this.getAllPlayerInfo(p)));

      if (this.achievementsAllowed()) {
        for (let player of this.players) {
          if (player.EarnedAchievements.length > 0) {
            for (let x = 0; x < player.EarnedAchievements.length; x++) {
              if (
                !player.user.achievements.includes(player.EarnedAchievements[x])
              ) {
                this.getAchievement(player.EarnedAchievements[x]);
                this.sendAlert(
                  `:star: ${
                    player.name
                  } has Earned the Achievement: ${this.getAchievement(
                    player.EarnedAchievements[x]
                  )}`,
                  undefined,
                  { color: "#d1cdab" }
                );
              }
            }
          }
        }
      }

      for (let player of this.players) {
        if (!this.dailyChallengesAllowed()) break;
        if (player.CompletedDailyChallenges.length > 0) {
          for (let x = 0; x < player.CompletedDailyChallenges.length; x++) {
            //this.getDailyChallenge(player.CompletedDailyChallenges[x]);
            this.sendAlert(
              `:star: ${
                player.name
              } has completed the Daily Challenge: ${this.getDailyChallenge(
                player.CompletedDailyChallenges[x][0],
                player.CompletedDailyChallenges[x][1]
              )}`,
              undefined,
              { color: "#d1cdab" }
            );
          }
        }
      }

      if ((this.ranked || this.competitive) && this.countsForRankings()) {
        await this.adjustSkillRatings();
      }

      if (this.isTest) {
        this.broadcast("finished");
        await redis.deleteGame(this.id);
        return;
      }

      // Start postgame meeting
      this.openPostgameMeeting();

      this.startKudosVote();

      this.createTimer("postgame", this.postgameLength, () =>
        this.endPostgame()
      );
    } catch (e) {
      logger.error(e);
      // this.handleError(e);
    } finally {
      this.ensurePostgameTimer();
    }
  }

  ensurePostgameTimer() {
    if (!this.finished || this.postgameOver || this.isTest || this._tutorialClosing) return;
    if (this.timers.postgame) return;

    try {
      if (!this.postgame) {
        this.openPostgameMeeting();
        this.startKudosVote();
      }

      this.createTimer("postgame", this.postgameLength, () =>
        this.endPostgame()
      );
    } catch (e) {
      logger.error(
        `ensurePostgameTimer failed for game ${this.id}: ${e.message}`
      );
    }
  }

  openPostgameMeeting() {
    this.postgame = this.createMeeting(PostgameMeeting);
    for (const player of this.players)
      if (!player.left && !player.exorcised) this.postgame.join(player, this.postgame);
    for (const spectator of this.spectators) this.restoreSpectatorMeetings(spectator);
    this.postgame.init();
    for (const player of this.postgame.getPlayers()) player.sendMeeting(this.postgame);
    this.broadcastSpectators();
  }

  async penalizePlayerForLeaving(userId) {
    if (this.tutorial) return;
    let leavePenalty = await models.LeavePenalty.findOne({
      userId: userId,
    }).select("level");

    const now = Date.now();

    // Determine the penalty level based on number of violations associated with record (if any) and amount of grace
    const penaltyLevel =
      (leavePenalty ? leavePenalty.level : 0) -
      constants.leavePenaltyForgivenessAmount;
    const isForgiven = penaltyLevel < 0;

    var penaltyMillis =
      constants.leavePenaltyMinimumMillis +
      penaltyLevel * constants.leavePenaltyPerLevelMillis;
    if (penaltyMillis > constants.leavePenaltyMaximumMillis) {
      penaltyMillis = constants.leavePenaltyMaximumMillis;
    }
    if (isForgiven) {
      penaltyMillis = 0;
    }

    const expiresOn = now + constants.leavePenaltyDurationMillis;
    const canPlayAfter = now + penaltyMillis;

    if (!leavePenalty) {
      // No penalty recorded - create a new record
      leavePenalty = new models.LeavePenalty({
        userId: userId,
        expiresOn: expiresOn,
        canPlayAfter: canPlayAfter,
        level: 0,
      });
      await leavePenalty.save();
    } else {
      // Penalty already recorded - update the existing one
      await models.LeavePenalty.updateOne(
        { userId: userId },
        {
          $inc: {
            level: 1,
          },
          $set: {
            expiresOn: expiresOn,
            canPlayAfter: canPlayAfter,
          },
        }
      ).exec();
    }
  }

  /** Ranked/competitive fortune stored by player slot id (string-normalized). */
  getPointsEarnedForPlayer(playerId) {
    if (playerId == null) return undefined;
    const m = this.pointsEarnedByPlayers;
    return m[playerId] ?? m[String(playerId)];
  }

  /**
   * Fortune payouts use one "faction" bucket per player, aligned with
   * captureStartingFactions — role name for most independents (e.g. Warlock).
   * (Misfortune has been scrapped; losers earn 0 fortune.)
   */
  computeFortuneMemberFaction(playerId) {
    const roleKey = this.originalRoles[playerId];
    if (!roleKey) return null;
    const roleName = roleKey.split(":")[0];
    const alignment = this.getRoleAlignment(roleName);
    const alignmentIsFaction =
      alignment === "Village" ||
      alignment === "Mafia" ||
      alignment === "Cult";
    const player = this.getPlayer(playerId);
    let factionName;
    if (alignmentIsFaction) {
      factionName = player ? player.faction || alignment : alignment;
      if (factionName === "Independent") {
        factionName = alignment;
      }
    } else {
      factionName = roleName;
    }
    if (factionName === "Traitor") {
      factionName = "Mafia";
    }
    return factionName;
  }

  captureStartingFactions() {
    this.startingFactions = {};
    for (let playerId in this.originalRoles) {
      const player = this.getPlayer(playerId);
      if (!player) continue;
      const factionName = this.computeFortuneMemberFaction(playerId);
      if (factionName) this.startingFactions[playerId] = factionName;
    }
  }

  async adjustSkillRatings() {
    try {
      const setup = await models.Setup.findOne({ id: this.setup.id }).select(
        "id _id version"
      );
      const winnerIds = new Set(
        (this.winners.getPlayers() || []).map((id) => String(id))
      );

      if (!setup) {
        logger.error("Failed to record stats because setup was null.");
        return;
      }

      const setupVersionDoc = await models.SetupVersion.findOne({
        setup: new ObjectID(setup._id),
        version: this.setup.version || 0,
      })
        .select("setupStats")
        .lean();

      const alignmentWinRates = fortunePoints.alignmentRowsToWinRateMap(
        setupVersionDoc && setupVersionDoc.setupStats
      );

      const memberFactions = {};
      for (let playerId in this.originalRoles) {
        const factionName = this.computeFortuneMemberFaction(playerId);
        if (factionName) memberFactions[playerId] = factionName;
      }

      const factionNames = [
        ...new Set(Object.values(memberFactions)),
      ].sort();

      const winningFactions = [
        ...new Set(
          Object.entries(memberFactions)
            .filter(([pid]) => winnerIds.has(String(pid)))
            .map(([, faction]) => faction)
        ),
      ];

      const { pointsWonByFactions, pointsLostByFactions } =
        fortunePoints.computeFactionFortunePoints({
          factionNames,
          winningFactions,
          alignmentWinRates,
          K: constants.fortunePointsNominalK,
        });

      const maxEarnedPoints = constants.fortunePointsNominalK * 20;
      for (let playerId in this.originalRoles) {
        const faction = memberFactions[playerId];
        if (!faction) {
          logger.warn(
            `adjustSkillRatings: missing fortune faction for player ${playerId}`
          );
          continue;
        }

        const player = this.getPlayer(playerId);
        const playerWon = winnerIds.has(String(playerId));

        let pointsEarnedByPlayer = playerWon
          ? pointsWonByFactions[faction]
          : pointsLostByFactions[faction];
        if (pointsEarnedByPlayer == null || Number.isNaN(pointsEarnedByPlayer)) {
          logger.warn(
            `adjustSkillRatings: missing points table entry for faction ${faction} (player ${playerId})`
          );
          pointsEarnedByPlayer = 0;
        }

        let hadRareCap = pointsEarnedByPlayer > maxEarnedPoints;
        if (hadRareCap) {
          pointsEarnedByPlayer = maxEarnedPoints;
        }

        const signedPoints = playerWon
          ? pointsEarnedByPlayer
          : -pointsEarnedByPlayer;
        this.pointsEarnedByPlayers[String(playerId)] = signedPoints;

        if (playerWon && player) {
          if (hadRareCap) {
            this.sendAlert(
              `${player.name} just earned ${pointsEarnedByPlayer} fortune!!`,
              undefined,
              undefined,
              ["info"]
            );
          } else {
            player.sendAlert(
              `You have earned ${pointsEarnedByPlayer} fortune!`,
              undefined,
              undefined,
              ["info"]
            );
          }
        }
      }
    } catch (e) {
      logger.error("Error adjusting skill ratings: ", e);
      return {};
    }
  }

  async recordSetupStats(setup) {
    try {
      if (!setup) {
        logger.error("Failed to record stats because setup was null.");
        return;
      }

      var setupVersionNum = setup.version || 0;

      let setupVersion = await models.SetupVersion.findOne({
        setup: new ObjectID(setup._id),
        version: setupVersionNum,
      }).select("_id");

      if (!setupVersion) {
        // If version doesn't yet exist, create one
        logger.info("Migrating setup statistics to setup version object");

        // Try to inherit these deprecated fields from the setup
        var legacyRolePlays = setup.rolePlays;
        var legacyRoleWins = setup.roleWins;
        var legacyPlayed = setup.played;

        setupVersion = new models.SetupVersion({
          version: setupVersionNum,
          setup: new ObjectID(setup._id),
          changelog: "",
          rolePlays: legacyRolePlays || {},
          roleWins: legacyRoleWins || {},
          played: legacyPlayed || 0,
        });
        await setupVersion.save();
      }

      const playersGone = Object.values(this.playersGone || {});
      const hasLeaver = playersGone.some(
        (p) => p && this.originalRoles[p.id]
      );
      if (this.hadVegKill || hasLeaver) {
        if (this.hadVegKill) {
          await models.SetupVersion.updateOne(
            { _id: new ObjectID(setupVersion._id) },
            { $inc: { "setupStats.totalVegs": 1 } }
          ).exec();
        }
        return;
      }

      const gameTypeTag = this.competitive
        ? "competitive"
        : this.ranked
          ? "ranked"
          : "unranked";
      const lengthMs = Math.max(
        0,
        Date.now() - (this.startTime || Date.now())
      );
      const winners = new Set(this.winners.getPlayers());

      // Bucket by FINAL role at game end, not the player's starting role.
      // A player who converted (e.g. Village → Cult) and won with their new
      // team should credit that team — otherwise the starting faction picks
      // up a win it didn't earn, inflating its win rate on this setup.
      const finalRoleByPlayer = {};
      for (const playerId in this.originalRoles) {
        const player = this.players[playerId];
        let roleName, modifier, alignment;
        if (player && player.role) {
          roleName = player.role.name;
          modifier = player.role.modifier;
          alignment = player.role.alignment;
        } else {
          const original = this.originalRoles[playerId];
          [roleName, modifier] = original.split(":");
          alignment = this.getRoleAlignment(roleName);
        }
        finalRoleByPlayer[playerId] = { roleName, modifier, alignment };
      }

      const factionToPlayers = {};
      for (const playerId in finalRoleByPlayer) {
        const { roleName, alignment } = finalRoleByPlayer[playerId];
        const alignmentIsFaction =
          alignment === "Village" ||
          alignment === "Mafia" ||
          alignment === "Cult";
        let factionName = alignmentIsFaction ? alignment : roleName;
        if (factionName === "Traitor") factionName = "Mafia";
        if (!factionToPlayers[factionName]) factionToPlayers[factionName] = [];
        factionToPlayers[factionName].push(playerId);
      }

      var rolePlays = {};
      var alignmentPlays = {};
      var roleWins = {};
      var alignmentWins = {};

      for (let playerId in finalRoleByPlayer) {
        const { roleName, alignment } = finalRoleByPlayer[playerId];

        if (rolePlays[roleName] == null) rolePlays[roleName] = 0;
        if (alignmentPlays[alignment] == null) alignmentPlays[alignment] = 0;

        rolePlays[roleName]++;
        alignmentPlays[alignment]++;
      }

      for (let playerId of this.winners.getPlayers()) {
        if (!finalRoleByPlayer[playerId]) {
          continue;
        }

        const { roleName, alignment } = finalRoleByPlayer[playerId];

        if (roleWins[roleName] == null) roleWins[roleName] = 0;
        if (alignmentWins[alignment] == null) alignmentWins[alignment] = 0;

        roleWins[roleName]++;
        alignmentWins[alignment]++;
      }

      var increments = {};
      Object.keys(rolePlays).forEach(function (key) {
        increments[`rolePlays.${key}`] = rolePlays[key];
      });
      Object.keys(roleWins).forEach(function (key) {
        increments[`roleWins.${key}`] = roleWins[key];
      });
      Object.keys(alignmentPlays).forEach(function (key) {
        increments[`alignmentPlays.${key}`] = alignmentPlays[key];
      });
      Object.keys(alignmentWins).forEach(function (key) {
        increments[`alignmentWins.${key}`] = alignmentWins[key];
      });

      if ("dayCount" in this) {
        increments[`dayCountWins.${this.dayCount}`] = 1;
      }

      // Fixed-size aggregates instead of unbounded $push of per-game rows.
      // Competitive seasons concentrate play on few setups; row arrays were
      // loading multi-MB setupStats into memory every game end (fortune calc).
      const sanitizeStatKey = (key) =>
        String(key == null ? "" : key).replace(/[.$]/g, "_");

      for (const f of Object.keys(factionToPlayers)) {
        const anyWon = factionToPlayers[f].some((pid) => winners.has(pid));
        const safeF = sanitizeStatKey(f);
        const base = `setupStats.alignmentAgg.${safeF}.${gameTypeTag}`;
        increments[`${base}.games`] = (increments[`${base}.games`] || 0) + 1;
        if (anyWon) {
          increments[`${base}.wins`] = (increments[`${base}.wins`] || 0) + 1;
        }
      }

      for (const playerId in finalRoleByPlayer) {
        const { roleName, modifier } = finalRoleByPlayer[playerId];
        const roleKey = sanitizeStatKey(
          modifier ? `${roleName}:${modifier}` : roleName
        );
        const won = winners.has(playerId);
        const base = `setupStats.roleAgg.${roleKey}.${gameTypeTag}`;
        increments[`${base}.games`] = (increments[`${base}.games`] || 0) + 1;
        if (won) {
          increments[`${base}.wins`] = (increments[`${base}.wins`] || 0) + 1;
        }
      }

      const lengthBase = `setupStats.lengthAgg.${gameTypeTag}`;
      increments[`${lengthBase}.count`] =
        (increments[`${lengthBase}.count`] || 0) + 1;
      increments[`${lengthBase}.sumMs`] =
        (increments[`${lengthBase}.sumMs`] || 0) + lengthMs;

      await models.SetupVersion.updateOne(
        { _id: new ObjectID(setupVersion._id) },
        {
          $inc: {
            ...increments,
            played: 1,
          },
        }
      ).exec();
    } catch (e) {
      logger.error("Error recording setup statistics: ", e);
    }
  }

  async getBoundCompetitiveRound() {
    if (!this.competitiveRound) return null;
    const { season, number } = this.competitiveRound;
    return models.CompetitiveRound.findOne({ season, number }).lean();
  }

  async recordCompetitiveCompletions(gameDbId, endedAt) {
    try {
      const currentRound = await this.getBoundCompetitiveRound();
      if (!isRoundScoreable(currentRound, endedAt)) return;
      const seasonNumber = currentRound.season;
      const day = Math.floor((endedAt - Date.parse(currentRound.startDate)) / UTC_DAY_MS) + 1;

      console.log(
        `[recordCompetitiveCompletions]: Game ${this.id} completed for season ${seasonNumber} round ${currentRound.number} day ${day}`
      );
      const rows = [];
      for (const player of this.players) {
        const earned = this.getPointsEarnedForPlayer(player.id);
        if (!player.isBot && earned !== undefined) {
          rows.push({
            userId: player.user.id,
            game: gameDbId,
            season: seasonNumber,
            round: currentRound.number,
            day,
            points: Math.max(0, earned),
          });
        }
      }
      if (!rows.length) return;
      await models.CompetitiveGameCompletion.insertMany(rows);
      await competitive.checkFortuneHammerAndEndOpenPhase(seasonNumber, currentRound, endedAt);
    } catch (e) {
      logger.error("Error recording competitive completion: ", e);
    }
  }

  static buildNumericIncrements(before, after, prefix) {
    return dbStats.buildNumericIncrements(before, after, prefix);
  }

  buildStatsIncrements(player) {
    return dbStats.buildNumericIncrements(
      player.user.initialStats || {},
      player.user.stats || {},
      "stats"
    );
  }

  /**
   * Recompute win rates from persisted stats. Intentionally decoupled from
   * in-game stat snapshots so concurrent games cannot clobber each other.
   */
  static async refreshUserWinRates(userId) {
    try {
      const user = await models.User.findOne({ id: userId })
        .select("stats")
        .lean();
      if (!user) return;

      const rateUpdates = dbStats.getWinRateUpdates(user.stats);
      if (Object.keys(rateUpdates).length === 0) return;

      await models.User.updateOne({ id: userId }, { $set: rateUpdates }).exec();
    } catch (e) {
      logger.warn(`refreshUserWinRates failed for ${userId}: ${e.message}`);
    }
  }

  async finalizePostgameCleanup() {
    if (this._postgameCleanupDone) return;
    if (this.isTutorial()) this.stopTutorialLifecycle();

    this._postgameCleanupDone = true;
    this.postgameOver = true;
    this.clearTimers();
    this.broadcast("finished");

    try {
      await redis.deleteGame(this.id);
    } catch (e) {
      logger.error(
        `finalizePostgameCleanup deleteGame failed for game ${this.id}: ${e.message}`
      );
    }

    for (let player of this.players)
      if (!player.left) player.user.disconnect();

    // Drop EventEmitter listeners so role/card closures cannot retain the game
    // after it is removed from the process-local `games` map (GC help).
    try {
      if (this.events && typeof this.events.removeAllListeners === "function") {
        this.events.removeAllListeners();
      }
    } catch (e) {
      /* ignore */
    }

    gameEventLog.close(this);
    delete games[this.id];
    deprecationCheck();
  }

  /**
   * Single-flight entry: concurrent callers (postgame timer, all-players-left,
   * ensurePostgameTimer recreation) share one run so ranked payouts / Game
   * saves / skill ratings cannot be applied multiple times.
   */
  // Guest game limit bookkeeping. Clients refresh their user when they receive
  // the `finished` event to decide whether the sign-up wall has been reached,
  // so the finished-game count is persisted before that event is broadcast; the
  // full postgame save in _doEndPostgame runs afterwards. If this early write
  // fails, _doEndPostgame still increments the counter for that player.
  async recordGuestGamesPlayed() {
    if (this._guestGamesCountAttempted) return;
    this._guestGamesCountAttempted = true;
    if (this.isTest || this.isTutorial() || !this.countsForRankings()) return;
    const userIds = new Set();
    for (const player of this.players) {
      if (player.isBot || !player.user || !player.user.guest) continue;
      const userId = accountIdOf(player);
      if (userId) userIds.add(userId);
    }
    const failedIds = new Set();
    for (const userId of userIds) {
      try {
        await models.User.updateOne(
          { id: userId, guest: true },
          { $inc: { guestGamesPlayed: 1 } }
        ).exec();
      } catch (e) {
        failedIds.add(userId);
        logger.warn(`recordGuestGamesPlayed failed for ${userId}: ${e.message}`);
      }
    }
    this._guestGamesFailedIds = failedIds;
    this._guestGamesRecorded = failedIds.size === 0;
  }

  async endPostgame() {
    if (this._tutorialClosing) return this._cancelPromise;
    if (this._postgameCleanupDone) return this._endPostgamePromise;
    if (this._endPostgameStarted) return this._endPostgamePromise;

    // Claim synchronously before any await / nested work so re-entrant
    // callers cannot start a second persist path.
    this._endPostgameStarted = true;
    this.postgameOver = true;
    if (this.isTutorial()) this.stopTutorialLifecycle();
    this.clearTimers();
    this.clearBotKudosTimers();
    await this.recordGuestGamesPlayed();
    this.broadcast("finished");

    this._endPostgamePromise = this._doEndPostgame();
    return this._endPostgamePromise;
  }

  async _doEndPostgame() {
    let kudosUserIds = [];
    let kudosCoins = {};

    try {
      // A full archive backfill rewrites all rating state; pause rated-game
      // finalization until it finishes so the game is rated against the new
      // state instead of racing the rebuild.
      if (this.ranked || this.competitive) {
        await skillRating.waitForRatingBackfillUnlock();
      }
      if (this.tutorialSettings) {
        // Tutorials never count: no Game record, stats, ratings, hearts,
        // coins or playedGame. Only tutorialCompleted is set (at game end).
        this._postgamePersisted = true;
      }
      if (!this._postgamePersisted) {
        if (this.kudosVote) {
          try {
            this.evaluateKudos(true);
            kudosUserIds = this.kudosReceiverUserIds();
            kudosCoins = this.kudosVoterCoins();
            this.alertKudosVoterCoins();
          } catch (e) {
            logger.warn(
              `endPostgame kudos failed for game ${this.id}: ${e.message}`
            );
          }
        }

        var setup = await models.Setup.findOne({ id: this.setup.id }).select(
          "id version rolePlays roleWins played"
        );

        const countsForRankings = this.countsForRankings();
        if (countsForRankings) this.recordSetupStats(setup);
        else await this.refundHeartsForBotGame();

        var history = this.history.getHistoryInfo(null, true);
        var users = [];
        var playersGone = Object.values(this.playersGone);
        var allPlayers = this.players.concat(playersGone);

        // Filter to only include players who were assigned roles (i.e., were in the game when it started)
        var players = allPlayers.filter((p) => this.originalRoles[p.id]);

        let playerIdMap = {};
        let playerAlignmentMap = {};
        let playerRoleMap = {};
        for (let player of players) {
          const roleName = this.originalRoles[player.id].split(":")[0];
          const alignment = this.getRoleAlignment(roleName);

          let userId = player.userId || player.user.id;
          let user = await models.User.findOne({ id: userId }).select("_id");
          playerIdMap[userId] = player.id;
          playerAlignmentMap[userId] = alignment;
          playerRoleMap[userId] = roleName;

          users.push(user ? user._id : null);
        }
        let spectators = [];
        let spectatorIdMap = {};

        for (let spec of this.spectatorsOld) {
          let userId = spec.userId || spec.user.id;
          let user = await models.User.findOne({ id: userId }).select("_id");
          spectatorIdMap[userId] = spec.id;
          spectators.push(user ? user._id : null);
        }

        var playerNames = players.map((p) => p.name);
        var playerIds = players.map((p) => p.id);
        var spectatorIds = this.spectatorsOld.map((p) => p.id);
        var spectatorNames = this.spectatorsOld.map((p) => p.name);

        // Only include players who left and had roles assigned
        var playersLeft = playersGone.filter((p) => this.originalRoles[p.id]);

        const spectatorHistory = this.spectatorsOld.length
          ? this.spectatorHistory.getSpectatorTranscript()
          : undefined;
        var game = new models.Game({
          id: this.id,
          type: this.type,
          lobby: this.lobby,
          lobbyName: this.lobbyName,
          setup: setup._id,
          users: users,
          players: playerIds,
          spectatorsUsers: spectators,
          spectators: spectatorIds,
          spectatorNames: spectatorNames,
          left: playersLeft.map((p) => p.id),
          names: playerNames,
          winners: this.winners.players.map((p) => p.id),
          winnersInfo: this.winners.getWinnersInfo(),
          playerIdMap: JSON.stringify(playerIdMap),
          playerAlignmentMap: JSON.stringify(playerAlignmentMap),
          playerRoleMap: JSON.stringify(playerRoleMap),
          spectatorIdMap: JSON.stringify(spectatorIdMap),
          // Seats that left during pregame, so review can name the messages
          // they left behind (their pregame chat keeps the old seat id).
          pastPregamePlayers: JSON.stringify(this.pastPregamePlayers || {}),
          history: JSON.stringify(history),
          spectatorHistory,
          startTime: this.startTime,
          endTime: this.gameEndedAt ?? Date.now(),
          ranked: this.ranked,
          competitive: this.competitive,
          originalRanked: this.originalRanked,
          originalCompetitive: this.originalCompetitive,
          lobbyNameCustom: this.lobbyNameCustom,
          private: this.private,
          guests: this.guests,
          spectating: this.spectating,
          readyCheck: this.readyCheck,
          noVeg: this.noVeg,
          hadVeg: !!this.hadVegKill,
          hadBots: !countsForRankings,
          setupVersion:
            this.setup.version != null ? this.setup.version : null,
          setupStatsBackfilled: true,
          kudosReceiver: kudosUserIds[0] || "",
          kudosReceivers: kudosUserIds,
          stateLengths: this.stateLengths,
          gameTypeOptions: JSON.stringify(this.getGameTypeOptions()),
          anonymousGame: this.anonymousGame,
          anonymousDeck: this.anonymousDeck,
        });
        const gameDocument = await game.save();
        if (this.competitive && countsForRankings) {
          await this.recordCompetitiveCompletions(gameDocument._id, gameDocument.endTime);
        }

        if (countsForRankings) {
          try {
            await skillRating.updateGameRatings(gameDocument, {
              setupId: this.setup?.id,
            });
          } catch (err) {
            logger.error(
              `Failed to update skill ratings for game ${this.id}: ${err.message}`
            );
          }
        }


        const allParticipantIds = Array.from(
          new Set([
            ...this.players
              .filter((p) => !p.isBot)
              .map((p) => p.userId || p.user.id),
            ...Object.keys(this.playersGone || {}),
          ])
        );

        for (let player of this.players) {
          let coinsEarned = 0;
          if (this.ranked && player.won && countsForRankings) {
            coinsEarned++;
          }

          let pointsWon = 0;
          const earnedFortune = countsForRankings
            ? this.getPointsEarnedForPlayer(player.id)
            : null;
          if (earnedFortune != null && !Number.isNaN(earnedFortune)) {
            pointsWon = earnedFortune;
          }

          if (this.achievementsAllowed()) {
            if (player.EarnedAchievements.length > 0) {
              for (let x = 0; x < player.EarnedAchievements.length; x++) {
                if (
                  !player.user.achievements.includes(
                    player.EarnedAchievements[x]
                  )
                ) {
                  player.user.achievements.push(player.EarnedAchievements[x]);
                  coinsEarned += this.getAchievementReward(
                    player.EarnedAchievements[x]
                  );
                }
              }
            }
          } else {
            player.EarnedAchievements = [];
          }

          const dailyAllowed = this.dailyChallengesAllowed();
          if (
            dailyAllowed &&
            this.hasIntegrity &&
            !this.private &&
            player.DailyTracker &&
            player.DailyTracker.length >= 1
          ) {
            coinsEarned += player.DailyPayout;
            if (
              player.user.dailyChallenges &&
              player.user.dailyChallenges.length <= 0
            ) {
              coinsEarned += 20;
              player.DailyCompleted = 1;
            } else {
              player.DailyCompleted = 0;
            }
          }

          const skipStatsSave =
            (this.type === "Mafia" && this.hadVegKill) || !countsForRankings;
          let statIncrements = {};
          if (!skipStatsSave) {
            try {
              statIncrements = this.buildStatsIncrements(player);
            } catch (e) {
              logger.warn(
                `buildStatsIncrements failed for ${player.user.id} in game ${this.id}: ${e.message}`
              );
            }
          }

          const userSet = {
            playedGame: true,
            achievementCount: player.user.achievements.length,
          };

          // Kudos voting coins are paid on top; they don't count toward
          // stock dividends, which follow game rewards.
          const kudosVoteCoins =
            !player.isBot && kudosCoins[player.id] ? kudosCoins[player.id] : 0;

          const incOps = {
            coins: coinsEarned + kudosVoteCoins,
            kudos: kudosUserIds.includes(player.user.id) ? 1 : 0,
            points: pointsWon > 0 ? pointsWon : 0,
            pointsNegative: pointsWon < 0 ? -pointsWon : 0,
            // Finished games a guest account has played (drives the sign-up
            // wall at constants.guestGameLimit). Normally already counted in
            // recordGuestGamesPlayed before `finished` was sent; this is the
            // fallback when that early write failed.
            guestGamesPlayed:
              player.user.guest &&
              !this.isTutorial() &&
              countsForRankings &&
              !this._guestGamesRecorded &&
              (!this._guestGamesFailedIds || this._guestGamesFailedIds.has(player.user.id))
                ? 1
                : 0,
            ...statIncrements,
          };

          try {
            await models.User.updateOne(
              { id: player.user.id },
              {
                $push: { games: game._id },
                $addToSet: {
                  achievements: { $each: player.EarnedAchievements },
                },
                $set: userSet,
                $inc: incOps,
              }
            ).exec();

            if (
              (this.ranked || this.competitive) &&
              countsForRankings &&
              player.won &&
              coinsEarned > 0
            ) {
              if (
                this.shareholderSnapshots &&
                this.shareholderSnapshots[player.user.id]
              ) {
                try {
                  await stockMarket.distributeDividends(
                    player.user.id,
                    coinsEarned,
                    this.shareholderSnapshots[player.user.id],
                    allParticipantIds
                  );
                } catch (err) {
                  logger.error(
                    `Failed to distribute dividends for ${player.user.id} in game ${this.id}: ${err.message}`
                  );
                }
              }

              const familyId =
                this.playerToFamilyMap &&
                this.playerToFamilyMap[player.user.id];
              if (
                familyId &&
                this.familyShareholderSnapshots &&
                this.familyShareholderSnapshots[familyId]
              ) {
                try {
                  await stockMarket.distributeFamilyDividends(
                    familyId,
                    coinsEarned,
                    this.familyShareholderSnapshots[familyId],
                    allParticipantIds,
                    player.user.id
                  );
                } catch (err) {
                  logger.error(
                    `Failed to distribute family dividends for ${familyId} from player ${player.user.id} in game ${this.id}: ${err.message}`
                  );
                }
              }
            }
          } catch (e) {
            logger.warn(
              `endPostgame user update failed for ${player.user.id} in game ${this.id}: ${e.message}`
            );
          }

          if (Object.keys(statIncrements).length > 0 && !player.isBot) {
            Game.refreshUserWinRates(player.user.id);
          }

          if (!player.isBot) {
            await syncRankedCompetitiveAccess(player.user.id);
          }

          if (
            dailyAllowed &&
            player.DailyTracker &&
            player.DailyTracker.length >= 1
          ) {
            await models.User.updateOne(
              { id: player.user.id },
              {
                $set: {
                  dailyChallenges: player.user.dailyChallenges.map(
                    (day) => `${day[0]}:${day[1]}:${day[2]}`
                  ),
                },
                $inc: {
                  dailyChallengesCompleted: player.DailyCompleted,
                },
              }
            ).exec();
          }

          let dailyRefresh =
            await models.DailyChallengeRefresh.findOne().select("_id");
          if (!dailyRefresh) {
            dailyRefresh = new models.DailyChallengeRefresh({
              when:
                Date.now() + constants.dailyChallengesRefreshIntervalMillis,
            });
            await dailyRefresh.save();
          }

          if (!player.isBot) {
            await redis.cacheUserInfo(player.user.id, true);
          }

          // if (this.ranked && player.user.referrer && player.user.rankedCount == constants.referralGames - 1) {
          //     await models.User.updateOne(
          //         { id: player.user.referrer },
          //         { $inc: { coins: constants.referralCoins } }
          //     );
          // }
        }

        this._postgamePersisted = true;
      }
    } catch (e) {
      logger.error(e);
      // this.handleError(e);
    } finally {
      if (this.originalCompetitive && this.competitiveRound && !this.isTest) {
        const { season, number } = this.competitiveRound;
        await redis.clearCompetitiveResultPending(season, number, this.id)
          .catch((err) => logger.error(err));
      }
      await this.finalizePostgameCleanup();
    }
  }

  async queueScheduleNotifications() {
    var usersWhoReserved = await redis.getGameReservations(this.id);

    this.timeouts.push(
      setTimeout(() => {
        routeUtils.createNotification(
          {
            content: `Game ${this.id} is starting! Click to join.`,
            icon: "gamepad",
            link: `/game/${this.id}`,
          },
          usersWhoReserved
        );
      }, this.scheduled - Date.now())
    );

    var oneHourBefore = this.scheduled - Date.now() - 1000 * 60 * 60;

    if (oneHourBefore < 1000) return;

    this.timeouts.push(
      setTimeout(() => {
        routeUtils.createNotification(
          {
            content: `Game ${this.id} is scheduled to start in one hour.`,
            icon: "gamepad",
          },
          usersWhoReserved
        );
      }, this.scheduled - Date.now())
    );
  }
};
