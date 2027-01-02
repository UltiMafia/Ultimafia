// Browser fixture for test/run-shine-overflow.cjs: the profile prestige tile
// and a competitive lobby row, both with their infinite shine animations.
import React from "react";
import ReactDOM from "react-dom";
import { BrowserRouter } from "react-router-dom";
import { CssBaseline, ThemeProvider } from "@mui/material";
import ProfileTrophies from "../src/pages/User/ProfileTrophies";
import { GameRow } from "../src/pages/Play/LobbyBrowser/GameRow";
import { SheetProvider } from "../src/components/Sheet";
import { getSiteTheme } from "../src/constants/themes";
import { SiteInfoContext, UserContext } from "../src/Contexts";
import "../src/css/main.css";
import "../src/css/user.css";

const params = new URLSearchParams(location.search);
const mobile = params.get("mobile") === "1";
const palette = params.get("palette") === "light" ? "light" : "dark";
document.documentElement.classList.add(`${palette}-mode`);
document.documentElement.setAttribute(`data-${palette}`, "");
window.localStorage.removeItem("mui-mode");
const theme = getSiteTheme(null, palette);
const user = {
  id: "me",
  name: "Tester",
  loggedIn: true,
  settings: {},
  perms: {},
  blockedUsers: [],
  autoContrastColor: (color) => color,
};
const siteInfo = {
  showAlert() {},
  hideAllAlerts() {},
  rolesRaw: {
    Mafia: {
      Villager: { name: "Villager", alignment: "Village", description: [] },
    },
  },
  roles: {},
  modifiers: { Mafia: [] },
  emojis: {},
  emotes: {},
  stickers: {},
  cacheVal: 1,
};
const game = {
  id: "competitive-fixture",
  status: "Open",
  players: 3,
  spectating: true,
  spectatorCount: 1,
  broken: false,
  private: false,
  ranked: false,
  competitive: true,
  setup: {
    id: "setup-1",
    name: "Competitive Fixture",
    gameType: "Mafia",
    roles: [{ Villager: 5 }],
    total: 10,
    closed: false,
  },
  lobby: "Competitive",
  lobbyName: "Competitive",
  endTime: 0,
  gameState: "Pregame",
  winnersInfo: { groups: [] },
};

function Fixture() {
  return (
    <div
      className="app-shell"
      style={
        mobile
          ? {
              position: "fixed",
              inset: 0,
              overflow: "hidden",
              display: "flex",
              flexDirection: "column",
            }
          : { minHeight: "100dvh", display: "flex", flexDirection: "column" }
      }
    >
      <div
        className="site-wrapper"
        style={
          mobile
            ? { flex: 1, minHeight: 0, overflowY: "auto", display: "flex", justifyContent: "center" }
            : { flex: 1, display: "flex", justifyContent: "center" }
        }
      >
        <div
          style={{
            width: "1080px",
            maxWidth: "100%",
            padding: mobile ? "8px" : "8px 24px",
            boxSizing: "border-box",
          }}
        >
          <div className="profile">
            <div
              style={{
                display: "grid",
                gridTemplateColumns: mobile ? "minmax(0, 1fr)" : "minmax(0, 2fr) minmax(0, 1fr)",
                gap: "16px",
                alignItems: "start",
              }}
            >
              <div className="box-panel" style={{ padding: "16px" }}>
                Profile content
              </div>
              <div className="box-panel" style={{ padding: "16px" }}>
                <div className="content trophies-content">
                  <ProfileTrophies
                    kudos={90}
                    karmaInfo={{ voteCount: 12 }}
                    points={33278}
                    pointsNegative={7543}
                    championshipPoints={19}
                  />
                </div>
              </div>
            </div>
            <div style={{ display: "flex", marginTop: "16px", minWidth: 0 }}>
              <div style={{ minWidth: "16px", background: "gold", flexShrink: 0 }} />
              <GameRow
                game={game}
                showLobbyName
                showGameTypeIcon
                showGameState
              />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

ReactDOM.render(
  <BrowserRouter>
    <ThemeProvider theme={theme} defaultMode={palette} noSsr>
      <CssBaseline enableColorScheme />
      <UserContext.Provider value={user}>
        <SiteInfoContext.Provider value={siteInfo}>
          <SheetProvider>
            <Fixture />
          </SheetProvider>
        </SiteInfoContext.Provider>
      </UserContext.Provider>
    </ThemeProvider>
  </BrowserRouter>,
  document.getElementById("root"),
  () => {
    window.__shineFixtureReady = true;
  },
);
