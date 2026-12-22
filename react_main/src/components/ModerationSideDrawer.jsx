import React, { useEffect, useState, useContext } from "react";

import { InGameContext } from "Contexts";
import ContextualDrawer from "components/ui/ContextualDrawer";

import { ModCommands } from "pages/Policy/Moderation/ModCommands";
import ModerationSideDrawerTrigger from "components/ModerationSideDrawerTrigger";

export default function ModerationSideDrawer({
  open,
  setOpen,
  onExited,
  prefilledArgs,
  allowedCategories,
  showTrigger = true,
}) {
  const [commandsAvailable, setCommandsAvailable] = useState(false);

  const inGame = useContext(InGameContext);

  // Close the drawer when the game takes over the retained site view.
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
      <ContextualDrawer
        title="Moderation commands"
        // Wait for the command list and the drawer's focus trap to mount
        // before hiding the page that contains the trigger.
        open={open}
        available={commandsAvailable}
        onClose={() => setOpen(false)}
        onOpen={() => setOpen(true)}
        onExited={onExited}
      >
        <ModCommands
          prefilledArgs={prefilledArgs}
          allowedCategories={allowedCategories}
          setCommandsAvailable={setCommandsAvailable}
        />
      </ContextualDrawer>
    </>
  );
}
