import React from "react";
import { Link } from "react-router-dom";
import { Box } from "@mui/material";

// Secondary page navigation that sits inside the main content area.
export default function SectionSidebar({ label, items }) {
  return (
    <Box
      component="nav"
      aria-label={label}
      sx={{
        display: "flex",
        flexDirection: { xs: "row", md: "column" },
        flexWrap: { xs: "wrap", md: "nowrap" },
        gap: 0.5,
        alignSelf: { md: "start" },
        position: { md: "sticky" },
        mt: { md: 2 },
        top: { md: 0 },
        pb: { xs: 1.5, md: 0 },
        borderBottom: { xs: 1, md: 0 },
        borderColor: "divider",
        textAlign: "left",
        "& a": {
          display: "flex",
          alignItems: "center",
          minHeight: 36,
          px: 1.5,
          py: 0.75,
          borderRadius: 1,
          color: "text.primary",
          typography: "body2",
          fontWeight: 500,
          lineHeight: 1.35,
          textDecoration: "none",
          "&:hover": {
            bgcolor: "action.hover",
            textDecoration: "none",
          },
          '&[aria-current="page"]': {
            bgcolor: "action.selected",
            color: "primary.main",
          },
          "&:focus-visible": {
            outline: "2px solid",
            outlineColor: "primary.main",
            outlineOffset: 1,
          },
        },
      }}
    >
      {items.map((item) => (
        <Box
          component={Link}
          key={item.to}
          to={item.to}
          aria-current={item.active ? "page" : undefined}
        >
          {item.label}
        </Box>
      ))}
    </Box>
  );
}
