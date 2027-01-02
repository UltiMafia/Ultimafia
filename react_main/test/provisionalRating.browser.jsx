import React from "react";
import ReactDOM from "react-dom";
import { BrowserRouter } from "react-router-dom";
import axios from "axios";
import { CssBaseline, Paper, ThemeProvider, Typography } from "@mui/material";
import { UserContext, SiteInfoContext } from "Contexts";
import { SkillRatingCard } from "pages/User/Profile";
import Miniprofile from "components/Miniprofile";
import { getSiteTheme } from "constants/themes";
import "css/main.css";
import "css/user.css";
import "css/pixelArt.css";

axios.defaults.adapter = async (config) => ({ config, data: [], status: 200 });

const params = new URLSearchParams(window.location.search);
const palette = params.get("theme") === "light" ? "light" : "dark";
const mode = params.get("mode") || "showcase";
document.documentElement.classList.add(`${palette}-mode`);

const provisionalSkillRating = {
  mu: 31.5,
  sigma: 4.5,
  conservativeRank: 29.25,
  gamesPlayed: 60,
  required: 100,
  provisional: true,
  rank: null,
  tier: null,
  lastRatedAt: Date.now(),
};
const provisionalUser = {
  id: "provisional-fixture",
  name: "ProvisionalPlayer",
  pronouns: "",
  props: {},
  avatar: false,
  skillRating: provisionalSkillRating,
  stats: {
    Mafia: {
      all: {
        wins: { count: 34, total: 60 },
        abandons: { count: 1, total: 60 },
      },
    },
  },
  settings: {},
  trophies: [],
  kudos: 0,
  karma: 0,
  achievements: [],
};
const zeroUser = {
  ...provisionalUser,
  id: "zero-fixture",
  name: "ZeroPlayer",
  skillRating: {
    gamesPlayed: 0,
    required: 100,
    provisional: false,
    rank: null,
    tier: null,
  },
  stats: { Mafia: { all: {} } },
};
const hiddenUser = {
  ...provisionalUser,
  id: "hidden-fixture",
  name: "HiddenPlayer",
  settings: { hideStatistics: true },
};
const establishedUser = {
  ...provisionalUser,
  id: "established-fixture",
  name: "EstablishedPlayer",
  skillRating: {
    mu: 33,
    sigma: 3,
    conservativeRank: 31.5,
    gamesPlayed: 150,
    required: 100,
    provisional: false,
    rank: 12,
    tier: "Gold",
    lastRatedAt: Date.now(),
  },
};

function Fixture() {
  return (
    <BrowserRouter>
      <ThemeProvider theme={getSiteTheme(undefined, palette)} defaultMode={palette}>
        <CssBaseline />
        <SiteInfoContext.Provider
          value={{
            showAlert() {},
            achievementsRaw: { Mafia: Array(40).fill(true) },
            cacheVal: 1,
            rolesRaw: {},
          }}
        >
          <UserContext.Provider
            value={{
              id: "viewer",
              loggedIn: true,
              settings: {},
              perms: {},
              autoContrastColor: (color) => color,
            }}
          >
            {mode === "edge" ? (
              <div data-testid="edge-fixture" style={{ display: "flex", gap: 16, padding: 16 }}>
                <div data-testid="edge-zero">
                  <Miniprofile user={zeroUser} />
                </div>
                <div data-testid="edge-hidden">
                  <Miniprofile user={hiddenUser} />
                </div>
                <div data-testid="edge-established">
                  <Miniprofile user={establishedUser} />
                </div>
              </div>
            ) : (
              <div
                data-testid="provisional-fixture"
                style={{ display: "flex", gap: 28, padding: 24, alignItems: "flex-start" }}
              >
                <div style={{ width: 430 }}>
                  <Typography variant="subtitle2" sx={{ mb: 1, fontWeight: 700 }}>
                    Profile page
                  </Typography>
                  <div className="profile" data-testid="profile-card">
                    <div className="box-panel ratings" style={{ padding: 12 }}>
                      <SkillRatingCard
                        skillRating={provisionalSkillRating}
                        goldColor={palette === "light" ? "#b8860b" : "gold"}
                      />
                    </div>
                  </div>
                </div>
                <div style={{ width: 360 }}>
                  <Typography variant="subtitle2" sx={{ mb: 1, fontWeight: 700 }}>
                    In-game player card
                  </Typography>
                  <Paper elevation={4} data-testid="miniprofile-card">
                    <Miniprofile user={provisionalUser} />
                  </Paper>
                </div>
              </div>
            )}
          </UserContext.Provider>
        </SiteInfoContext.Provider>
      </ThemeProvider>
    </BrowserRouter>
  );
}

ReactDOM.render(<Fixture />, document.getElementById("root"), () => {
  window.__provisionalRatingReady = true;
});
