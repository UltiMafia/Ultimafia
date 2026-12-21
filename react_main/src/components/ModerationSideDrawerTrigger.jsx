import React from "react";
import { IconButton, Paper } from "@mui/material";

import hammer from "images/emotes/hammer.webp";

// Matches COMMAND_COLOR in pages/Policy/Moderation/commands.js. Kept here so
// the trigger does not import the full moderation command chunk.
const COMMAND_COLOR = "#8A2BE2";

export default function ModerationSideDrawerTrigger({
  open,
  onOpen,
  visible = true,
}) {
  return (
    <>
      <IconButton
        edge="start"
        color={COMMAND_COLOR}
        aria-label="menu"
        onClick={onOpen}
        sx={{
          display: visible ? undefined : "none",
          position: "fixed",
          top: "50%",
          left: 0,
          zIndex: 1201,
          visibility: open ? "hidden" : "visible",
          backgroundColor: COMMAND_COLOR,
          padding: "8px",
          borderRadius: "50%",
          boxShadow: "0px 2px 4px rgba(0, 0, 0, 0.2)",
        }}
      >
        <img src={hammer} alt="" />
      </IconButton>
      <Paper
        onClick={onOpen}
        sx={{
          display: visible ? undefined : "none",
          position: "fixed",
          top: 0,
          left: 0,
          height: "100%",
          width: "10px",
          backgroundColor: "transparent",
          zIndex: 1200,
          cursor: "pointer",
        }}
      />
    </>
  );
}
