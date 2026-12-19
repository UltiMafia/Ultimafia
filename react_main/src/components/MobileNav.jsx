import UiIcon from "components/ui/UiIcon";
import React, { useContext } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import {
  BottomNavigation,
  BottomNavigationAction,
  Paper,
} from "@mui/material";

import { UserContext } from "../Contexts";

// Primary sections for the phone bottom bar. Play and Host are the everyday
// actions; Community and Profile round it out. Fame and Learn are occasional
// and stay in the header menu, so they are not worth a permanent tab.
function buildTabs(user) {
  const tabs = [
    { label: "Play", path: "/play", match: "/play", icon: "shapes" },
    { label: "Community", path: "/community/forums", match: "/community", icon: "comments" },
  ];

  if (user.loggedIn) {
    tabs.splice(1, 0, {
      label: "Host",
      path: "/play/host",
      match: "/play/host",
      icon: "plus",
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
  const navigate = useNavigate();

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
      <BottomNavigation
        showLabels
        value={activeIndex}
        onChange={(event, value) => navigate(tabs[value].path)}
        sx={{
          height: 56,
          "& .MuiBottomNavigationAction-label": { fontSize: "0.7rem" },
        }}
      >
        {tabs.map((tab) => (
          <BottomNavigationAction
            key={tab.path}
            label={tab.label}
            icon={<UiIcon name={tab.icon} />}
          />
        ))}
      </BottomNavigation>
    </Paper>
  );
}
