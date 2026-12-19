// Test page for test/run-fame-layout.cjs: the real Fame route wrapper and Hall
// of Fame page inside the site content column, with /api/hall-of-fame answered
// by the runner.
import React from "react";
import ReactDOM from "react-dom";
import { BrowserRouter, Route, Routes } from "react-router-dom";
import { CssBaseline, ThemeProvider } from "@mui/material";
import Fame from "../src/pages/Fame/Fame";
import { getSiteTheme } from "../src/constants/themes";
import { SiteInfoContext, UserContext } from "../src/Contexts";
import "../src/css/main.css";

const params = new URLSearchParams(window.location.search);
const requestedSidebar = params.get("sidebar");
const sidebarWidth =
  requestedSidebar === "expanded"
    ? "240px"
    : requestedSidebar === "collapsed"
      ? "64px"
      : window.innerWidth < 900
        ? "0px"
        : "240px";
document.documentElement.style.setProperty("--sidebar-width", sidebarWidth);

const theme = getSiteTheme();
const user = {
  loaded: true,
  loggedIn: false,
  id: null,
  name: "",
  groups: [],
  settings: {},
  permissions: {},
  autoContrastColor: (color) => color,
  clear() {},
  setInGame() {},
};
const siteInfo = { cacheVal: 1, showAlert() {}, hideAlert() {} };
const isPhone = window.innerWidth < 900;

function App() {
  return (
    <ThemeProvider theme={theme} noSsr defaultMode="dark">
      <CssBaseline />
      <UserContext.Provider value={user}>
        <SiteInfoContext.Provider value={siteInfo}>
          <BrowserRouter>
            <div
              data-testid="app-shell"
              style={{ minHeight: "100dvh", paddingLeft: "var(--sidebar-width)" }}
            >
              <div
                className="inner-container"
                style={{
                  margin: "0 auto",
                  padding: `${isPhone ? 8 : 8}px ${isPhone ? 8 : 24}px`,
                  width: "1080px",
                  maxWidth: "100%",
                  boxSizing: "border-box",
                }}
              >
                <Routes>
                  <Route path="/fame/*" element={<Fame />} />
                </Routes>
              </div>
            </div>
          </BrowserRouter>
        </SiteInfoContext.Provider>
      </UserContext.Provider>
    </ThemeProvider>
  );
}

ReactDOM.render(<App />, document.getElementById("root"), () => {
  window.__fameLayoutReady = true;
});
