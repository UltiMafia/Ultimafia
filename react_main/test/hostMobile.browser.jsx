// Browser fixture for test/run-host-mobile.cjs: the real HostBrowser page with
// a signed-in user and populated setups, inside the same phone content frame
// Main renders. The runner answers setup search and user search requests.
import React from "react";
import ReactDOM from "react-dom";
import { BrowserRouter } from "react-router-dom";
import { Box, CssBaseline, ThemeProvider } from "@mui/material";
import HostBrowser from "../src/pages/Play/Host/HostBrowser";
import { SheetProvider } from "../src/components/Sheet";
import { getSiteTheme } from "../src/constants/themes";
import { SiteInfoContext, UserContext } from "../src/Contexts";
import "../src/css/main.css";

const palette =
  new URLSearchParams(location.search).get("palette") === "light"
    ? "light"
    : "dark";
document.documentElement.classList.add(`${palette}-mode`);
const theme = getSiteTheme(null, palette);

const mafiaRoles = {
  Cop: { name: "Cop", alignment: "Village", description: [] },
  Gunsmith: { name: "Gunsmith", alignment: "Village", description: [] },
  Villager: { name: "Villager", alignment: "Village", description: [] },
  Hooker: { name: "Hooker", alignment: "Mafia", description: [] },
  Mafioso: { name: "Mafioso", alignment: "Mafia", description: [] },
  Doctor: { name: "Doctor", alignment: "Village", description: [] },
  Detective: { name: "Detective", alignment: "Village", description: [] },
  Godfather: { name: "Godfather", alignment: "Mafia", description: [] },
};

const user = {
  id: "test-user",
  name: "TestUser",
  loggedIn: true,
  loaded: true,
  settings: {},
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
    Jotto: {},
  },
  roles: {
    Mafia: Object.values(mafiaRoles),
    Jotto: [],
  },
  modifiers: { Mafia: [], Jotto: [] },
};

ReactDOM.render(
  <ThemeProvider theme={theme} noSsr defaultMode={palette}>
    <CssBaseline />
    <UserContext.Provider value={user}>
      <SiteInfoContext.Provider value={siteInfo}>
        <BrowserRouter>
          <SheetProvider>
            <Box
              sx={{
                width: "1080px",
                maxWidth: "100%",
                mx: "auto",
                px: { xs: 1, md: 3 },
                py: 1,
              }}
            >
              <HostBrowser />
            </Box>
          </SheetProvider>
        </BrowserRouter>
      </SiteInfoContext.Provider>
    </UserContext.Provider>
  </ThemeProvider>,
  document.getElementById("root"),
  () => {
    window.__hostMobileReady = true;
  }
);
