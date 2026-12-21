// Browser fixture for test/run-profile-own-route.cjs: the real User route tree
// mounted at /user with a signed-in account. Visiting /user without a profile
// id must redirect to the account's own profile instead of throwing while
// computing the profile status state.
import React from "react";
import ReactDOM from "react-dom";
import { BrowserRouter, Route, Routes } from "react-router-dom";
import { CssBaseline, ThemeProvider } from "@mui/material";
import User from "../src/pages/User/User";
import { SiteInfoContext, UserContext } from "../src/Contexts";
import { getSiteTheme } from "../src/constants/themes";
import "../src/css/main.css";

const user = {
  id: "fake-me",
  name: "Fake Me",
  loggedIn: true,
  loaded: true,
  avatar: false,
  vanityUrl: "fake-me",
  goldHearts: 0,
  groups: [],
  perms: {},
  settings: {},
  blockedUsers: [],
  itemsOwned: {},
  autoContrastColor: (color) => color,
  clear() {},
  setInGame() {},
  refreshUser() {},
};
const siteInfo = {
  cacheVal: 1,
  rolesRaw: {},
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
              <Route path="/user/*" element={<User />} />
              <Route path="*" element={<div>Outside user routes</div>} />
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
