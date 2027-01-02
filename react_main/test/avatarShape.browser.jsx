// Browser fixture for test/run-avatar-shape.cjs: profile avatar shape lookup
// from the shared Avatar/NameWithAvatar components.
import React from "react";
import ReactDOM from "react-dom";
import { MemoryRouter } from "react-router-dom";
import { CssBaseline, ThemeProvider } from "@mui/material";
import { Avatar, NameWithAvatar } from "../src/pages/User/UserWidgets";
import { SiteInfoContext, UserContext } from "../src/Contexts";
import { getSiteTheme } from "../src/constants/themes";
import "../src/css/main.css";

const user = {
  id: "viewer",
  name: "Viewer",
  loggedIn: true,
  loaded: true,
  settings: {},
  autoContrastColor: () => null,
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
          <MemoryRouter>
            <div style={{ display: "flex", gap: 24, padding: 24 }}>
              <div data-testid="lookup-square">
                <Avatar id="square-user" name="Square" hasImage={false} />
              </div>
              <div data-testid="lookup-circle">
                <Avatar id="circle-user" name="Circle" hasImage={false} />
              </div>
              <div data-testid="lookup-name">
                <NameWithAvatar
                  id="square-commenter"
                  name="Commenter"
                  avatar={false}
                />
              </div>
              <div data-testid="explicit-circle">
                <Avatar
                  id="square-user"
                  name="Game Circle"
                  hasImage={false}
                  isSquare={false}
                />
              </div>
              <div data-testid="explicit-square">
                <Avatar
                  id="circle-user"
                  name="Game Square"
                  hasImage={false}
                  isSquare={true}
                />
              </div>
            </div>
          </MemoryRouter>
        </SiteInfoContext.Provider>
      </UserContext.Provider>
    </ThemeProvider>
  );
}

ReactDOM.render(<Fixture />, document.getElementById("root"), () => {
  window.__avatarShapeReady = true;
});
