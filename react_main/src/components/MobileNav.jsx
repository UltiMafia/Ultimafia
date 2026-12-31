import UiIcon from "components/ui/UiIcon";
import React, { useContext, useRef } from "react";
import { Link, useLocation } from "react-router-dom";
import {
  BottomNavigation,
  BottomNavigationAction,
  Paper,
} from "@mui/material";

import { UserContext } from "../Contexts";
import { canSeeSiteLink, siteLink } from "../lib/siteNavigation";
import { usePublishedHeight } from "../hooks/usePublishedHeight";

// Primary sections for the phone bottom bar. Play and Host are the everyday
// actions; Forums and Profile round it out. Fame and Learn are occasional
// and stay in the header menu, so they are not worth a permanent tab.
function buildTabs(user) {
  const games = siteLink("games");
  const forums = siteLink("forums");
  const tabs = [
    { label: games.label, path: games.path, match: "/play", icon: games.icon },
    { label: forums.label, path: forums.path, match: "/community", icon: forums.icon },
  ];

  const host = siteLink("host");
  if (canSeeSiteLink(host, user)) {
    tabs.splice(1, 0, {
      label: host.shortLabel || host.label,
      path: host.path,
      match: "/play/host",
      icon: host.icon,
    });
  }

  tabs.push(
    user.loggedIn
      ? { label: "Profile", path: "/user", match: "/user", icon: "user" }
      : { label: "Login", path: "/welcome", match: "/welcome", icon: "login" }
  );

  return tabs;
}

export function MobileNav() {
  const user = useContext(UserContext);
  const location = useLocation();
  const paperRef = useRef(null);
  usePublishedHeight(paperRef, "--mobile-nav-height");

  const tabs = buildTabs(user);

  // Prefer the most specific match, so /play/host highlights Host, not Play.
  let activeIndex = 0;
  let bestMatchLength = -1;
  tabs.forEach((tab, index) => {
    const path = location.pathname;
    const matches = path === tab.match || path.startsWith(tab.match + "/");
    if (matches && tab.match.length > bestMatchLength) {
      bestMatchLength = tab.match.length;
      activeIndex = index;
    }
  });

  return (
    <Paper
      ref={paperRef}
      className="mobile-nav"
      elevation={8}
      square
      sx={{
        flexShrink: 0,
        backgroundColor: "background.paper",
        // MUI's dark-mode elevation overlay is a white gradient on the Paper.
        // The BottomNavigation paints its own flat `background.paper` on top of
        // it, so the bar looked black while the safe-area padding beneath it
        // took the overlay and read as a grey strip. Keep the shadow, drop the
        // overlay: the strip is part of the bar and must be the same colour.
        backgroundImage: "none",
      }}
    >
      {/* Anchors, not buttons with an onClick: this bar is the only navigation
          on a phone, and Google crawls the phone layout. As buttons it left the
          rendered page with no links at all to /play or /community/forums. */}
      <BottomNavigation
        showLabels
        value={activeIndex}
        sx={{
          height: 56,
          "& .MuiBottomNavigationAction-label": { fontSize: "0.7rem" },
        }}
      >
        {tabs.map((tab) => (
          <BottomNavigationAction
            key={tab.path}
            component={Link}
            to={tab.path}
            label={tab.label}
            icon={<UiIcon name={tab.icon} />}
          />
        ))}
      </BottomNavigation>
    </Paper>
  );
}
