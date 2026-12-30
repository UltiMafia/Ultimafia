import React, { useContext, useState } from "react";
import { Box, Button, IconButton, Tooltip, useTheme } from "@mui/material";
import { GameContext } from "../../Contexts";
import ChangeSetupDialog from "./ChangeSetupDialog";
import UiIcon from "components/ui/UiIcon";

function isHostOfGame(game) {
  const selfPlayer = game.self ? game.players?.[game.self] : null;
  return Boolean(selfPlayer && selfPlayer.userId === game.hostId);
}

export function canUsePregameSetupActions(game) {
  const selfPlayer = game.self ? game.players?.[game.self] : null;
  return (
    game.gameType === "Mafia" &&
    !game.review &&
    !game.finished &&
    !game.options?.competitive &&
    game.history?.currentState === -1 &&
    !game.isSpectator &&
    Boolean(selfPlayer && !selfPlayer.left)
  );
}

// Pregame lobby control: the host opens the setup browser to change the setup,
// everyone else opens it to suggest one to the lobby.
export default function PregameSetupActions({
  sx,
  fullWidth = true,
  iconOnly = false,
}) {
  const game = useContext(GameContext);
  const theme = useTheme();
  const [dialogOpen, setDialogOpen] = useState(false);

  if (!canUsePregameSetupActions(game)) return null;

  const isHost = isHostOfGame(game);
  const mode = isHost ? "change" : "suggest";
  const label = isHost ? "Change Setup" : "Suggest Setup";
  const dialog = (
    <ChangeSetupDialog
      open={dialogOpen}
      mode={mode}
      onClose={() => setDialogOpen(false)}
      gameType={game.gameType}
      currentSetup={game.setup}
      onSetupChange={(setupId) => {
        game.socket.send(isHost ? "changeSetup" : "suggestSetup", setupId);
        setDialogOpen(false);
      }}
    />
  );

  if (iconOnly) {
    return (
      <>
        <Tooltip title={label}>
          <IconButton
            size="large"
            aria-label={label}
            data-testid="pregame-setup-action"
            onClick={() => setDialogOpen(true)}
            sx={sx}
          >
            <UiIcon
              name={isHost ? "cog" : "lightbulb"}
              sx={{
                color: theme.palette.getContrastText(
                  theme.palette.secondary.main
                ),
              }}
            />
          </IconButton>
        </Tooltip>
        {dialog}
      </>
    );
  }

  return (
    <Box sx={{ p: 1, ...sx }}>
      <Button
        variant="outlined"
        size={fullWidth ? "small" : "medium"}
        fullWidth={fullWidth}
        data-testid="pregame-setup-action"
        onClick={() => setDialogOpen(true)}
        startIcon={
          <i
            className={isHost ? "fas fa-exchange-alt" : "fas fa-lightbulb"}
            aria-hidden="true"
          />
        }
      >
        {label}
      </Button>
      {dialog}
    </Box>
  );
}

// The host's one-click "use this setup" button shown next to a lobby message
// that suggested a setup.
export function SetupSuggestionAction({ suggestion }) {
  const game = useContext(GameContext);

  if (!suggestion) return null;
  if (!isHostOfGame(game)) return null;
  if (game.review || game.finished || game.options?.competitive) return null;
  if (game.history?.currentState !== -1) return null;

  if (game.setup?.id === suggestion.setupId) return null;

  return (
    <Box
      component="button"
      type="button"
      data-testid="setup-suggestion-apply"
      onClick={(e) => {
        e.stopPropagation();
        game.socket.send("changeSetup", suggestion.setupId);
      }}
      onDoubleClick={(e) => e.stopPropagation()}
      sx={{
        ml: 1,
        p: 0,
        border: 0,
        background: "none",
        font: "inherit",
        fontWeight: 700,
        color: "primary.main",
        textDecoration: "underline",
        cursor: "pointer",
        display: "inline",
        verticalAlign: "baseline",
        "&:hover": { opacity: 0.8 },
      }}
    >
      Use Setup
    </Box>
  );
}
