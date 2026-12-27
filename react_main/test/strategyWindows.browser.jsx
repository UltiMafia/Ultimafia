// Real StrategiesPanel / StrategiesSection / floating-window layer, with the
// strategy API answered from fixtures. Open with ?mode=desktop (default) or
// ?mode=mobile; the runner (test/run-strategy-windows.cjs) drives both.
import React, { useState } from "react";
import ReactDOM from "react-dom";
import { BrowserRouter } from "react-router-dom";
import { Box, Stack, Typography, CssBaseline, ThemeProvider } from "@mui/material";
import axios from "axios";

import { StrategiesPanel, StrategiesSection } from "../src/components/Strategies";
import { StrategyWindowsProvider } from "../src/components/strategyWindows/StrategyWindowsContext";
import FloatingStrategyWindows from "../src/components/strategyWindows/FloatingStrategyWindows";
import { GameContext, SiteInfoContext, UserContext } from "../src/Contexts";
import { getSiteTheme } from "../src/constants/themes";
import "../src/css/main.css";
import { MobileLayout, GameTypeContext } from "../src/pages/Game/Game";
import { GuidesMovedHint } from "../src/pages/Game/MafiaGame";

function guide(id, title, content, minutesAgo) {
  return {
    id,
    title,
    content,
    createdAt: 1700000000000 - minutesAgo * 60000,
    updatedAt: 1700000000000 - minutesAgo * 60000,
    voteCount: 0,
    deleted: false,
    author: { id: "author-1", name: "Anchor", groups: [] },
  };
}

const FIXTURES = {
  setupOpen: [
    guide("guide-open-1", "Vote on day one", "Never skip the first vote. **Pressure** wins games.", 3),
    guide("guide-open-2", "Keep a claim sheet", "Write down every claim, then check them against the deaths.", 2),
  ],
  setupRandom: [
    guide("guide-random-1", "Random setups reward volume", "Talk early; the info is in who talks to whom.", 1),
  ],
  // Enough guides that the Info tab has to scroll on a phone.
  setupMobile: Array.from({ length: 8 }, (_, index) =>
    guide(
      `guide-mobile-${index + 1}`,
      `Info tab guide ${index + 1}`,
      `Body of guide ${index + 1}. Read it while the game runs.\n\n` + "A long strategy paragraph with useful advice.\n\n".repeat(50) + "END OF GUIDE",
      index
    )
  ),
};

// No backend: the guide list comes from the fixtures above.
axios.defaults.adapter = (config) => {
  const setupId = config.params && config.params.setupId;
  const data = FIXTURES[setupId] || [];
  return Promise.resolve({
    data,
    status: 200,
    statusText: "OK",
    headers: {},
    config,
  });
};

const user = {
  loaded: true,
  loggedIn: true,
  id: "me",
  name: "Me",
  perms: { postReply: true, vote: true, viewDeleted: false },
  settings: {},
  autoContrastColor: (color) => color,
};
const rolesRaw = {
  Cop: { alignment: "Village" },
  Doctor: { alignment: "Village" },
  Tracker: { alignment: "Village" },
  Watcher: { alignment: "Village" },
  Villager: { alignment: "Village" },
  Disguiser: { alignment: "Mafia" },
  Mafioso: { alignment: "Mafia" },
};
const siteInfo = {
  showAlert: () => {},
  hideAllAlerts: () => {},
  rolesRaw: { Mafia: rolesRaw },
};

const mode = new URLSearchParams(window.location.search).get("mode") || "desktop";

function DesktopRig() {
  return (
    <Stack direction="row" spacing={2} sx={{ p: 2, alignItems: "flex-start" }}>
      <Box sx={{ width: 340 }} data-testid="panel-open">
        <StrategiesPanel setupId="setupOpen" title="Open Roles 12P" />
      </Box>
      <Box sx={{ width: 340 }} data-testid="panel-random">
        <StrategiesPanel setupId="setupRandom" title="Random 15P" />
      </Box>
      <Typography variant="caption" sx={{ opacity: 0.6 }}>
        The pop-out buttons open a draggable, resizable guide window.
      </Typography>
    </Stack>
  );
}

const mobileSetup = {
  id: "setupMobile",
  name: "Open Roles 12P",
  gameType: "Mafia",
  total: 12,
  ranked: true,
  competitive: true,
  creator: { id: "author-1", name: "Anchor", groups: [] },
  gameSettings: {},
  roles: [{ Cop: 1, Doctor: 1, Tracker: 1, Watcher: 1, Villager: 6, Disguiser: 1, Mafioso: 1 }],
};

// Exercise the real Info-tab wrapper, not a stand-in with different CSS: the
// mobile TopBar's setup details (rendered by MobileLayout inside the tab) and
// the guide list share the tab's one scrolling page.
function MobileRig() {
  const [selectedPanel, setSelectedPanel] = useState("info");
  const game = {
    gameId: "mobile-info-fixture",
    selectedPanel, setSelectedPanel, settings: {}, updateSettings: () => {},
    onLeaveGameClick: () => {},
    setup: mobileSetup,
    options: { gameTypeOptions: {} },
    history: { states: { 0: { name: "Day 1" } }, currentState: 0 },
    review: false,
    dev: false,
  };
  return (
    <GameContext.Provider value={game}>
      <GameTypeContext.Provider value={{ singleState: true }}>
        {/* className="game" so the game's panel styles apply, as on the real
            game page. */}
        <Stack
          className="game"
          sx={{ width: "100%", height: "100dvh", overflow: "hidden" }}
          data-testid="phone"
        >
          <MobileLayout
            chatTab
            outerLeftContent={<div>Players</div>}
            centerContent={<div>Chat</div>}
            innerRightContent={
              <GuidesMovedHint onOpenGuides={() => setSelectedPanel("info")} />
            }
            additionalInfoContent={
              <StrategiesSection setupId="setupMobile" title="Open Roles 12P" variant="inline" />
            }
          />
        </Stack>
      </GameTypeContext.Provider>
    </GameContext.Provider>
  );
}

// The app shell puts the colour scheme class on <html>; main.css keys its
// --scheme-color-* variables off it.
document.documentElement.classList.add("dark-mode");

// Mount into the page's #root so main.css's full-height shell applies.
const root = document.getElementById("root");

ReactDOM.render(
  <BrowserRouter>
    <ThemeProvider theme={getSiteTheme()} defaultMode="dark" noSsr>
      <CssBaseline />
      <UserContext.Provider value={user}>
        <SiteInfoContext.Provider value={siteInfo}>
          <StrategyWindowsProvider>
            {mode === "mobile" ? <MobileRig /> : <DesktopRig />}
            <FloatingStrategyWindows />
          </StrategyWindowsProvider>
        </SiteInfoContext.Provider>
      </UserContext.Provider>
    </ThemeProvider>
  </BrowserRouter>,
  root,
  () => (window.__strategyWindowsReady = true),
);
