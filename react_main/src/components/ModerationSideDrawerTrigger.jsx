import React from "react";
import { ContextualDrawerTrigger } from "components/ui/ContextualDrawer";

import hammer from "images/emotes/hammer.webp";

// Matches COMMAND_COLOR in pages/Policy/Moderation/commands.js. Kept here so
// the trigger does not import the full moderation command chunk.
const COMMAND_COLOR = "#8A2BE2";

export default function ModerationSideDrawerTrigger({
  open,
  onOpen,
  visible = true,
}) {
  if (!visible) return null;

  return (
    <ContextualDrawerTrigger
      label="Open moderation commands"
      open={open}
      onOpen={onOpen}
      fill={COMMAND_COLOR}
    >
      <img src={hammer} alt="" />
    </ContextualDrawerTrigger>
  );
}
