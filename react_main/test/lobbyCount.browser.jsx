// Real PlayerCount, popover and sheet; the runner supplies /info responses.
import React from "react";
import ReactDOM from "react-dom";
import { BrowserRouter } from "react-router-dom";
import { CssBaseline, ThemeProvider } from "@mui/material";
import { PlayerCount } from "../src/pages/Play/LobbyBrowser/PlayerCount";
import { SheetProvider } from "../src/components/Sheet";
import { SiteInfoContext, UserContext } from "../src/Contexts";
import { getSiteTheme } from "../src/constants/themes";
import "../src/css/main.css";

const params = new URLSearchParams(window.location.search);
const mode = params.get("mode") === "light" ? "light" : "dark";
document.documentElement.classList.add(`${mode}-mode`);
document.documentElement.setAttribute(`data-${mode}`, "");
window.localStorage.removeItem("mui-mode");

const cases = [
  { id: "finished", status: "Finished", players: 0 },
  { id: "finished-with-players", status: "Finished", players: 7 },
  { id: "empty", status: "Open", players: 0 },
  { id: "partial", status: "Open", players: 3 },
  { id: "full", status: "In Progress", players: 7 },
];
const root = document.createElement("div");
document.body.append(root);
Object.assign(document.body.style, {
  margin: "24px",
});

ReactDOM.render(
  <BrowserRouter>
    <ThemeProvider theme={getSiteTheme(undefined, mode)} defaultMode={mode} noSsr>
      <CssBaseline enableColorScheme />
      <UserContext.Provider value={{ settings: {}, autoContrastColor: color => color }}>
        <SiteInfoContext.Provider value={{ showAlert: () => {} }}>
          <SheetProvider>
            {cases.map(({ id, status, players }) => (
              <div key={id} data-case={id} style={{ marginBottom: 20 }}>
                <PlayerCount
                  game={{ setup: { total: 7 }, endTime: Date.now() - 420000 }}
                  gameId={id}
                  status={status}
                  numSlotsTaken={players}
                  spectatingAllowed
                  spectatorCount={2}
                />
              </div>
            ))}
          </SheetProvider>
        </SiteInfoContext.Provider>
      </UserContext.Provider>
    </ThemeProvider>
  </BrowserRouter>,
  root,
  () => (window.__lobbyCountReady = true),
);
