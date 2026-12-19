import React, { useState, useEffect, useContext } from "react";
import {
  Outlet,
  useLocation,
  useOutletContext,
} from "react-router-dom";
import { useViewNavigate as useNavigate } from "hooks/useViewActivity";
import { Box, Grid, Stack, Typography } from "@mui/material";

import axios from "axios";

import { UserContext } from "Contexts";

import { ModCommands } from "./Moderation/ModCommands";
import { ModActions } from "./Moderation/ModActions";
import { GroupPanels } from "./Moderation/GroupPanels";
import SectionSidebar from "components/SectionSidebar";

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

function getTabValue(pathname) {
  if (pathname.includes("/reports")) return "reports";
  if (pathname.includes("/competitive")) return "competitive";
  if (pathname.includes("/handbook")) return "handbook";
  if (pathname.includes("/flagged-intake")) return "flagged-intake";
  if (pathname.includes("/github-links")) return "github-links";
  if (pathname.includes("/volunteer")) return "volunteer";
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
    if (banAppealsAccess === false && location.pathname.includes("/ban-appeals"))
      navigate("/policy/moderation", { replace: true });
  }, [banAppealsAccess, location.pathname, navigate]);

  useEffect(() => {
    document.title = "Moderation | UltiMafia";
  }, []);

  useEffect(() => {
    if (!user.loaded) return;

    if (
      location.pathname.includes("/reports") &&
      !user?.perms?.viewModActions
    ) {
      navigate("/policy/moderation", { replace: true });
    } else if (
      location.pathname.includes("/competitive") &&
      !user?.perms?.manageCompetitive
    ) {
      navigate("/policy/moderation", { replace: true });
    } else if (
      location.pathname.includes("/flagged-intake") &&
      !user?.perms?.whitelist
    ) {
      navigate("/policy/moderation", { replace: true });
    } else if (
      location.pathname.includes("/github-links") &&
      !user?.perms?.approveGithubLinks
    ) {
      navigate("/policy/moderation", { replace: true });
    }
  }, [
    location.pathname,
    user.loaded,
    user?.perms?.viewModActions,
    user?.perms?.manageCompetitive,
    user?.perms?.whitelist,
    user?.perms?.approveGithubLinks,
    navigate,
  ]);

  const destinations = [
    { to: "/policy/moderation", label: "Moderation Log", value: "log" },
    { to: "/policy/moderation/handbook", label: "Staff Handbook", value: "handbook" },
    { to: "/policy/moderation/volunteer", label: "Volunteer", value: "volunteer" },
    { to: "/policy/moderation/reports", label: "Reports", value: "reports", visible: user?.perms?.viewModActions },
    { to: "/policy/moderation/competitive", label: "Competitive Management", value: "competitive", visible: user?.perms?.manageCompetitive },
    { to: "/policy/moderation/flagged-intake", label: "Flagged Intake", value: "flagged-intake", visible: user?.perms?.whitelist },
    { to: "/policy/moderation/github-links", label: "GitHub Links", value: "github-links", visible: user?.perms?.approveGithubLinks },
    { to: "/policy/moderation/ban-appeals", label: "Ban Appeals", value: "ban-appeals", visible: banAppealsAccess },
  ];

  const navItems = destinations
    .filter((destination) => destination.visible === undefined || destination.visible)
    .map((destination) => ({
      to: destination.to,
      label: destination.label,
      active: tabValue === destination.value,
    }));

  return (
    <Box
      sx={{
        display: "grid",
        gridTemplateColumns: { xs: "minmax(0, 1fr)", md: "220px minmax(0, 1fr)" },
        gap: { xs: 2, md: 4 },
        alignItems: "start",
      }}
    >
      <SectionSidebar label="Moderation sections" items={navItems} />
      <Box sx={{ minWidth: 0 }}>
        <Outlet
          context={{
            results,
            setResults,
            user,
          }}
        />
      </Box>
    </Box>
  );
}
