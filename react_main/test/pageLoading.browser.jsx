// Test page for test/run-page-loading.cjs: loading and skeleton surfaces.
import React from "react";
import ReactDOM from "react-dom";
import { createTheme, CssBaseline, ThemeProvider } from "@mui/material";
import { BrowserRouter } from "react-router-dom";
import { RouteSkeleton } from "../src/components/RouteSkeleton";
import {
  FamilySkeleton,
  PageSkeleton,
  ProfileSkeleton,
} from "../src/components/Skeletons";
import { RecentForumReplies } from "../src/components/RecentForumReplies";
import Metrics from "../src/pages/Activity/Metrics";
import { SiteInfoContext, UserContext } from "../src/Contexts";

const view = new URLSearchParams(window.location.search).get("view") || "loading";
const theme = createTheme({ palette: { mode: "dark" } });
const user = {
  loggedIn: view === "metrics",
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
    case "metrics":
      return <Metrics />;
    case "page":
      return <PageSkeleton />;
    case "profile":
      return <ProfileSkeleton />;
    case "family":
      return <FamilySkeleton />;
    case "forums":
      return <RecentForumReplies />;
    default:
      return <RouteSkeleton />;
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
            style={{ maxWidth: view === "forums" ? 343 : 1080, padding: 8 }}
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
