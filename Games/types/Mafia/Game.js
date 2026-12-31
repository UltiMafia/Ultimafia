const Game = require("../../core/Game");
const Utils = require("../../core/Utils");
const Player = require("./Player");
const Event = require("./Event");
const Random = require("../../../lib/Random");
const Queue = require("../../core/Queue");
const Winners = require("./Winners");
const Action = require("./Action");
const stateEventMessages = require("./templates/stateEvents");
const roleData = require("../../../data/roles");
const rolePriority = require("./const/RolePriority");
const { PRIORITY_MIGO_OLD_DEMON } = require("./const/Priority");
const {
  CONVERSION_PHASES,
  isConversionNightPhase: nameIsConversionPhase,
  resolveMigoOldDemons,
  usesSeparateConversionPhases,
  setupUsesPhase,
} = require("./const/ConversionPhases");
const modifierData = require("../../../data/modifiers");
const {
  MAFIA_FACTIONS,
  CULT_FACTIONS,
} = require("./const/FactionList");

module.exports = class MafiaGame extends Game {
  constructor(options) {
    super(options);

    this.type = "Mafia";
    this.Player = Player;
    this.TimerDecayAmountTotal = 0;
    this.TimerDecayAmount = this.getTimerDecayAmount() * 1000 * 60;
    this.OptionsDayLength = options.settings.stateLengths["Day"];
    this.OptionsNightLength = options.settings.stateLengths["Night"];
    this.BaseDayLength = options.settings.stateLengths["Day"];
    this.BaseNightLength = options.settings.stateLengths["Night"];
    if (this.getFixedDayLength() > 0) {
      this.BaseDayLength = this.getFixedDayLength() * 1000 * 60;
    }
    if (this.getFixedNightLength() > 0) {
      this.BaseNightLength = this.getFixedNightLength() * 1000 * 60;
    }
    this.states = [
      {
        name: "Postgame",
      },
      {
        name: "Pregame",
      },
      {
        name: "Dusk",
        length: 1000 * 60,
      },
      {
        name: "Epilogue",
        length: 1000 * 60,
      },
      {
        name: "Hosting",
        length: 1000 * 180,
      },
      {
        name: "Prologue",
        length: 1000 * 180,
      },
      {
        name: "Treasure Chest",
        length: 1000 * 60,
      },
      ...CONVERSION_PHASES.map((phase) => ({
        name: phase.name,
        length: phase.length,
        delayActions: false,
        skipChecks: [() => this.shouldSkipState(phase.name)],
      })),
      {
        name: "Night",
        length: this.BaseNightLength,
      },
      {
        name: "Dawn",
        length: 1000 * 60,
      },
      {
        name: "Give Clue",
        length: 1000 * 120,
      },
      {
        name: "Day",
        length: this.BaseDayLength,
      },
    ];
    this.useObituaries = true;
    this.pregameWaitLength = options.settings.pregameWaitLength;
    this.extendLength = options.settings.extendLength;
    if (this.getFixedDayLength() > 0) {
      this.extendLength = 0;
    }
    this.advancedHosting = options.settings.advancedHosting;
    this.dayCount = 0;
    this.safehouseVillageHoused = 0;
    this.spectatorMeetFilter = {
      Village: true,
      "Village Dusk": true,
      Pregame: true,
      Postgame: true,
      Epilogue: true,
      "Room 1": true,
      "Room 2": true,
      "Room 3": true,
      "Room 4": true,
      "Room 5": true,
      "Room 6": true,
    };
    this.stateEventMessages = stateEventMessages;
    this.noDeathLimit = this.setup.noDeathLimit;
    this.statesSinceLastDeath = 0;
    this.resetLastDeath = false;
    this.meteorWarningPhase = null;
    this.lastStalemateDeathKind = null;
    this.extensions = 0;
    this.extensionVotes = 0;
    this.hasBeenDay = false;
    this.ForceMustAct = this.setup.ForceMustAct;
    //Assassin Things
    this.currentSwapAmt = 1;
    this.Rooms = [];
    this.FinalRound = 3;
    this.CurrentRound = 0;
    //Admiral
    this.AdmiralGoodRoles = [];
    this.AdmiralEvilRoles = [];
    this.AdmiralGold = 15;
    //Other
    this.EventsPerNight = this.setup.EventsPerNight;
    this.NoEventChance = Math.min(
      100,
      Math.max(0, Math.round(Number(this.setup && this.setup.NoEventChance) || 0))
    );
    this.GameEndEvent = this.setup.GameEndEvent || "Meteor";
    this.lastNightVisits = [];
    this.infoLog = [];
    this.migoNewDemons = [];
    this.migoSuppressedDemons = [];

    this.events.on("actionsNext", (queue) => {
      if (!queue) return;
      const phase = this.getStateName();
      if (phase != "Night" && !this.isConversionNightPhase(phase)) return;

      for (let action of queue) {
        if (!action.actor || !action.actor.nightRoleblocked) continue;
        if (action.hasLabel("absolute")) continue;
        action.cancel(true);
      }
    });

    this.events.on("state", () => {
      if (this.getStateName() != "Night") return;
      const newcomers = this.migoNewDemons || [];
      const suppressed = this.migoSuppressedDemons || [];
      if (newcomers.length == 0 && suppressed.length == 0) return;

      this.queueAction(
        new Action({
          game: this,
          priority: PRIORITY_MIGO_OLD_DEMON,
          labels: ["hidden", "absolute"],
          run: function () {
            resolveMigoOldDemons(this.game);
          },
        })
      );
    });
  }

  isConversionNightPhase(name) {
    return nameIsConversionPhase(name);
  }

  firstActiveNightPhase() {
    for (let phase of CONVERSION_PHASES) {
      if (this.setupUsesConversionPhase(phase.name)) return phase.name;
    }
    return "Night";
  }

  setupUsesConversionPhase(state) {
    return setupUsesPhase(this, state);
  }

  isDemonPlayer(player) {
    if (!player || !player.role) return false;
    if (player.isDemonic && player.isDemonic(true)) return true;
    const data = roleData[this.type] && roleData[this.type][player.role.name];
    return !!(data && data.category == "Demon");
  }

  noteMigoNewDemon(actor, player, wasDemon) {
    // In regular Night, resolve the conversion normally without queuing a
    // cross-phase Demon replacement for the next night.
    if (!usesSeparateConversionPhases(this)) return;
    if (!this.isDemonPlayer(player)) return;
    if (wasDemon) {
      // Demon into Demon: the new Demon's kill does not land tonight.
      if (!this.migoSuppressedDemons) this.migoSuppressedDemons = [];
      this.migoSuppressedDemons.push(player);
      return;
    }
    if (!this.migoNewDemons) this.migoNewDemons = [];
    this.migoNewDemons.push({ actor: actor, player: player });
  }

  rebroadcastSetup() {
    if (this.setup.closed && this.isBroadcastClosedRoles()) {
      this.setup.closed = false;
      this.setup.closedRoles = this.setup.roles;
      this.setup.roles = [
        Object.values(this.originalRoles).reduce((acc, e) => {
          if (!acc[e]) {
            acc[e] = 1;
          } else {
            acc[e]++;
          }
          return acc;
        }, {}),
      ];
      this.broadcast("setup", this.setup);
    }
  }

  assignRoles() {
    super.assignRoles();

    this.rebroadcastSetup();

    if (this.isVotingDead() || this.isTalkingDead()) {
      this.graveyardParticipation = true;
    }

    this.NightOrder = this.getRoleNightOrder();

    for (let event of this.CurrentEvents) {
      let eventName = event.split(":")[0];
      let data = roleData[this.type][eventName];
      if (data.graveyardParticipation === "all") {
        this.graveyardParticipation = true;
        return;
      }
    }

    for (let playerId in this.originalRoles) {
      let roleName = this.originalRoles[playerId].split(":")[0];
      let modifiers = this.originalRoles[playerId].split(":")[1];
      let data = roleData[this.type][roleName];
      if (data.graveyardParticipation === "all") {
        this.graveyardParticipation = true;
        return;
      }
      if(modifiers){
      modifiers = modifiers.split("/");
      for(let modifier of modifiers){
        let modData = modifierData[this.type][modifier];
        if(modData.tags.includes("Graveyard Participation All")){
        this.graveyardParticipation = true;
        return;
        }
      }
    }
    }
  }

  async playerLeave(player) {
    await super.playerLeave(player);

    // A tutorial's human leaving has already cancelled the game above: do not
    // queue a leave action into a closed game.
    if (this.started && !this.finished && !this._tutorialClosing) {
      let toRecord =
        player.alive ||
        this.graveyardParticipation ||
        player.requiresGraveyardParticipation();
      if (toRecord) {
        this.recordLeaveStats(player, player.leaveStatsRecorded);
      }

      let action = new Action({
        actor: player,
        target: player,
        priority: -999,
        game: this,
        labels: ["hidden", "absolute", "uncontrollable"],
        run: function () {
          this.target.kill("leave", this.actor, true);
          this.game.exorcisePlayer(this.actor);
        },
      });

      this.instantAction(action);
    }
  }

  recordLeaveStats(player, statsRecorded) {
    if (!statsRecorded) {
      player.leaveStatsRecorded = true;
      // player.recordStat("survival", false);
      player.recordStat("abandons", true);
    }
  }

  async vegPlayer(player) {
    if (player.hasEffect("Unveggable")) return;
    this.recordLeaveStats(player, false);
    await super.vegPlayer(player);
  }

  start() {
    super.start();

    for (let player of this.players) player.recordStat("totalGames");
  }

  get currentTeamSize() {
    if (!this.teamSizes) {
      return 0;
    }
    return this.teamSizes[this.mission - 1];
  }

  get currentLeader() {
    return this.players.at(this.leaderIndex);
  }

  recordMissionTeam(team) {
    this.currentMissionHistory = {
      mission: this.mission,
      team: team,
    };
  }

  recordMissionFails(numFails) {
    if (numFails === -1) {
      this.currentMissionHistory = {
        mission: this.mission,
        team: [],
      };
    }

    this.currentMissionHistory.numFails = numFails;
    const winningTeam =
      this.currentMissionHistory.numFails === 0 ? "rebels" : "spies";

    this.missionRecord.missionHistory.push(this.currentMissionHistory);
    this.missionRecord.score[winningTeam] += 1;
    this.currentMissionHistory = null;
    this.checkGameEnd();
  }

  incrementState(index, skipped) {
    if (this.ResistanceMode) {
      let previousState = this.getStateInfo().name;

      if (previousState.match(/Mission/)) {
        if (this.currentMissionFails > 0) {
          this.missionFails++;
          var plural = this.currentMissionFails > 1;
          this.queueAlert(
            `Mission ${this.mission} failed due to ${
              this.currentMissionFails
            } team member${plural ? "s" : ""}.`
          );
        } else {
          this.queueAlert(`Mission ${this.mission} succeeded.`);
        }

        this.recordMissionFails(this.currentMissionFails);

        this.mission++;
        this.currentMissionFails = 0;
        this.teamFails = 0;
      } else if (
        previousState.match(/Team Approval/) &&
        this.teamFails >= this.teamFailLimit
      ) {
        this.queueAlert(
          `Mission ${this.mission} failed due to lack of a team.`
        );
        this.recordMissionFails(-1);

        this.missionFails++;
        this.mission++;
        this.currentMissionFails = 0;
        this.teamFails = 0;
      }
    }

    super.incrementState(index, skipped);

    if (this.ResistanceMode && this.getStateInfo().name.match(/Night/)) {
      this.currentTeamFail = false;

      for (let player of this.players) {
        for (let item of player.items) {
          if (item.name === "MissionLeader") {
            item.drop();
          }
        }
      }

      this.leaderIndex++;

      if (this.leaderIndex == this.players.length) {
        this.leaderIndex = 0;
      }

      if (this.currentLeader?.alive) {
        this.currentLeader.holdItem("MissionLeader", this);
      }
    }

    if (
      (!this.getGameSetting("Day Start") && this.getStateName() == "Night") ||
      (this.getGameSetting("Day Start") && this.getStateName() == "Day")
    ) {
      this.dayCount++;
    }
    if (this.getStateName() == "Day") {
      this.infoLog = [];
      var actionVisitDay = new Action({
        game: this,
        priority: 1000,
        labels: ["hidden", "absolute"],
        run: function () {
          this.game.hasBeenDay = true;
          if (this.game.IsBloodMoon == true) {
            this.game.hasBeenBloodMoonDay = true;
          }
        },
      });

      this.queueAction(actionVisitDay);
      if (
        this.isRoleSharing() ||
        this.isAlignmentSharing() ||
        this.isPrivateRevealing() ||
        this.isPublicRevealing()
      ) {
        for (let player of this.alivePlayers()) {
          if (player.items.filter((i) => i.name == "RoleSharing").length <= 0) {
            player.holdItem(
              "RoleSharing",
              1,
              this.isRoleSharing(),
              this.isAlignmentSharing(),
              this.isPrivateRevealing(),
              this.isPublicRevealing()
            );
          }
        }
      }
    }
    if (this.getStateName() == "Night") {
      var actionVisit = new Action({
        game: this,
        priority: 1000,
        labels: ["hidden", "absolute"],
        run: function () {
          if (
            this.game.Necronomicon == "Demonic" ||
            this.game.Necronomicon == "Active"
          ) {
            for (let player of this.game.players) {
              if (
                player.faction == "Cult" &&
                player.role.alignment != "Independent"
              ) {
                player.holdItem("NecroVoting", "Vote for Necronomicon Holder");
              }
            }
          }

          if (this.game.MovieWatchers && this.game.MovieWatchers.length <= 2) {
            this.game.MovieWatchers = null;
          }

          this.game.hasBeenNight = true;

          if(this.game.isPostConvertDeathReveals() && this.game.PostConvertDeathsToReveal){
          for(let thing of this.game.PostConvertDeathsToReveal){
            thing[0].postConvertDeathReveal(thing[1], thing[2], thing[3]);
          }
            this.game.PostConvertDeathsToReveal = [];
          }

          this.game.lastNightVisits = [];
          for (let action of this.game.actions[0]) {
            this.game.lastNightVisits.push(action);
          }
        },
      });

      this.queueAction(actionVisit);
    }
    if (this.getStateName() == "Night") {
      this.selectedEvent = false;
      if(this.CurrentEvents.length > 0){
      for (
        let x = 0;
        x < this.EventsPerNight &&
        this.CurrentEvents.filter(
          (e) => this.checkEvent(e.split(":")[0], e.split(":")[1]) == true
        ).length > 0;
        x++
      ) {
        let event;
        let eventMods;
        let eventName;

        let Events = this.CurrentEvents.filter(
          (e) => this.checkEvent(e.split(":")[0], e.split(":")[1]) == true
        );
        if (Events.length <= 0) {
          break;
        }
        if (Random.randFloat() * 100 < this.NoEventChance) {
          continue;
        }
        event = Random.randArrayVal(Events);
        eventMods = event.split(":")[1];
        eventName = event.split(":")[0];
        //this.game.queueAlert(`Manager ${eventMods}`);
        event = this.createGameEvent(eventName, eventMods);
        event.doEvent();
        event = null;
      }
    }
      this.selectedEvent = true;
    }
  }

  getStateInfo(state) {
    var info = super.getStateInfo(state);
    info.dayCount = this.dayCount;

    if (this.ResistanceMode) {
      info.mission = this.mission;
      info.extraInfo = this.missionRecord;

      if (info.name == "Mission") {
        info = {
          ...info,
          name: `Mission ${this.mission}`,
        };
      } else if (info.name != "Pregame" && info.name != "Postgame") {
        info = {
          ...info,
          name: `${info.name} ${this.dayCount}`,
        };
      }

      return info;
    }

    info.extraInfo = {
      wordLength: this.wordLength,
      //responseHistory: this.GhostClues,
      currentClueHistory: this.GhostClues,
      showGameInfo: this.showInfoPanel(),
    };

    if (info.name != "Pregame" && info.name != "Postgame") {
      info = {
        ...info,
        name: `${info.name} ${this.dayCount}`,
      };
    }

    return info;
  }

  showInfoPanel() {
    if (this.GhostClues && this.GhostClues.length > 0) {
      return true;
    }
    return false;
  }

  isMustAct() {
    var mustAct = super.isMustAct();
    mustAct |=
      this.statesSinceLastDeath >= this.noDeathLimit &&
      this.getStateName() != "Dusk" &&
      this.getStateName() != "Dawn" &&
      this.ForceMustAct == true;
    return mustAct;
  }

  isMustCondemn() {
    // Town is not forced to condemn on stalemate; meteor is the penalty.
    return super.isMustCondemn();
  }

  shouldCountDeathForStalemate(killType) {
    const isCondemn = killType === "condemn";
    const stateName = this.getStateName();
    const counts =
      isCondemn || stateName === "Night" || stateName === "Dawn";
    if (counts) {
      this.lastStalemateDeathKind = isCondemn ? "condemn" : "night";
    }
    return counts;
  }

  hasLivingNightKillers() {
    return this.alivePlayers().some((p) => {
      if (!p.role) return false;
      if (this.getRoleAlignment(p.role.name) === "Independent") return false;
      return (
        MAFIA_FACTIONS.includes(p.faction) || CULT_FACTIONS.includes(p.faction)
      );
    });
  }

  getMeteorActingPhase() {
    if (this.lastStalemateDeathKind === "night") {
      return "Day";
    }
    if (this.lastStalemateDeathKind === "condemn") {
      return this.hasLivingNightKillers() ? "Night" : "Day";
    }
    if (
      this.getGameSetting("Must Condemn") &&
      this.getGameSetting("Day Start")
    ) {
      return "Day";
    }
    return this.hasLivingNightKillers() ? "Night" : "Day";
  }

  inactivityCheck() {
    var stateName = this.getStateName();

    if (!this.resetLastDeath && (stateName == "Day" || stateName == "Night")) {
      this.statesSinceLastDeath++;

      if (this.statesSinceLastDeath >= this.noDeathLimit) {
        if (this.ForceMustAct == true) {
          this.queueAlert("No one has died for a while, you must act.");
        }
      }
      if (
        this.statesSinceLastDeath >= this.noDeathLimit - 1 &&
        !this.meteorWarningPhase
      ) {
        const actingPhase = this.getMeteorActingPhase();
        if (stateName === actingPhase) {
          this.meteorWarningPhase = actingPhase;
          let event = this.createGameEvent(this.GameEndEvent);
          event.doEvent();
          event = null;
        }
      }
    } else if (this.resetLastDeath) {
      this.statesSinceLastDeath = 0;
      this.resetLastDeath = false;
      this.meteorWarningPhase = null;
    }
  }

  checkVeg() {
    var prevStateName = this.getStateName();

    if (
      (!this.timers["secondary"] || !this.timers["secondary"].done) &&
      prevStateName == "Day"
    ) {
      for (let meeting of this.meetings) {
        if (meeting.name != "Village") continue;

        for (let member of meeting.members)
          if (
            member.player.alive &&
            member.canVote &&
            !meeting.votes[member.id] &&
            !member.player.votedForExtension
          )
            this.extensionVotes++;
        if (this.extendLength == 0) {
          this.extensions = 99;
        }
        var aliveCount = this.playersInPlay().length;
        var votesNeeded = Math.ceil(aliveCount / 2) + this.extensions;

        if (this.extensionVotes < votesNeeded || this.isTest) break;
        this.timers["main"].extend(this.extendLength * 60 * 1000);
        this.extensions++;
        this.extensionVotes = 0;

        for (let player of this.players) {
          player.votedForExtension = false;
        }
        this.sendAlert("Day extended due to a lack of votes.");

        return;
      }
    }

    this.extensions = 0;
    this.extensionVotes = 0;

    for (let player of this.players) player.votedForExtension = false;
    super.checkVeg();
  }

  isNoAct() {
    return (
      this.setup.dawn &&
      this.getStateName() == "Night" &&
      (this.dayCount == 0 ||
        (this.dayCount == 1 && this.getGameSetting("Day Start")))
    );
  }

  sendToSafehouse(player) {
    if (!player || !player.alive || player.housed || player.exorcised) return;

    player.housed = true;
    const villageAligned =
      player.faction == "Village" &&
      player.role &&
      player.role.alignment == "Village";
    if (villageAligned) {
      this.safehouseVillageHoused = (this.safehouseVillageHoused || 0) + 1;
    }
    this.queueAlert(`${player.name} was sent to the safehouse.`);
  }

  checkWinConditions() {
    var finished = false;
    var counts = {};
    var winQueue = new Queue();
    var winners = new Winners(this);
    var aliveCount = this.alivePlayers().length;

    if (this.MeteorLanded == true) {
      winners.addGroup("No one");
      winners.determinePlayers();
      return [true, winners];
    }

    for (let player of this.players) {
      let alignment = player.role.winCount || player.role.alignment;

      if (!counts[alignment]) counts[alignment] = 0;

      if (player.alive) counts[alignment]++;

      for (let effect of player.effects) {
        winQueue.enqueue(effect.winCheck);
      }

      for (let extraRole of player.ExtraRoles) {
        winQueue.enqueue(extraRole.winCheckSpecial);
      }

      winQueue.enqueue(player.role.winCheck);
      winQueue.enqueue(player.role.winCheckSpecial);
    }

    for (let winCheck of winQueue) {
      let stop = winCheck.check(counts, winners, aliveCount, false);
      if (stop) break;
    }

    this.events.emit("handleWinLater", winners);

    if (winners.groupAmt() > 0) finished = true;
    else if (aliveCount == 0) {
      winners.addGroup("No one");
      finished = true;
    }

    if (this.IsBloodMoon == true && this.hasBeenBloodMoonDay == true) {
      finished = true;
    }

    if(finished && this.WillWinLater && this.WillWinLater.length > 0){
      for(let item of this.WillWinLater){
        winners.addPlayer(item[0], item[1]);
      }
    }

    if (
      this.IsBloodMoon == true &&
      this.hasBeenBloodMoonDay == true &&
      winners.groupAmt() <= 0
    ) {
      winners.addGroup("No one");
    }

    if (finished) {
      this.events.emit("handleWinBlockers", winners);
      for (let winCheck of winQueue) {
        if (winCheck.againOnFinished) {
          winCheck.check(counts, winners, aliveCount, true);
        }
      }
      this.resetIdentities(winners);
      // Roles with braggadocious modifiers will prevent joint wins
      this.events.emit("handleWinBlockers", winners);
      this.events.emit("handleWinWith", winners);
      if (this.MeteorLanded != true) {
        this.events.emit("handleWinSwappers", winners);
      }
      if (winners.groupAmt() <= 0) {
        winners.addGroup("No one");
      }
    }
    //winners.handleBraggadocious();

    winners.determinePlayers();
    return [finished, winners];
  }

  async endGame(winners) {
    if (this.finished) return;

    for (let player of this.players) {
      // Abandoners are tracked via `abandons`; do not also count them
      // as completed wins/losses.
      if (player.leaveStatsRecorded) {
        continue;
      }
      if (player.won) player.recordStat("wins", true);
      else player.recordStat("wins", false);
    }

    await super.endGame(winners);
  }

  getGameTypeOptions() {
    return {
      extendLength: this.extendLength,
      pregameWaitLength: this.pregameWaitLength,
      advancedHosting: this.advancedHosting,
    };
  }

  formatRole(role) {
    var roleName = role.split(":")[0];
    var modifiers = role.split(":")[1];
    return `${roleName}${modifiers ? ` (${modifiers})` : ""}`;
  }

  formatRoleInternal(role, modifiers) {
    if (modifiers == "" || modifiers == null) {
      modifiers = null;
    }
    return `${role}${modifiers ? `:${modifiers}` : ""}`;
  }

  queueAlert(message, priority, recipients, tags) {
    if (recipients && this.reportRecipients) {
      recipients = recipients.map(
        (player) => this.reportRecipients.get(player) ?? player
      );
    }
    super.queueAlert(message, priority, recipients, tags);
  }

  // After an identity swap, pending actions still address the old seat.
  // Send the alerts they produce to the seat that now holds the account.
  redirectPendingReports(from, to) {
    for (const action of this.actions[0]) {
      if (action.actors.includes(from) || action.meeting?.hasJoined(from)) {
        action.reportRecipients ??= new Map();
        action.reportRecipients.set(from, to);
      }
    }
  }

  createInformation(infoType, ...args) {
    const infoClass = Utils.importGameClass(this.type, "information", infoType);
    const info = new infoClass(...args);
    return info;
  }

  CleansePlayer(player) {
    let action = new Action({
      actor: player,
      game: this.game,
      labels: ["block", "hidden"],
      run: function () {
        this.cleanse(2, this.actor);
      },
    });
    action.do();
  }

  shouldSkipState(state) {
    if (this.ExtraStates == null) {
      this.ExtraStates = [];
    }
    if (this.isConversionNightPhase(state)) {
      // Run whenever the setup lists a role for this phase, even if nobody
      // was dealt that role. Skip only when the setup does not use it.
      return !this.setupUsesConversionPhase(state);
    }
    if (this.HaveHostingState == true) {
      return true;
    }
    if (this.HaveTreasureChestState == true) {
      this.events.emit("extraStateCheck", "Treasure Chest");
      if (!this.ExtraStates.includes("Treasure Chest")) {
        this.HaveTreasureChestState = false;
      } else {
        return true;
      }
    }
    if (this.HavePrologueState == true) {
      this.events.emit("extraStateCheck", "Prologue");
      if (!this.ExtraStates.includes("Prologue")) {
        this.HavePrologueStateBlock = null;
      } else {
        return true;
      }
    }
    if (state == "Day") {
      if (this.HaveHostingStateBlock == "Night") {
        return true;
      }
      if (this.HavePrologueStateBlock == "Night") {
        return true;
      }
      if (this.AdmiralStateBlock == "Night") {
        return true;
      }
    }
    if (state == "Night") {
      if (this.HaveHostingStateBlock == "Day") {
        return true;
      }
      if (this.HavePrologueStateBlock == "Day") {
        return true;
      }
      if (this.AdmiralStateBlock == "Day") {
        return true;
      }
    }
    if (state == "Dawn" || state == "Dusk") {
      if (this.HaveHostingStateBlock != null) {
        return true;
      }
      if (this.HavePrologueStateBlock != null) {
        return true;
      }
      if (this.AdmiralStateBlock != null) {
        return true;
      }
    }
    for (let player of this.alivePlayers()) {
      if (player.hasItem("Ouija Board")) {
        return true;
      }
    }

    if (this.ResistanceMode) {
      if (state == "Day") {
        return true;
      }
    } else if (state == "Team Approval" || state == "Mission") {
      return true;
    }

    return false;
  }

  resetIdentities(winners) {
    if (!this.swaps) return;

    for (let swap of this.swaps) {
      swap[0].swapIdentity(swap[1], winners);
    }

    delete this.swaps;
  }

  createNextStateTimer(stateInfo) {
    if (this.tutorialSettings) return;
    let length = stateInfo.length;
    const isSpeedRounds = Boolean(this.getGameSetting("Speed Rounds"));

    if (isSpeedRounds && stateInfo.name === "Day") {
      length = Random.randInt(20, 25) * 1000;
    } else if (isSpeedRounds && stateInfo.name === "Night") {
      length = Random.randInt(5, 8) * 1000;
    }

    let totalPlayers = this.players.length;
    let alivePlayers = this.alivePlayers().length;
    if (
      !isSpeedRounds &&
      this.getStateName() == "Day" &&
      this.isTimerScaling() &&
      totalPlayers - 1 > alivePlayers
    ) {
      length = Math.ceil((length * alivePlayers) / totalPlayers);
    }
    if (
      !isSpeedRounds &&
      this.getStateName() == "Day" &&
      this.TimerDecayAmount > 0
    ) {
      length = length - this.TimerDecayAmountTotal;
      this.TimerDecayAmountTotal += this.TimerDecayAmount;
      if (length < 1000 * 60) {
        length = 1000 * 60;
      }
    }
    // A conversion phase always runs its full clock. A timeout skips the
    // action. It does not open a veg-kick vote.
    if (this.isTest || this.isConversionNightPhase(this.getStateName())) {
      this.createTimer("main", length, () => this.gotoNextState());
    } else {
      this.createTimer("main", length, () => this.checkVeg());
    }
    this.checkAllMeetingsReady();
  }

  checkAllMeetingsReady() {
    // Submitting the action must not end Becoming, Swapping, or Converting.
    if (this.isConversionNightPhase(this.getStateName())) return;
    return super.checkAllMeetingsReady();
  }

  getRoleNightOrder() {
    var roleName;
    var nightActions = [];
    var nightActionValue = [];
    var MAFIA_IN_GAME = false;
    for (let x = 0; x < this.PossibleRoles.length; x++) {
      roleName = this.PossibleRoles[x].split(":")[0];
      if (this.getRoleAlignment(roleName) == "Mafia") {
        MAFIA_IN_GAME = true;
      }
      if (rolePriority[this.type][roleName]) {
        for (
          let y = 0;
          y < rolePriority[this.type][roleName].ActionNames.length;
          y++
        ) {
          nightActions.push(
            `${roleName}: ${rolePriority[this.type][roleName].ActionNames[y]}`
          );
          nightActionValue.push(
            rolePriority[this.type][roleName].ActionValues[y]
          );
        }
      }
    }
    if (MAFIA_IN_GAME) {
      nightActions.push(`Mafia: Kill`);
      nightActionValue.push(-1);
    }
    let tempValue;
    let text;
    for (let w = 0; w < nightActionValue.length; w++) {
      for (let r = 0; r < nightActionValue.length; r++) {
        if (nightActionValue[w] < nightActionValue[r]) {
          tempValue = nightActionValue[w];
          text = nightActions[w];
          nightActionValue[w] = nightActionValue[r];
          nightActions[w] = nightActions[r];
          nightActionValue[r] = tempValue;
          nightActions[r] = text;
        }
      }
    }
    //let info = rolePriority[this.type][roleName];
    return nightActions.join(", ");
  }
};
