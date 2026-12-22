const Game = require("../../core/Game");
const Player = require("./Player");
const Winners = require("../../core/Winners");
const {
  BounceWorld,
  PLAYER_COLORS,
} = require("../../../shared/bouncePhysics");
const {
  normalizeMode,
  resolveMap,
  encodeMapCode,
  decodeMapCode,
  validateMap,
  DEFAULT_MAPS,
  MAP_FORMAT,
  MAP_VERSION,
} = require("../../../shared/bounceMaps");
const logger = require("../../../modules/logging")("games");

const MIN_PLAYERS = 2;
const MAX_PLAYERS = 8;
const TICK_MS = 1000 / 30;
const TICK_DT = 1 / 30;
const DEFAULT_MAP_ID = "classic-chaz";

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
    this.roundsToWin = clampInt(this.settings.roundsToWin, 1, 20, 3);
    this.roundTime = this.parseRoundTime(this.settings.roundTime);
    this.mapId = String(this.settings.mapId || DEFAULT_MAP_ID);
    this.mapCode = this.settings.mapCode ? String(this.settings.mapCode) : "";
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
    const candidates = [];
    if (this.mapId && this.mapId !== "custom") candidates.push(this.mapId);
    if (this.mapCode) candidates.push(this.mapCode);
    for (const candidate of candidates) {
      const result = resolveMap(candidate);
      if (result.ok) return result.map;
    }
    const fallback = resolveMap(DEFAULT_MAP_ID);
    return fallback.ok ? fallback.map : DEFAULT_MAPS[0];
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
    this.roundsToWin = clampInt(this.settings.roundsToWin, 1, 20, 3);
    this.roundTime = this.parseRoundTime(this.settings.roundTime);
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
      players: roster.map((player, index) => ({
        id: player.id,
        name: player.name,
        color:
          (player.user && player.user.textColor) || PLAYER_COLORS[index % PLAYER_COLORS.length],
      })),
    });
    this._matchStartedAt = Date.now();

    this.broadcast("bounceInit", this.getInitPayload());
    this.broadcast("bounceState", this.world.snapshot());
    // Queue alerts: beginMatch runs inside incrementState, before gotoNextState
    // records the Match state in history, and sendAlert writes to history.
    this.queueAlert(
      `Bounce — ${this.mode} on ${this.activeMap.name} by ${this.activeMap.author}. First to ${this.roundsToWin} round${this.roundsToWin === 1 ? "" : "s"} wins!`,
      undefined,
      undefined,
      ["info"]
    );
    this.queueAlert(
      "Bounce is inspired by bonk.io by Chaz; bundled maps are decoded from the original bonk.io maps by Crabiki, Official, JonesReal, Fantao and Chaz.",
      undefined,
      undefined,
      ["info"]
    );

    this._matchRunning = true;
    this._matchNextTickAt = performance.now() + TICK_MS;
    this._scheduleMatchTick();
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
      this.broadcast("bounceState", snapshot);

      if (snapshot.phase === "ended" && !this._matchEnded) {
        this._matchEnded = true;
        this.stopMatchTicker();
        this.finishMatch();
        return;
      }
      nextTickScheduled = true;
    } catch (e) {
      logger.error(e);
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
    return super.endGame(winners);
  }

  async cancel() {
    this.stopMatchTicker();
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
      roundsToWin: this.roundsToWin,
      roundTime: this.roundTime,
      map,
      mapId: this.mapId,
      credits: {
        bonk: "Inspired by bonk.io, created and developed by Chaz.",
        physics:
          "Server physics runs bonk.io's modified Box2DWeb solver (github.com/bonk-io/bonk1-box2d, a port of Box2DFlash by Boris the Brave) at bonk.io's exact 30 Hz/original constants.",
        maps: "Bundled maps are decoded from the original bonk.io map records; original creators are credited per map.",
        map: `${map.name} — original bonk.io map by ${map.author}`,
      },
    };
  }

  getGameTypeOptions() {
    return {
      mode: this.mode,
      roundsToWin: this.roundsToWin,
      roundTime: this.roundTime,
      mapId: this.mapId,
      mapName: this.activeMap.name,
      mapAuthor: this.activeMap.author,
    };
  }

  getStateInfo(state) {
    const info = super.getStateInfo(state);
    const snapshot = this.world ? this.world.snapshot() : null;
    info.extraInfo = {
      mode: this.mode,
      roundsToWin: this.roundsToWin,
      mapName: this.activeMap.name,
      mapAuthor: this.activeMap.author,
      round: snapshot ? snapshot.round : 0,
      phase: snapshot ? snapshot.phase : "lobby",
      roundTime: this.roundTime,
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

  setLobbyMap(player, payload) {
    if (this.started || this.finished) {
      if (player && player.sendAlert) {
        player.sendAlert("The map can only be changed in the lobby.");
      }
      return;
    }
    const isHost =
      player &&
      (player.user?.id === this.hostId || player.user?.id === this.originalHostId);
    if (!isHost) {
      if (player && player.sendAlert) {
        player.sendAlert("Only the host can change the map.");
      }
      return;
    }
    if (!payload || typeof payload !== "object") return;

    let result;
    if (payload.mapId) {
      result = resolveMap(String(payload.mapId));
    } else if (payload.mapCode) {
      result = decodeMapCode(String(payload.mapCode));
    } else if (payload.map) {
      result = validateMap(payload.map);
    } else {
      result = { ok: false, error: "No map was provided." };
    }

    if (!result.ok) {
      if (player.sendAlert) {
        player.sendAlert(result.error || "Invalid map.");
      }
      return;
    }

    this.activeMap = result.map;
    if (payload.mapId && (!payload.mapCode || payload.mapId !== "custom")) {
      this.mapId = String(payload.mapId);
      this.mapCode = "";
    } else {
      this.mapId = "custom";
      this.mapCode = encodeMapCode(result.map);
    }
    this.settings.mapId = this.mapId;
    this.settings.mapCode = this.mapCode;
    this.broadcast("bounceInit", this.getInitPayload());
    this.broadcastOptions();
    this.sendAlert(
      `${player.name} set the map to ${this.activeMap.name} by ${this.activeMap.author}.`,
      undefined,
      undefined,
      ["info"]
    );
  }
};

module.exports.MAP_FORMAT = MAP_FORMAT;
module.exports.MAP_VERSION = MAP_VERSION;
