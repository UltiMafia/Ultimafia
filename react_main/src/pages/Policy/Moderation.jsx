import React, { useState, useEffect, useContext } from "react";
import {
  Link,
  Outlet,
  useLocation,
  useOutletContext,
} from "react-router-dom";
import { useViewNavigate as useNavigate } from "hooks/useViewActivity";
import { Box, Button, Grid, Stack, Tab, Tabs, Typography } from "@mui/material";

import axios from "axios";

import { UserContext } from "Contexts";
import { PageSkeleton } from "components/Skeletons";
import SignInRequired from "components/SignInRequired";
import StatusPage from "components/StatusPage";

import { ModCommands } from "./Moderation/ModCommands";
import { ModActions } from "./Moderation/ModActions";
import { GroupPanels } from "./Moderation/GroupPanels";
import { moderationSections } from "./Moderation/moderationSections";

import "css/main.css";
import "css/moderation.css";

export { ModCommands, COMMAND_COLOR } from "./Moderation/ModCommands";

export function ModerationLog() {
  const { results = "", setResults = () => {}, user } =
    useOutletContext() || {};

  return (
    <>
      <Grid container rowSpacing={1} columnSpacing={1} className="moderation">
        <Grid item xs={12} key={"mission-statement"}></Grid>
        <Grid item xs={12} md={8} key={"execute-action"}>
          <Stack direction="column" spacing={1}>
            <Stack direction="column" spacing={1}>
              {user?.perms?.viewModActions && (
                <div className="box-panel">
                  <Typography variant="h3">Execute Action</Typography>
                  <Stack direction="column" spacing={1}>
                    <ModCommands
                      results={results}
                      setResults={setResults}
                      fixedHeight
                    />
                    {results && <Box>{results}</Box>}
                  </Stack>
                </div>
              )}
              <GroupPanels user={user} />
            </Stack>
          </Stack>
        </Grid>
        <Grid item xs={12} md={4} key={"mod-actions"}>
          <Stack direction="column" spacing={1}>
            <ModActions setResults={setResults} />
          </Stack>
        </Grid>
      </Grid>
    </>
  );
}

const RESTRICTED_PAGES = [
  {
    match: "/reports",
    permission: "viewModActions",
    guestTitle: "Log in to view reports",
    guestMessage:
      "The moderation reports queue is only available to signed-in moderators.",
    deniedTitle: "Moderator access required",
    deniedMessage: "You don't have permission to view the reports queue.",
  },
  {
    match: "/competitive",
    permission: "manageCompetitive",
    guestTitle: "Log in to manage competitive play",
    guestMessage:
      "Competitive management is only available to signed-in staff.",
    deniedTitle: "Competitive management access required",
    deniedMessage:
      "You don't have permission to manage competitive seasons and rounds.",
  },
  {
    match: "/flagged-intake",
    permission: "whitelist",
    guestTitle: "Log in to review flagged accounts",
    guestMessage:
      "Flagged account review is only available to signed-in staff.",
    deniedTitle: "Flagged intake access required",
    deniedMessage:
      "You don't have permission to review flagged accounts.",
  },
  {
    match: "/github-links",
    permission: "approveGithubLinks",
    guestTitle: "Log in to review GitHub links",
    guestMessage:
      "GitHub link review is only available to signed-in staff.",
    deniedTitle: "GitHub links access required",
    deniedMessage:
      "You don't have permission to review GitHub links.",
  },
  {
    match: "/guest-play",
    permission: "manageGuestSignups",
    guestTitle: "Log in to manage guest play",
    guestMessage: "Guest play settings are only available to signed-in staff.",
    deniedTitle: "Guest play access required",
    deniedMessage: "You don't have permission to manage guest play.",
  },
  {
    match: "/ban-appeals",
    permission: "unban",
    guestTitle: "Log in to view ban appeals",
    guestMessage: "Ban appeals are only available to signed-in appeal admins.",
    deniedTitle: "Ban appeals access required",
    deniedMessage: "You don't have permission to view ban appeals.",
  },
];

function ModerationAccessDenied({ page, user }) {
  if (!user.loggedIn) {
    return (
      <SignInRequired title={page.guestTitle} message={page.guestMessage} />
    );
  }

  return (
    <StatusPage
      icon="lock"
      title={page.deniedTitle}
      message={page.deniedMessage}
      actions={
        <Button component={Link} to="/policy/moderation" variant="outlined">
          Open moderation log
        </Button>
      }
    />
  );
}

function getTabValue(pathname) {
  if (pathname.includes("/reports")) return "reports";
  if (pathname.includes("/competitive")) return "competitive";
  if (pathname.includes("/handbook")) return "handbook";
  if (pathname.includes("/flagged-intake")) return "flagged-intake";
  if (pathname.includes("/github-links")) return "github-links";
  if (pathname.includes("/volunteer")) return "volunteer";
  if (pathname.includes("/guest-play")) return "guest-play";
  if (pathname.includes("/ban-appeals")) return "ban-appeals";
  return "log";
}

export default function Moderation() {
  const [results, setResults] = useState("");
  const user = useContext(UserContext);
  const location = useLocation();
  const navigate = useNavigate();

  const tabValue = getTabValue(location.pathname);

  // The Ban Appeals tab is for the admins who get appeals; the server
  // decides (it also guards every Ban Appeals endpoint).
  const [banAppealsAccess, setBanAppealsAccess] = useState(null);
  useEffect(() => {
    if (!user.loaded) return;
    if (!user?.perms?.unban) {
      setBanAppealsAccess(false);
      return;
    }
    let cancelled = false;
    axios
      .get("/api/mod/banAppeals/access")
      .then((res) => !cancelled && setBanAppealsAccess(!!res.data.allowed))
      .catch(() => !cancelled && setBanAppealsAccess(false));
    return () => {
      cancelled = true;
    };
  }, [user.loaded, user?.perms?.unban]);

  useEffect(() => {
    document.title = "Moderation | UltiMafia";
  }, []);

  const restrictedPage = RESTRICTED_PAGES.find((page) =>
    location.pathname.includes(page.match)
  );

  if (restrictedPage && !user.loaded) return <PageSkeleton />;
  if (restrictedPage && !user.loggedIn) {
    return <ModerationAccessDenied page={restrictedPage} user={user} />;
  }
  if (
    restrictedPage &&
    (!restrictedPage.permission || !user?.perms?.[restrictedPage.permission])
  ) {
    return <ModerationAccessDenied page={restrictedPage} user={user} />;
  }
  if (restrictedPage?.match === "/ban-appeals") {
    if (!user?.perms?.unban) {
      return <ModerationAccessDenied page={restrictedPage} user={user} />;
    }
    if (banAppealsAccess === null) return <PageSkeleton />;
    if (!banAppealsAccess) {
      return <ModerationAccessDenied page={restrictedPage} user={user} />;
    }
  }

  const sections = moderationSections(user?.perms, banAppealsAccess);

  const handleTabChange = (_, newValue) => {
    const destination = sections.find((section) => section.value === newValue);
    if (destination) navigate(destination.to);
  };

  return (
    <Box>
      <Tabs
        value={sections.some((section) => section.value === tabValue) ? tabValue : false}
        onChange={handleTabChange}
        variant="scrollable"
        scrollButtons="auto"
        allowScrollButtonsMobile
        sx={{
          borderBottom: 1,
          borderColor: "divider",
          mb: 2,
        }}
      >
        {sections.map(({ label, value }) => (
          <Tab key={value} label={label} value={value} />
        ))}
      </Tabs>

      <Outlet
        context={{
          results,
          setResults,
          user,
        }}
      />
    </Box>
  );
}
