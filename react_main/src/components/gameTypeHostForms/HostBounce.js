import axios from "axios";

import {
  getDefaults,
  persistDefaults,
  sortInitialFormFields,
} from "./DefaultValues";
import { Lobbies } from "Constants";
import { BOUNCE_MODES, DEFAULT_MAP_IDS, decodeMapCode, encodeMapCode, normalizeTeams } from "shared/bounceMaps";

export default function HostBounce(preSelectedMap) {
  const gameType = "Bounce";
  const defaults = getDefaults(gameType);

  const initialFormFields = [
    {
      label: "Mode",
      ref: "mode",
      type: "select",
      value: defaults.mode,
      options: BOUNCE_MODES.map((mode) => ({ label: mode, value: mode })),
    },
    {
      label: "Teams",
      ref: "teams",
      type: "select",
      value: normalizeTeams(defaults.teams),
      options: [
        { label: "Free-for-all", value: 0 },
        { label: "2 teams (Red / Blue)", value: 2 },
        { label: "3 teams (Red / Blue / Green)", value: 3 },
        { label: "4 teams (Red / Blue / Green / Yellow)", value: 4 },
      ],
    },
    {
      label: "Rounds to Win",
      ref: "roundsToWin",
      type: "number",
      value: defaults.roundsToWin,
      min: 1,
      max: 20,
    },
    {
      label: "Round Time (seconds, 0 = no limit)",
      ref: "roundTime",
      type: "number",
      value: defaults.roundTime,
      min: 0,
      max: 900,
      step: 10,
    },
    {
      label: "Map",
      ref: "mapSelection",
      type: "bounceMapPicker",
      value: { id: preSelectedMap || defaults.mapId },
    },
    {
      label: "Custom Map Code",
      ref: "mapCode",
      type: "text",
      textStyle: "large",
      value: defaults.mapCode,
      placeholder: "Paste a BNC1: map code from the Bounce editor",
      showIf: (_deps, fields) =>
        fields.find((field) => field.ref === "mapSelection")?.value.id === "custom",
    },
    {
      label: "Lobby",
      ref: "lobby",
      type: "select",
      value: "Games",
      options: Lobbies.map((lobby) => ({ label: lobby, value: lobby })),
    },
    {
      label: "Lobby Name",
      ref: "lobbyName",
      type: "text",
      value: defaults.lobbyName,
    },
    {
      label: "Private",
      ref: "private",
      type: "boolean",
      value: defaults.private,
    },
    {
      label: "Anonymous Game",
      ref: "anonymousGame",
      type: "boolean",
      value: defaults.anonymousGame,
    },
    {
      label: "Deck ID",
      ref: "anonymousDeckId",
      type: "deckPicker",
      value: defaults.anonymousDeckId,
      showIf: "anonymousGame",
    },
    {
      label: "Allow Guests",
      ref: "guests",
      type: "boolean",
      value: defaults.guests,
    },
    {
      label: "Spectating",
      ref: "spectating",
      type: "boolean",
      value: defaults.spectating,
    },
    {
      label: "Scheduled",
      ref: "scheduled",
      type: "boolean",
    },
    {
      label: "Ready Check",
      ref: "readyCheck",
      type: "boolean",
      value: defaults.readyCheck,
    },
    {
      label: "Start Date",
      ref: "startDate",
      type: "datetime-local",
      showIf: "scheduled",
      value: Date.now() + 6 * 60 * 1000,
      min: Date.now() + 6 * 60 * 1000,
      max: Date.now() + 4 * 7 * 24 * 60 * 60 * 1000,
    },
  ];

  sortInitialFormFields(initialFormFields);

  function onHostGame(setupId, getFormFieldValue) {
    const scheduled = getFormFieldValue("scheduled");

    if (setupId) {
      const { id: mapId, revision: mapRevision } = getFormFieldValue("mapSelection");
      let mapCode = "";
      if (mapId === "custom") {
        const result = decodeMapCode(getFormFieldValue("mapCode"));
        if (!result.ok) return Promise.reject(new Error(result.error));
        mapCode = encodeMapCode(result.map);
      } else if (!DEFAULT_MAP_IDS.includes(mapId) && !mapRevision) {
        return Promise.reject(new Error("Wait for the map preview to load or choose another map."));
      }
      const hostPromise = axios.post("/api/game/host", {
        gameType: gameType,
        setup: setupId,
        lobby: getFormFieldValue("lobby"),
        lobbyName: getFormFieldValue("lobbyName"),
        private: getFormFieldValue("private"),
        guests: getFormFieldValue("guests"),
        spectating: getFormFieldValue("spectating"),
        scheduled:
          scheduled && new Date(getFormFieldValue("startDate")).getTime(),
        readyCheck: getFormFieldValue("readyCheck"),
        mode: getFormFieldValue("mode"),
        teams: normalizeTeams(getFormFieldValue("teams")),
        roundsToWin: Number(getFormFieldValue("roundsToWin")) || 3,
        roundTime: Number(getFormFieldValue("roundTime")) || 0,
        mapId,
        mapRevision,
        mapCode,
        anonymousGame: getFormFieldValue("anonymousGame"),
        anonymousDeckId: getFormFieldValue("anonymousDeckId"),
      });

      return hostPromise.then((response) => {
        for (const key of Object.keys(defaults)) {
          const value = getFormFieldValue(key);
          if (value !== undefined) defaults[key] = value;
        }
        defaults.mapId = mapId;
        defaults.mapCode = mapCode;
        try {
          persistDefaults(gameType, defaults);
        } catch {
          // A full or disabled localStorage must not hide a successful host.
        }
        return response;
      });
    } else {
      return null;
    }
  }

  return [initialFormFields, onHostGame];
}
