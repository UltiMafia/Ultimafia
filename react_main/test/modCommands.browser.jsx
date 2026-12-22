// Test page for test/run-mod-commands.cjs: builds the real mod command
// definitions and exposes the Ban and Unban forms and the appeal tally text.
import React from "react";
import ReactDOM from "react-dom";
import { BrowserRouter } from "react-router-dom";
import { Box, CssBaseline, ThemeProvider } from "@mui/material";
import { SiteInfoContext, UserContext } from "../src/Contexts";
import ModerationSideDrawer from "../src/components/ModerationSideDrawer";
import ModerationSideDrawerTrigger from "../src/components/ModerationSideDrawerTrigger";
import ViewOverlayBoundary from "../src/components/ViewOverlayBoundary";
import { AppShell, Header } from "../src/Main";
import { useIsPhoneDevice } from "../src/hooks/useIsPhoneDevice";
import { getSiteTheme } from "../src/constants/themes";
import CreateSetup from "../src/pages/Play/CreateSetup/CreateSetup";
import {
  formatAppealTally,
  useModCommands,
} from "../src/pages/Policy/Moderation/commands";

function describeArgs(command) {
  return command.args.map((arg) => ({
    label: arg.label,
    name: arg.name,
    type: arg.type,
    default: arg.default ?? null,
    options: (arg.options || []).map((option) => option.value ?? null),
    optionLabels: (arg.options || []).map((option) => option.label ?? null),
  }));
}

function Probe() {
  const commands = useModCommands({}, () => {}, () => {});
  window.__modCommands = {
    Ban: describeArgs(commands.Ban),
    Unban: describeArgs(commands.Unban),
  };
  window.__tally = [
    formatAppealTally({ admins: 2, accept: 1, acceptAt: 2, deny: 0, denyAt: 1 }),
    formatAppealTally({ admins: 1, accept: 0, acceptAt: 1, deny: 1, denyAt: 1 }),
    formatAppealTally({ admins: 0, accept: 0, acceptAt: 0, deny: 0, denyAt: 0 }),
  ];
  return <div>ready</div>;
}

// Profile mounts the drawer on demand, unlike forums where it is already mounted.
function ProfileDrawer() {
  const [open, setOpen] = React.useState(false);
  return (
    <>
      <ModerationSideDrawerTrigger open={open} onOpen={() => setOpen(true)} />
      {open && (
        <ModerationSideDrawer open setOpen={setOpen} showTrigger={false}
          prefilledArgs={{ userId: "fixture" }} />
      )}
    </>
  );
}

function FixturePage() {
  const isPhoneDevice = useIsPhoneDevice();
  const isSetup = location.pathname === "/play/create";
  return (
    <ViewOverlayBoundary active>
      <AppShell isPhoneDevice={isPhoneDevice}>
        <Header />
        <Box sx={{ width: "1080px", maxWidth: "100%", mx: "auto", px: { xs: 1, md: 3 }, py: 1 }}>
          {isSetup ? <CreateSetup /> : <ProfileDrawer />}
        </Box>
      </AppShell>
    </ViewOverlayBoundary>
  );
}

const palette = new URLSearchParams(location.search).get("palette") === "light" ? "light" : "dark";
document.documentElement.classList.add(`${palette}-mode`);
const siteInfo = {
  showAlert() {},
  gamesettings: { Chess: [], Battleship: [] },
  rolesRaw: { Chess: {}, Battleship: {} },
  modifiers: { Chess: [], Battleship: [] },
};

ReactDOM.render(
  <BrowserRouter>
    <ThemeProvider theme={getSiteTheme(null, palette)} noSsr defaultMode={palette}>
      <CssBaseline />
      <SiteInfoContext.Provider value={siteInfo}>
        <UserContext.Provider value={{ perms: { ban: true }, settings: {} }}>
          <Probe />
          <FixturePage />
        </UserContext.Provider>
      </SiteInfoContext.Provider>
    </ThemeProvider>
  </BrowserRouter>,
  document.getElementById("root"),
);
window.__modCommandsReady = true;
