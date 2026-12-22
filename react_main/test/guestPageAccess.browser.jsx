// Browser fixture for test/run-guest-page-access.cjs: public pages and
// sign-in/owner status screens rendered with guest and non-owner contexts.
import React from "react";
import ReactDOM from "react-dom";
import { BrowserRouter, Route, Routes } from "react-router-dom";
import { CssBaseline, ThemeProvider } from "@mui/material";
import Setups from "../src/pages/Learn/Setup/SetupPage";
import RolePage from "../src/pages/Learn/role/RolePage";
import Metrics from "../src/pages/Activity/Metrics";
import Invoices from "../src/pages/Policy/Invoices";
import CreateSetup from "../src/pages/Play/CreateSetup/CreateSetup";
import { SiteInfoContext, UserContext } from "../src/Contexts";
import { getSiteTheme } from "../src/constants/themes";
import "../src/css/main.css";

const params = new URLSearchParams(window.location.search);
const member = params.get("state") === "member";
const user = member
  ? {
      id: "member",
      name: "Member",
      loggedIn: true,
      loaded: true,
      avatar: false,
      groups: [],
      perms: {},
      settings: {},
      blockedUsers: [],
      itemsOwned: {},
      autoContrastColor: (color) => color,
      clear() {},
      setInGame() {},
    }
  : {
      loggedIn: false,
      loaded: true,
      perms: {},
      settings: {},
      blockedUsers: [],
      groups: [],
      itemsOwned: {},
      autoContrastColor: (color) => color,
      clear() {},
      setInGame() {},
    };

const role = (alignment, category, description, tags = []) => ({
  alignment,
  category,
  description,
  tags,
  skins: [],
});
const siteInfo = {
  cacheVal: 1,
  rolesRaw: {
    Mafia: {
      Cop: role("Village", "Basic", [
        "Each night, you can choose to visit one player and learn if they are guilty or innocent.",
      ], ["Vanilla"]),
      Villager: role("Village", "Basic", [
        "Each day, you can vote to eliminate a player.",
      ], ["Vanilla"]),
      Mafioso: role("Mafia", "Basic", [
        "Each night, you can choose to kill one player.",
      ], ["Vanilla"]),
    },
  },
  rolesAll: { Mafia: [] },
  modifiers: { Mafia: [] },
  gamesettings: { Mafia: {} },
  items: {},
  emotes: {},
  showAlert() {},
  clearCache() {},
};

function Fixture() {
  return (
    <ThemeProvider theme={getSiteTheme()} noSsr defaultMode="dark">
      <CssBaseline />
      <UserContext.Provider value={user}>
        <SiteInfoContext.Provider value={siteInfo}>
          <BrowserRouter>
            <Routes>
              <Route path="/learn/setup/:setupId" element={<Setups />} />
              <Route path="/learn/role/:RoleName" element={<RolePage />} />
              <Route path="/activity/metrics" element={<Metrics />} />
              <Route path="/policy/invoices" element={<Invoices />} />
              <Route path="/play/create" element={<CreateSetup />} />
            </Routes>
          </BrowserRouter>
        </SiteInfoContext.Provider>
      </UserContext.Provider>
    </ThemeProvider>
  );
}

ReactDOM.render(<Fixture />, document.getElementById("root"), () => {
  window.__ready = true;
});
