import React from "react";
import { NavLink } from "react-router-dom";
import { Box, IconButton, Stack, Tooltip, Typography } from "@mui/material";
import SiteLogo from "./SiteLogo";
import UiIcon from "./ui/UiIcon";

const sections = [
  ["Main", [
    ["Games", "/play", "shapes"],
    ["Forums", "/community/forums", "comments"],
    ["Players", "/community/users", "users"],
    ["Learn", "/learn/games", "book"],
    ["Hall of Fame", "/fame/hall-of-fame", "crown"],
  ]],
  ["Play", [
    ["Host a game", "/play/host", "plus", "member"],
    ["Create setup", "/play/create", "pencil", "member"],
    ["Competitive", "/fame/competitive", "trophy"],
    ["Stock Market", "/fame/stocks", "chart-line"],
    ["Character decks", "/play/decks", "briefcase", "member"],
    ["Word decks", "/play/wordDecks", "notebook", "member"],
  ]],
  ["Community", [
    ["Families", "/community/families", "users-crown"],
    ["Live feed", "/activity/livefeed", "clock"],
    ["Metrics", "/activity/metrics", "analytics"],
    ["Feedback", "/community/feedback", "lightbulb"],
    ["Contributors", "/fame/contributors", "code"],
    ["Donors", "/fame/donors", "box-heart"],
  ]],
  ["Help", [
    ["Tutorial", "/play/tutorial", "graduation-cap"],
    ["Glossary", "/learn/glossary", "search"],
    ["Rules", "/policy/rules", "flag"],
    ["Moderation", "/policy/moderation", "badge-check"],
    ["Invoices", "/policy/invoices", "receipt", "owner"],
  ]],
];

export default function SiteNavigation({ user, collapsed, onToggle, children }) {
  const isOwner = user.groups?.some(group => group?.name === "Owner");
  const toggleLabel = collapsed ? "Expand sidebar" : "Collapse sidebar";
  return (
    <Stack component="aside" sx={{
      position: "fixed", inset: "0 auto 0 0", width: "var(--sidebar-width, 240px)",
      bgcolor: "background.paper", color: "text.primary", zIndex: "appBar",
      borderRight: 1, borderColor: "divider",
    }}>
      <Stack direction="row" alignItems="center" justifyContent={collapsed ? "center" : "space-between"}
        sx={{ px: 1.5, height: 64, flexShrink: 0 }}>
        {!collapsed && <SiteLogo small flexible />}
        <Tooltip title={toggleLabel} placement="right">
          <IconButton onClick={onToggle} aria-label={toggleLabel}>
            <UiIcon name={collapsed ? "side-nav-expand" : "side-nav-collapse"} />
          </IconButton>
        </Tooltip>
      </Stack>
      <Box component="nav" aria-label="Site navigation" sx={{
        flex: 1, minHeight: 0, overflowY: "auto", overscrollBehavior: "contain",
        scrollbarWidth: "thin", px: 1, pb: 1,
      }}>
        {sections.map(([heading, links], index) => (
          <Box key={heading} sx={index ? { mt: 1, pt: 1, borderTop: 1, borderColor: "divider" } : {}}>
            {!collapsed && index > 0 && (
              <Typography component="div" variant="caption" sx={{
                px: 1.5, pb: 0.5, fontWeight: 700, color: "text.secondary", textTransform: "uppercase",
              }}>{heading}</Typography>
            )}
            {links.map(([label, path, icon, access]) => {
              if (access === "member" && !user.loggedIn) return null;
              if (access === "owner" && !isOwner) return null;
              return (
                <Tooltip key={path} title={collapsed ? label : ""} placement="right">
                  <Box component={NavLink} to={path} end={path === "/play"} aria-label={label} sx={{
                    display: "flex", alignItems: "center", gap: 1.5, height: 38,
                    justifyContent: collapsed ? "center" : "flex-start",
                    px: collapsed ? 0 : 1.5, borderRadius: 1, color: "text.primary",
                    typography: "body2", fontWeight: 500,
                    "&:hover": { bgcolor: "action.hover", textDecoration: "none" },
                    '&[aria-current="page"]': { bgcolor: "action.selected", color: "primary.main" },
                  }}>
                    <UiIcon name={icon} />
                    {!collapsed && label}
                  </Box>
                </Tooltip>
              );
            })}
          </Box>
        ))}
      </Box>
      {children && (
        <Stack alignItems="center" sx={{ borderTop: 1, borderColor: "divider", p: 1, flexShrink: 0 }}>
          {children}
        </Stack>
      )}
    </Stack>
  );
}
