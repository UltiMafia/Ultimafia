import React from "react";
import { NavLink } from "react-router-dom";
import { Box, IconButton, Stack, Tooltip, Typography } from "@mui/material";
import SiteLogo from "./SiteLogo";
import UiIcon from "./ui/UiIcon";
import { visibleSiteNavigation } from "../lib/siteNavigation";

export default function SiteNavigation({ user, collapsed, onToggle, children }) {
  const sections = visibleSiteNavigation(user);
  const toggleLabel = collapsed ? "Expand sidebar" : "Collapse sidebar";
  return (
    <Stack component="aside" sx={{
      position: "fixed", inset: "0 auto 0 0", width: "var(--sidebar-width, 240px)",
      bgcolor: "background.paper", color: "text.primary",
      borderRight: 1, borderColor: "divider",
    }}>
      <Stack direction="row" alignItems="center" justifyContent={collapsed ? "center" : "space-between"}
        sx={{ px: 1, height: 64, flexShrink: 0 }}>
        {!collapsed && <SiteLogo width={188} flexible />}
        <Tooltip title={toggleLabel} placement="right">
          <IconButton size="small" onClick={onToggle} aria-label={toggleLabel}>
            <UiIcon name={collapsed ? "side-nav-expand" : "side-nav-collapse"} />
          </IconButton>
        </Tooltip>
      </Stack>
      <Box component="nav" aria-label="Site navigation" sx={{
        flex: 1, minHeight: 0, overflowY: "auto", overscrollBehavior: "contain",
        px: 1, pb: 1,
      }}>
        {sections.map(({ heading, links }, index) => (
          <Box key={heading} sx={index ? { mt: 1, pt: 1, borderTop: 1, borderColor: "divider" } : {}}>
            {!collapsed && index > 0 && (
              <Typography component="div" variant="caption" sx={{
                px: 1.5, pb: 0.5, fontWeight: 700, color: "text.secondary", textTransform: "uppercase",
              }}>{heading}</Typography>
            )}
            {links.map(({ label, path, icon }) => (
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
            ))}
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
