// Test page for test/run-moderation-tabs.cjs: the real Moderation page under
// its routes, with /api/mod/banAppeals answered by the runner.
import React from "react";
import ReactDOM from "react-dom";
import { BrowserRouter, Route, Routes } from "react-router-dom";
import { createTheme, Paper, ThemeProvider } from "@mui/material";
import Moderation from "../src/pages/Policy/Moderation";
import { UserContext } from "../src/Contexts";

const params = new URLSearchParams(window.location.search);
const permsParam = params.get("perms") || "full";
const fullPermissions = permsParam === "full";
const loggedIn = fullPermissions || permsParam === "loggedin";
const perms = fullPermissions
  ? {
      viewModActions: true,
      manageCompetitive: true,
      whitelist: true,
      approveGithubLinks: true,
      unban: true,
    }
  : {};
const user = { loaded: true, loggedIn, perms };

const theme = createTheme({ palette: { mode: "dark" } });

function Section({ name }) {
  return <div data-section={name}>{name}</div>;
}

ReactDOM.render(
  <ThemeProvider theme={theme}>
    <UserContext.Provider value={user}>
      <BrowserRouter>
        <Paper sx={{ p: 2, m: 2 }}>
          <Routes>
            <Route path="/policy/moderation" element={<Moderation />}>
              <Route index element={<Section name="log" />} />
              <Route path="handbook" element={<Section name="handbook" />} />
              <Route path="volunteer" element={<Section name="volunteer" />} />
              <Route path="reports" element={<Section name="reports" />} />
              <Route
                path="competitive"
                element={<Section name="competitive" />}
              />
              <Route
                path="flagged-intake"
                element={<Section name="flagged-intake" />}
              />
              <Route
                path="github-links"
                element={<Section name="github-links" />}
              />
              <Route
                path="ban-appeals"
                element={<Section name="ban-appeals" />}
              />
            </Route>
          </Routes>
        </Paper>
      </BrowserRouter>
    </UserContext.Provider>
  </ThemeProvider>,
  document.getElementById("root"),
);
window.__moderationTabsReady = true;
