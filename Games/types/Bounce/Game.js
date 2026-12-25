const Game = require("../../core/Game");
const Player = require("./Player");
const Winners = require("../../core/Winners");
const {
  BounceWorld,
  PLAYER_COLORS,
} = require("../../../shared/bouncePhysics");
const {
  normalizeMode,
  normalizeTeams,
  resolveMap,
  isSavedMapId,
  DEFAULT_MAPS,
  MAP_FORMAT,
  MAP_VERSION,
} = require("../../../shared/bounceMaps");
const { resolveSelection } = require("../../../modules/bounceMap");
const redis = require("../../../modules/redis");
const logger = require("../../../modules/logging")("games");
const { stringifyMessage } = require("../../../lib/sockets");

const MIN_PLAYERS = 2;
const MAX_PLAYERS = 8;
const TICK_MS = 1000 / 30;
const TICK_DT = 1 / 30;
const DEFAULT_MAP_ID = "classic-chaz";
// Drop stale bounceState frames for slow/backgrounded clients instead of
// letting WebSocket send buffers grow unboundedly at 30 Hz.
const MAX_STATE_BUFFERED_BYTES = 64 * 1024;

function clampInt(value, min, max, fallback) {
  const number = Math.floor(Number(value));
  if (!Number.isFinite(number)) return fallback;
  return Math.max(min, Math.min(max, number));
}

module.exports = class BounceGame extends Game {
  constructor(options) {
    super(options);
    this.type = "Bounce";
    this.Player = Player;
    this.disableObituaries = true;
    this.settings = options.settings || {};

    this.states = [
      { name: "Postgame" },
      { name: "Pregame" },
      { name: "Match", length: 24 * 60 * 60 * 1000 },
    ];

    this.mode = normalizeMode(this.settings.mode);
    this.teams = normalizeTeams(this.settings.teams);
    this.roundsToWin = clampInt(this.settings.roundsToWin, 1, 20, 3);
    this.roundTime = this.parseRoundTime(this.settings.roundTime);
    this.mapId = String(this.settings.mapId || DEFAULT_MAP_ID);
    this.mapCode = this.settings.mapCode ? String(this.settings.mapCode) : "";
    this.mapRequest = 0;
    this.activeMap = this.resolveConfiguredMap();
    this.world = null;
    this.matchInterval = null;
    this._matchTimer = null;
    this._matchRunning = false;
    this._matchNextTickAt = 0;
    this._matchEnded = false;
    this._matchStartedAt = null;

    this.events.on("aboutToFinish", () => this.stopMatchTicker());
  }

  parseRoundTime(value, fallback = 0) {
    if (value === undefined || value === null || value === "") return fallback;
    const number = Number(value);
    if (!Number.isFinite(number)) return fallback;
    return Math.max(0, Math.min(900, Math.round(number)));
  }

  resolveConfiguredMap() {
    const result = resolveMap(this.mapId === "custom" || isSavedMapId(this.mapId)
      ? this.mapCode : this.mapId);
    return result.ok ? result.map : DEFAULT_MAPS[0];
  }

  getPlayerTotal() {
    return MAX_PLAYERS;
  }

  async start() {
    if (this.players.length < MIN_PLAYERS) {
      this.sendAlert(
        `Bounce requires at least ${MIN_PLAYERS} players.`
      );
      return;
    }
    if (this.players.length > MAX_PLAYERS) {
      this.sendAlert(
        `Bounce supports at most ${MAX_PLAYERS} players.`
      );
      return;
    }

    this.mode = normalizeMode(this.settings.mode);
    this.teams = normalizeTeams(this.settings.teams);
    this.roundsToWin = clampInt(this.settings.roundsToWin, 1, 20, 3);
    this.roundTime = this.parseRoundTime(this.settings.roundTime);
    if (this.teams >= 2 && this.players.length < this.teams) {
      this.sendAlert(`Bounce with ${this.teams} teams needs at least ${this.teams} players.`);
      return;
    }
    this.activeMap = this.resolveConfiguredMap();
    this._matchEnded = false;

    await super.start();
  }

  incrementState(...args) {
    super.incrementState(...args);
    if (this.started && this.getStateName() === "Match") {
      this.beginMatch();
    }
  }

  checkAllMeetingsReady() {
    if (this.started && this.getStateName() === "Match") return;
    super.checkAllMeetingsReady();
  }

  createNextStateTimer(stateInfo) {
    if (this.getStateName() === "Match") return;
    super.createNextStateTimer(stateInfo);
  }

  checkWinConditions() {
    return [false, new Winners(this)];
  }

  beginMatch() {
    this.stopMatchTicker();
    const roster = this.players.array();
    this.world = new BounceWorld({
      map: this.activeMap,
      mode: this.mode,
      roundsToWin: this.roundsToWin,
      roundTime: this.roundTime,
      teams: this.teams,
      players: roster.map((player, index) => ({
        id: player.id,
        name: player.name,
        ...(this.teams >= 2 ? {} : { color: PLAYER_COLORS[index % PLAYER_COLORS.length] }),
      })),
    });
    this._matchStartedAt = Date.now();

    this.broadcast("bounceInit", this.getInitPayload());
    this.broadcastBounceState(this.world.snapshot());
    // Queue alerts: beginMatch runs inside incrementState, before gotoNextState
    // records the Match state in history, and sendAlert writes to history.
    this.queueAlert(
      `Bounce: ${this.mode} on ${this.activeMap.name} by ${this.activeMap.author}. First to ${this.roundsToWin} round${this.roundsToWin === 1 ? "" : "s"} wins.`,
      undefined,
      undefined,
      ["info"]
    );
    this.queueAlert(
      "Inspired by bonk.io by Chaz. Bundled maps are original bonk.io maps by Crabiki, JonesReal, Fantao, GudStrat, billioninjoe, not pro, kklkkj, jin0412, Grapple 1v1 Pr0 and Chaz.",
      undefined,
      undefined,
      ["info"]
    );

    this._matchRunning = true;
    this._matchNextTickAt = performance.now() + TICK_MS;
    this._scheduleMatchTick();
  }

  broadcastBounceState(snapshot) {
    const serialized = stringifyMessage("bounceState", snapshot);
    const options = { maxBufferedAmount: MAX_STATE_BUFFERED_BYTES };
    for (const player of this.players) {
      if (player.socket?.sendPrepared) {
        player.socket.sendPrepared("bounceState", snapshot, serialized, options);
      } else {
        player.send("bounceState", snapshot);
      }
    }
    for (const spectator of this.spectators) {
      if (spectator.socket?.sendPrepared) {
        spectator.socket.sendPrepared("bounceState", snapshot, serialized, options);
      } else {
        spectator.send("bounceState", snapshot);
      }
    }
  }

  _scheduleMatchTick() {
    if (!this._matchRunning) return;
    const delay = Math.max(0, this._matchNextTickAt - performance.now());
    this._matchTimer = setTimeout(() => this.tickMatch(), delay);
    if (this._matchTimer.unref) this._matchTimer.unref();
  }

  stopMatchTicker() {
    this._matchRunning = false;
    if (this._matchTimer) {
      clearTimeout(this._matchTimer);
      this._matchTimer = null;
    }
    if (this.matchInterval) {
      clearInterval(this.matchInterval);
      this.matchInterval = null;
    }
  }

  tickMatch() {
    if (!this.started || this.finished || !this.world) {
      this.stopMatchTicker();
      return;
    }
    if (this.getStateName() !== "Match") return;

    let nextTickScheduled = false;
    try {
      const now = performance.now();
      let steps = 0;
      if (this._matchRunning) {
        while (now >= this._matchNextTickAt && steps < 4) {
          this.world.step(TICK_DT);
          this._matchNextTickAt += TICK_MS;
          steps += 1;
        }
        if (now - this._matchNextTickAt > 250) {
          this._matchNextTickAt = now + TICK_MS;
        }
      } else {
        // Manually driven ticks (tests / dev tooling).
        this.world.step(TICK_DT);
        steps = 1;
      }
      if (steps === 0) {
        if (this._matchRunning) this._scheduleMatchTick();
        return;
      }

      const events = this.world.drainEvents();
      for (const event of events) {
        if (event.type === "roundEnd") {
          if (event.winnerName) {
            this.sendAlert(
              `${event.winnerName} wins round ${event.round}!`,
              undefined,
              undefined,
              ["info"]
            );
          } else {
            this.sendAlert(
              `Round ${event.round} ended with no winner.`,
              undefined,
              undefined,
              ["info"]
            );
          }
        }
        this.broadcast("bounceEvent", event);
      }

      const snapshot = this.world.snapshot();
      this.broadcastBounceState(snapshot);

      if (snapshot.phase === "ended" && !this._matchEnded) {
        this._matchEnded = true;
        this.stopMatchTicker();
        this.finishMatch();
        return;
      }
      nextTickScheduled = true;
    } catch (e) {
      logger.error(e);
      // A failed simulation cannot be resumed safely. Don't strand the
      // players indefinitely in a Match with a stopped timer.
      this.stopMatchTicker();
      this.sendAlert("Bounce stopped because the map could not be simulated.");
      this.cancel().catch((error) => logger.error(error));
    }
    if (nextTickScheduled && this._matchRunning) this._scheduleMatchTick();
  }

  finishMatch() {
    this.stopMatchTicker();
    const winners = new Winners(this);
    if (this.world) {
      const leaders = this.world.getLeaderIds();
      for (const id of leaders) {
        const player = this.players[id];
        if (player) winners.addPlayer(player, player.name);
      }
      if (leaders.length === 0) winners.addGroup("No one");
    } else {
      winners.addGroup("No one");
    }
    winners.determinePlayers();
    this.endGame(winners);
  }

  async endGame(winners) {
    this.stopMatchTicker();
    this.world?.dispose();
    return super.endGame(winners);
  }

  async cancel() {
    this.stopMatchTicker();
    this.world?.dispose();
    return super.cancel();
  }

  async playerLeave(player) {
    if (this.world && this.started && !this.finished) {
      this.world.removePlayer(player.id);
    }
    return super.playerLeave(player);
  }

  getInitPayload() {
    const map = this.activeMap;
    return {
      mode: this.mode,
      teams: this.teams,
      roundsToWin: this.roundsToWin,
      roundTime: this.roundTime,
      map,
      mapId: this.mapId,
      credits: {
        bonk: "Inspired by bonk.io, created and developed by Chaz.",
        physics:
          "Runs bonk.io's Box2DWeb solver (bonk1-box2d, a port of Box2DFlash) at 30 Hz with bonk.io's original constants.",
        maps: "Bundled maps are decoded from original bonk.io map records. Original creators are credited on each map.",
        map: `${map.name} by ${map.author}`,
      },
    };
  }

  getGameTypeOptions() {
    return {
      mode: this.mode,
      teams: this.teams,
      roundsToWin: this.roundsToWin,
      roundTime: this.roundTime,
      mapId: this.mapId,
      ...(this.mapCode ? { mapCode: this.mapCode } : {}),
      mapName: this.activeMap.name,
      mapAuthor: this.activeMap.author,
    };
  }

  getOptionsPayload() {
    const options = super.getOptionsPayload();
    // Clients already get the playable layout in bounceInit. Rehosting uses
    // the server's snapshot, not an extra copy in the generic options table.
    delete options.gameTypeOptions.mapCode;
    return options;
  }

  getStateInfo(state) {
    const info = super.getStateInfo(state);
    const snapshot = this.world ? this.world.snapshot() : null;
    info.extraInfo = {
      mode: this.mode,
      teams: this.teams,
      roundsToWin: this.roundsToWin,
      mapName: this.activeMap.name,
      mapAuthor: this.activeMap.author,
      round: snapshot ? snapshot.round : 0,
      phase: snapshot ? snapshot.phase : "lobby",
      roundTime: this.roundTime,
      ...(this.finished && snapshot ? { finalSnapshot: snapshot } : {}),
    };
    return info;
  }

  sendAllGameInfo(player) {
    super.sendAllGameInfo(player);
    if (!player || !player.send) return;
    player.send("bounceInit", this.getInitPayload());
    if (this.world && this.started) {
      player.send("bounceState", this.world.snapshot());
      player.send("bounceEvent", { type: "sync", mode: this.mode });
    }
  }

  setPlayerInput(player, payload) {
    if (!this.started || this.finished || !this.world) return;
    if (this.getStateName() !== "Match") return;
    if (!payload || typeof payload !== "object") return;
    this.world.setInput(player.id, payload);
  }

  setPlayerAim(player, angleDegrees) {
    if (!this.started || this.finished || !this.world) return;
    if (this.getStateName() !== "Match") return;
    this.world.setAim(player.id, angleDegrees);
  }

  async setLobbyMap(player, payload) {
    const reject = (message) => player?.send?.("bounceMapError", message);
    if (this.started || this.finished) return reject("The map can only be changed in the lobby.");
    if (!player?.user || player.user.id !== this.hostId) return reject("Only the host can change the map.");
    if (!payload || typeof payload !== "object") return reject("Select a map.");
    const request = ++this.mapRequest;
    const socket = player.socket;
    let result;
    try {
      result = resolveSelection(payload, player.user.id);
      if (isSavedMapId(payload.mapId)) result = await result;
    } catch (error) {
      logger.error(error);
      if (request === this.mapRequest && socket === player.socket) {
        reject("Could not load that map. Please try again.");
      }
      return;
    }
    if (request !== this.mapRequest || socket !== player.socket) return;
    if (this.started || this.finished || player.user.id !== this.hostId ||
        this.players[player.id] !== player) {
      return reject("The lobby or host changed. The map was not applied.");
    }
    if (!result.ok) return reject(result.error);
    this.activeMap = result.map;
    this.mapId = result.mapId;
    this.mapCode = result.mapCode;
    this.settings.mapId = this.mapId;
    this.settings.mapCode = this.mapCode;
    // Joining, reconnecting and starting a match also send the current map.
    // Mark only a successful lobby edit as an acknowledgment for its author.
    this.broadcast("bounceInit", { ...this.getInitPayload(), appliedBy: player.id });
    this.broadcastOptions();
    this.sendAlert(
      `${player.name} set the map to ${this.activeMap.name} by ${this.activeMap.author}.`,
      undefined,
      undefined,
      ["info"]
    );
    await redis.setGameTypeOptions(this.id, this.getGameTypeOptions());
  }
};

module.exports.MAP_FORMAT = MAP_FORMAT;
module.exports.MAP_VERSION = MAP_VERSION;
