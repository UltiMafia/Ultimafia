// Browser fixture for test/run-online-status.cjs: the Profile avatar's online
// indicator. The runner injects src/css/user.css after mount, the way the
// lazily loaded Profile route brings its stylesheet in after MUI's emotion
// styles, so the .status-icon rules that also match this element are in play.
import React from "react";
import ReactDOM from "react-dom";
import { CssBaseline, ThemeProvider } from "@mui/material";
import { Avatar } from "../src/pages/User/UserWidgets";
import { SiteInfoContext, UserContext } from "../src/Contexts";
import { getSiteTheme } from "../src/constants/themes";
import "../src/css/main.css";

document.documentElement.classList.add("dark-mode");

const user = {
  id: "viewer",
  name: "Viewer",
  loggedIn: true,
  loaded: true,
  settings: {},
};
const siteInfo = {
  cacheVal: 1,
  rolesRaw: {},
  showAlert() {},
  clearCache() {},
};

const cases = [
  { key: "online", status: "online", inGame: false, lastActive: Date.now() },
  { key: "offline", status: "offline", inGame: false, lastActive: Date.now() - 3600000 },
  { key: "ingame", status: "online", inGame: true, lastActive: Date.now() },
];

function Fixture() {
  return (
    <ThemeProvider theme={getSiteTheme()} noSsr defaultMode="dark">
      <CssBaseline />
      <UserContext.Provider value={user}>
        <SiteInfoContext.Provider value={siteInfo}>
          <div style={{ display: "flex", gap: 48, padding: 48 }}>
            {cases.map((c) => (
              <div key={c.key} data-testid={`avatar-${c.key}`}>
                <Avatar
                  name={`${c.key} user`}
                  onlineStatus={c.status}
                  inGame={c.inGame}
                  lastActive={c.lastActive}
                />
              </div>
            ))}
          </div>
        </SiteInfoContext.Provider>
      </UserContext.Provider>
    </ThemeProvider>
  );
}

ReactDOM.render(<Fixture />, document.getElementById("root"), () => {
  window.__onlineStatusReady = true;
});
