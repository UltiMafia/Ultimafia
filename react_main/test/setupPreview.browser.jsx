import React from "react";
import ReactDOM from "react-dom";
import axios from "axios";
import { BrowserRouter } from "react-router-dom";
import { CssBaseline, ThemeProvider } from "@mui/material";
import { GameContext, SiteInfoContext, UserContext } from "../src/Contexts";
import { getSiteTheme } from "../src/constants/themes";
import { GameTypeContext, TopBar } from "../src/pages/Game/Game";
import { FeaturedSetup } from "../src/pages/Play/LobbyBrowser/FeaturedSetup";
import "../src/css/main.css";

const roleNames = [
  "Villager", "Cop", "Doctor", "Gunsmith", "Jailer", "Tracker",
  "Watcher", "Mafioso", "Janitor", "Godfather", "Lawyer", "Framer",
];
const roles = Object.fromEntries(roleNames.map((role) => [role, 1]));
const siteInfo = {
  rolesRaw: {
    Mafia: Object.fromEntries(roleNames.map((role, i) => [
      role, { alignment: i < 7 ? "Village" : "Mafia" },
    ])),
  },
};
const featured = {
  id: "featured-preview",
  gameType: "Mafia",
  name: "The Press Box (TBP)",
  roles: JSON.stringify([roles]),
};
const game = {
  setup: {
    ...featured,
    id: "game-preview",
    name: "Guns n Hookers",
    roles: [Object.fromEntries(Object.entries(roles).slice(0, 10))],
  },
  options: { ranked: true },
  history: { states: { 0: { name: "Day 1" }, 1: { name: "Night 1" } } },
  stateViewing: 0,
};

axios.defaults.adapter = async (config) => {
  if (config.url !== "/api/setup/featuredSetup?featuredCategory=Main") {
    throw new Error(`Unexpected fixture request: ${config.url}`);
  }
  return { data: featured, status: 200, config };
};

ReactDOM.render(
  <BrowserRouter>
    <ThemeProvider theme={getSiteTheme()} defaultMode="dark" noSsr>
      <CssBaseline />
      <SiteInfoContext.Provider value={siteInfo}>
        <UserContext.Provider value={{ settings: {}, perms: {} }}>
          <main>
            <aside data-testid="featured" style={{ width: 660, maxWidth: "100%" }}>
              <FeaturedSetup featuredCategory="Main" />
            </aside>
            <div className="game" data-testid="game" style={{ minHeight: 0 }}>
              <GameTypeContext.Provider value={{ singleState: false }}>
                <GameContext.Provider value={game}>
                  <TopBar />
                </GameContext.Provider>
              </GameTypeContext.Provider>
            </div>
          </main>
        </UserContext.Provider>
      </SiteInfoContext.Provider>
    </ThemeProvider>
  </BrowserRouter>,
  document.getElementById("root")
);
