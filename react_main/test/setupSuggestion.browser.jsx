// Browser regression and screenshot fixture for pregame setup changes and
// setup suggestions: the real lobby top bar, chat row, setup browser dialog
// and entry button. ?role=host|player, ?ranked=0, ?apply=1 (suggestion already
// applied), ?started=1 (game in progress), ?competitive=1, ?spectator=1, ?dev=1,
// ?gameType=Secret%20Dictator, ?panel=chat|info|actions (phone initial tab), ?light=1.
import React, { useState } from "react";
import ReactDOM from "react-dom";
import { BrowserRouter } from "react-router-dom";
import { Box, CssBaseline, Stack, ThemeProvider } from "@mui/material";
import axios from "axios";
import { getSiteTheme } from "../src/constants/themes";
import {
  GameTypeContext,
  MobileLayout,
  PlayerList,
  TextMeetingLayout,
  ThreePanelLayout,
  TopBar,
} from "../src/pages/Game/Game";
import { StrategiesPanel, StrategiesSection } from "../src/components/Strategies";
import { GameContext, SiteInfoContext, UserContext } from "../src/Contexts";
import "../src/css/main.css";
import "../src/css/game.css";

const params = new URLSearchParams(window.location.search);
const viewerRole = params.get("role") === "host" ? "host" : "player";
const ranked = params.get("ranked") !== "0";
const applySuggestion = params.get("apply") === "1";
const started = params.get("started") === "1";
const competitive = params.get("competitive") === "1";
const isSpectator = params.get("spectator") === "1";
const isDev = params.get("dev") === "1";
const light = params.get("light") === "1";
const initialPanel = params.get("panel") || "chat";
const fixtureGameType = params.get("gameType") || "Mafia";
const bounceTeams = Number(params.get("bounceTeams")) || 0;
const isNonMafia = fixtureGameType !== "Mafia";

const mode = light ? "light" : "dark";
document.documentElement.classList.add(`${mode}-mode`);
document.documentElement.setAttribute(`data-${mode}`, "");
window.localStorage.removeItem("mui-mode");
const theme = getSiteTheme(undefined, mode);

const mafiaRoles = {
  Villager: { name: "Villager", alignment: "Village", description: [], tags: [] },
  Doctor: { name: "Doctor", alignment: "Village", description: [], tags: [] },
  Detective: { name: "Detective", alignment: "Village", description: [], tags: [] },
  Cop: { name: "Cop", alignment: "Village", description: [], tags: [] },
  Mafioso: { name: "Mafioso", alignment: "Mafia", description: [], tags: [] },
  Godfather: { name: "Godfather", alignment: "Mafia", description: [], tags: [] },
  Hooker: { name: "Hooker", alignment: "Mafia", description: [], tags: [] },
};

const secretDictatorRoles = {
  Liberal: { name: "Liberal", alignment: "Liberals", description: [], tags: [] },
  Fascist: { name: "Fascist", alignment: "Fascists", description: [], tags: [] },
  Dictator: { name: "Dictator", alignment: "Fascists", description: [], tags: [] },
};

const chessRoles = {
  Grandmaster: { name: "Grandmaster", alignment: "Town", description: [], tags: [] },
};

const user = {
  id: viewerRole === "host" ? "host-user" : "alice-user",
  name: viewerRole === "host" ? "SmodT" : "Alice",
  loggedIn: true,
  loaded: true,
  settings: {
    messageLayout: "default",
    timestamps: false,
    roleMentions: false,
    terminologyEmoticons: false,
    roleSkins: "",
  },
  perms: {},
  groups: [],
  autoContrastColor: (color) => color,
};

const siteInfo = {
  cacheVal: 1,
  alerts: [],
  showAlert() {},
  hideAllAlerts() {},
  rolesRaw: {
    Mafia: mafiaRoles,
    "Secret Dictator": secretDictatorRoles,
    Chess: chessRoles,
  },
  roles: {
    Mafia: Object.values(mafiaRoles),
    "Secret Dictator": Object.values(secretDictatorRoles),
    Chess: Object.values(chessRoles),
  },
  modifiers: { Mafia: [], "Secret Dictator": [], Chess: [] },
};

const host = {
  id: "p-host",
  userId: "host-user",
  name: "SmodT",
  avatar: "0",
  left: false,
  alive: true,
  guest: false,
};
const alice = {
  id: "p-alice",
  userId: "alice-user",
  name: "Alice",
  avatar: "1",
  left: false,
  alive: true,
  guest: false,
};
const bob = {
  id: "p-bob",
  userId: "bob-user",
  name: "Bob",
  avatar: "2",
  left: false,
  alive: true,
  guest: false,
};

function makeSetup(id, name, extraRoles = {}) {
  if (fixtureGameType === "Chess") {
    return {
      id,
      name,
      gameType: fixtureGameType,
      closed: false,
      roles: [{ Grandmaster: 2 }],
      total: 2,
      ranked,
      competitive: false,
    };
  }
  if (isNonMafia) {
    return {
      id,
      name,
      gameType: fixtureGameType,
      closed: false,
      roles: [{ Liberal: 3, Fascist: 1, Dictator: 1 }],
      total: 5,
      ranked,
      competitive: false,
    };
  }
  return {
    id,
    name,
    gameType: "Mafia",
    closed: false,
    roles: [
      {
        Villager: 6,
        Doctor: 1,
        Detective: 1,
        Mafioso: 2,
        ...extraRoles,
      },
    ],
    total: 10,
    ranked,
    competitive: false,
  };
}

const currentSetup = makeSetup(
  applySuggestion ? "setup-ranked-1" : "setup-current",
  applySuggestion ? "Ranked Snowball" : "Ranked Clinic"
);
const suggestedSetup = makeSetup("setup-ranked-1", "Ranked Snowball");
const setupResults = [
  suggestedSetup,
  makeSetup("setup-ranked-2", "Ranked Mafia Madness", { Mafioso: 3, Villager: 5 }),
  makeSetup("setup-ranked-3", "Ranked Precise", {
    Villager: 5,
    Doctor: 1,
    Cop: 1,
    Godfather: 1,
    Hooker: 1,
    Mafioso: 1,
  }),
  makeSetup("setup-ranked-4", "Ranked Chaos", { Villager: 7, Godfather: 1, Mafioso: 2 }),
];

window.__searchQueries = [];
axios.defaults.adapter = (config) => {
  if (config.url && config.url.startsWith("/api/setup/search")) {
    window.__searchQueries.push(config.url);
    return Promise.resolve({
      data: { setups: setupResults, pages: 1 },
      status: 200,
      headers: {},
      config,
    });
  }
  return Promise.resolve({ data: {}, status: 200, headers: {}, config });
};

const suggestionMessage = {
  id: "setup-suggestion-1",
  senderId: "server",
  content: `Bob suggested the setup: ${suggestedSetup.name} (${suggestedSetup.total} players)`,
  time: Date.now() - 20000,
  setupSuggestion: {
    setupId: suggestedSetup.id,
    setupName: suggestedSetup.name,
  },
};

window.__sent = [];
const socket = {
  readyState: 1,
  on: () => {},
  off: () => {},
  send: (...args) => window.__sent.push(args),
};

function Fixture() {
  const [selectedPanel, setSelectedPanel] = useState(initialPanel);
  const selfId = viewerRole === "host" ? host.id : alice.id;
  const pregameState = {
    name: "Pregame",
    meetings: {},
    roles: {},
    stateEvents: {},
    obituaries: {},
    extraInfo: {},
    winners: null,
    time: Date.now() - 60000,
    dead: {},
    exorcised: {},
    alerts: [
      {
        id: "welcome-alert",
        senderId: "server",
        content: "Welcome to Ranked Lobby! The host starts the game when everyone is ready.",
        time: Date.now() - 60000,
      },
      suggestionMessage,
    ],
  };
  const dayState = {
    name: "Day 1",
    meetings: {},
    roles: {},
    stateEvents: {},
    obituaries: {},
    extraInfo: {},
    winners: null,
    time: Date.now() - 10000,
    dead: {},
    exorcised: {},
    alerts: [],
  };
  const game = {
    gameId: "setup-suggestion-fixture",
    gameType: fixtureGameType,
    active: true,
    review: false,
    finished: false,
    dev: isDev,
    socket,
    setup: currentSetup,
    options: {
      lobby: isNonMafia ? "Games" : "Main",
      ranked,
      competitive,
      spectating: true,
      gameTypeOptions: bounceTeams ? { teams: bounceTeams } : {},
    },
    history: started
      ? { currentState: 0, states: { "-1": pregameState, 0: dayState } }
      : { currentState: -1, states: { "-1": pregameState } },
    stateViewing: started ? 0 : -1,
    updateStateViewing: () => {},
    updateHistory: () => {},
    self: isSpectator ? null : selfId,
    hostId: host.userId,
    isSpectator,
    isParticipant: !isSpectator,
    players:
      fixtureGameType === "Chess"
        ? { [host.id]: host, [alice.id]: alice }
        : { [host.id]: host, [alice.id]: alice, [bob.id]: bob },
    spectators: [],
    settings: user.settings,
    speechFilters: {},
    setupInfo: currentSetup,
    spectatorCount: 0,
    selectedPanel,
    setSelectedPanel,
    onLeaveGameClick: () => {},
    loadAudioFiles: () => {},
    playAudio: () => {},
    stopAudio: () => {},
    stopAudios: () => {},
    kudos: null,
    rolePredictions: {},
    pinnedMessages: [],
    isMessagePinned: () => false,
    onPinMessage: () => {},
    onMessageQuote: () => {},
    onMessageReply: () => {},
    setReplyTarget: () => {},
    speechInput: "",
    changeSetupDialogOpen: false,
    setChangeSetupDialogOpen: () => {},
  };
  const layout = (
    <Box className="game" sx={{ backgroundColor: "background.paper", height: "100%" }}>
      <Stack direction="column" sx={{ height: "100%" }}>
        <TopBar />
        <ThreePanelLayout
          leftPanelContent={<PlayerList />}
          centerPanelContent={<TextMeetingLayout seatActions={false} />}
          rightPanelContent={
            <StrategiesPanel
              setupId={currentSetup.id}
              visible={true}
              title={currentSetup.name}
            />
          }
        />
        <MobileLayout
          outerLeftContent={<PlayerList />}
          centerContent={<TextMeetingLayout seatActions={false} />}
          additionalInfoContent={
            <StrategiesSection
              setupId={currentSetup.id}
              visible={true}
              title={currentSetup.name}
              variant="inline"
            />
          }
        />
      </Stack>
    </Box>
  );
  return (
    <GameContext.Provider value={game}>
      <GameTypeContext.Provider value={{ singleState: false }}>
        {layout}
      </GameTypeContext.Provider>
    </GameContext.Provider>
  );
}

const root = document.getElementById("root");
ReactDOM.render(
  <BrowserRouter>
    <ThemeProvider theme={theme} defaultMode={mode} noSsr>
      <CssBaseline enableColorScheme />
      <UserContext.Provider value={user}>
        <SiteInfoContext.Provider value={siteInfo}>
          <div className="game-session">
            <Fixture />
          </div>
        </SiteInfoContext.Provider>
      </UserContext.Provider>
    </ThemeProvider>
  </BrowserRouter>,
  root,
  () => {
    window.__setupSuggestionReady = true;
  }
);
