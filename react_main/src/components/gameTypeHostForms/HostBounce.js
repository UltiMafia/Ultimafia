import axios from "axios";

import {
  getDefaults,
  persistDefaults,
  sortInitialFormFields,
} from "./DefaultValues";
import { Lobbies } from "Constants";
import { BOUNCE_MODES, DEFAULT_MAPS } from "shared/bounceMaps";

export default function HostBounce() {
  const gameType = "Bounce";
  const defaults = getDefaults(gameType);

  const mapOptions = [
    ...DEFAULT_MAPS.map((map) => ({
      label: `${map.name} — ${map.author}`,
      value: map.id,
    })),
    { label: "Custom map code", value: "custom" },
  ];

  const initialFormFields = [
    {
      label: "Mode",
      ref: "mode",
      type: "select",
      value: defaults.mode,
      options: BOUNCE_MODES.map((mode) => ({ label: mode, value: mode })),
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
      ref: "mapId",
      type: "select",
      value: defaults.mapId,
      options: mapOptions,
    },
    {
      label: "Custom Map Code",
      ref: "mapCode",
      type: "text",
      value: defaults.mapCode,
      placeholder: "Paste a BNC1: map code from the Bounce editor",
      showIf: (_deps, fields) =>
        (fields.find((field) => field.ref === "mapId")?.value ||
          defaults.mapId) === "custom",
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
      const mapId = getFormFieldValue("mapId");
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
        roundsToWin: Number(getFormFieldValue("roundsToWin")) || 3,
        roundTime: Number(getFormFieldValue("roundTime")) || 0,
        mapId,
        mapCode: mapId === "custom" ? getFormFieldValue("mapCode") : "",
        anonymousGame: getFormFieldValue("anonymousGame"),
        anonymousDeckId: getFormFieldValue("anonymousDeckId"),
      });

      Object.keys(defaults).forEach(function (key) {
        const submittedValue = getFormFieldValue(key);
        if (submittedValue) defaults[key] = submittedValue;
      });
      persistDefaults(gameType, defaults);
      return hostPromise;
    } else {
      return null;
    }
  }

  return [initialFormFields, onHostGame];
}
