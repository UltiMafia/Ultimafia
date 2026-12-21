import React, { useEffect, useState, useContext } from "react";

import axios from "axios";
import {
  Alert,
  Box,
  Button,
  Divider,
  Stack,
  SwipeableDrawer,
  TextField,
  Typography,
  useTheme,
} from "@mui/material";
import { UserContext, InGameContext } from "Contexts";
import { useErrorAlert } from "components/Alerts";

import { ModCommands } from "pages/Policy/Moderation/ModCommands";
import ModerationSideDrawerTrigger from "components/ModerationSideDrawerTrigger";

export default function ModerationSideDrawer({
  open,
  setOpen,
  prefilledArgs,
  allowedCategories,
  showTrigger = true,
}) {
  const [commandsAvailable, setCommandsAvailable] = useState(false);

  const user = useContext(UserContext);
  const inGame = useContext(InGameContext);
  const theme = useTheme();
  const errorAlert = useErrorAlert();

  // The drawer portals to <body>, so hiding the shell behind a game does not
  // hide it. Close it when a game takes the screen.
  useEffect(() => {
    if (inGame) setOpen(false);
  }, [inGame, setOpen]);

  return (
    <>
      {showTrigger && (
        <ModerationSideDrawerTrigger
          open={open}
          onOpen={() => setOpen(true)}
          visible={commandsAvailable}
        />
      )}
      <SwipeableDrawer
        anchor="left"
        // Wait for the command list and the drawer's focus trap to mount
        // before hiding the page that contains the trigger.
        open={open && commandsAvailable}
        onClose={() => setOpen(false)}
        onOpen={() => setOpen(true)}
        sx={{
          display: commandsAvailable ? undefined : "none",
          width: 240,
          flexShrink: 0,
          [`& .MuiDrawer-paper`]: { width: 240, boxSizing: "border-box" },
        }}
      >
        <ModCommands
          height={"100%"}
          prefilledArgs={prefilledArgs}
          allowedCategories={allowedCategories}
          setCommandsAvailable={setCommandsAvailable}
        />
      </SwipeableDrawer>
    </>
  );
}
