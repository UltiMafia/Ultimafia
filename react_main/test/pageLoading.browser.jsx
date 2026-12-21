// Test page for test/run-page-loading.cjs: loading and skeleton surfaces.
import React from "react";
import ReactDOM from "react-dom";
import { createTheme, CssBaseline, ThemeProvider } from "@mui/material";
import { BrowserRouter } from "react-router-dom";
import { Loading } from "../src/components/Loading";
import {
  FamilySkeleton,
  PageSkeleton,
  ProfileSkeleton,
} from "../src/components/Skeletons";
import { RecentForumReplies } from "../src/components/RecentForumReplies";
import { SiteInfoContext, UserContext } from "../src/Contexts";

const view = new URLSearchParams(window.location.search).get("view") || "loading";
const theme = createTheme({ palette: { mode: "dark" } });
const user = {
  loggedIn: false,
  loaded: true,
  settings: {},
  perms: {},
  itemsOwned: {},
  blockedUsers: [],
  autoContrastColor: (color) => color,
};
const siteInfo = { cacheVal: "fixture" };

function content() {
  switch (view) {
    case "page":
      return <PageSkeleton />;
    case "profile":
      return <ProfileSkeleton />;
    case "family":
      return <FamilySkeleton />;
    case "forums":
      return <RecentForumReplies />;
    default:
      return <Loading page />;
  }
}

ReactDOM.render(
  <BrowserRouter>
    <ThemeProvider theme={theme}>
      <CssBaseline />
      <UserContext.Provider value={user}>
        <SiteInfoContext.Provider value={siteInfo}>
          <div
            data-testid="slot"
            style={{ width: view === "forums" ? 343 : 1080, padding: 8 }}
          >
            {content()}
          </div>
        </SiteInfoContext.Provider>
      </UserContext.Provider>
    </ThemeProvider>
  </BrowserRouter>,
  document.getElementById("root"),
);
window.__pageLoadingReady = true;
