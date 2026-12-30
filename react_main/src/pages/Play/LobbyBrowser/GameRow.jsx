import React, { useContext, useState } from "react";
import { useRankedTutorialGate } from "components/TutorialPrompt";
import { StartSpectating } from "hooks/useSpectatorEntry";
import { useNavigate } from "react-router-dom";
import axios from "axios";

import "css/shiny.css";
import { Link } from "react-router-dom";
import { UserContext, SiteInfoContext } from "Contexts";
import { filterProfanity, Time } from "components/Basic";
import { useErrorAlert } from "components/Alerts";
import Setup from "components/Setup";
import HostGameDialogue from "components/HostGameDialogue";
import {
  Box,
  Button,
  Chip,
  IconButton,
  Stack,
  Tooltip,
  Typography,
  useTheme,
} from "@mui/material";
import { getRowColor, getSetupBackgroundColor } from "./gameRowColors.js";
import { getGameMode, getGameOutcome, GAME_MODE_LABELS } from "./gameOutcome.js";
import { ScheduledCountdown } from "components/ScheduledCountdown";
import { guestAtLimit } from "../../../utils/guest";
import { welcomeUrlFor } from "../../../utils/authReturn";

// Width of the right-hand column that holds the Join/Spectate button, or the
// outcome and age of a finished game.
const ACTION_COLUMN_WIDTH = { xs: "84px", sm: "104px" };

// The mode above the lobby name. It has to read at a glance in place of the
// ranked/competitive hearts, so it keeps their colours.
function getModeColor(theme, mode) {
  const dark = theme.palette.mode === "dark";
  if (mode === "competitive") {
    return dark ? "var(--gold-heart-color)" : "#8A5A00";
  } else if (mode === "ranked") {
    return dark ? "rgb(226, 59, 59)" : "#B20B0B";
  } else {
    return theme.palette.text.secondary;
  }
}

// Outcome colours follow the winner flags the postgame state icon used to
// show: blue town, black mafia, purple cult, yellow independent.
function getOutcomeColor(theme, tone) {
  const dark = theme.palette.mode === "dark";
  switch (tone) {
    case "town":
      return dark ? "#66adff" : "#2A60E9";
    case "mafia":
      return dark ? "#f1f1f1" : "#111111";
    case "cult":
      return dark ? "#c07be0" : "#8E24AA";
    case "independent":
      return dark ? "#c7ce48" : "#8A6D00";
    case "none":
      return theme.palette.text.secondary;
    default:
      return theme.palette.text.primary;
  }
}

export const GameStatus = (props) => {
  const theme = useTheme();
  const navigate = useNavigate();
  const user = useContext(UserContext);
  const startSpectating = useContext(StartSpectating);
  const onSpectate = (event) => startSpectating?.(event, props.game.id, user.id);

  // Testing lobby games are only listed for Developers/Owners, and the
  // server lets them review those games even when locked.
  const isReviewableTestingGame =
    props.game.lobby === "Testing" && props.game.status === "Finished";
  // Player capacity limits joining, not spectating. Keep the spectator action
  // available while a full lobby waits for its ready check.
  const isFullOpenGame =
    props.game.status === "Open" &&
    props.game.setup &&
    props.game.players >= props.game.setup.total;

  const canShowGameButton =
    !props.game.broken &&
    (!props.game.private || isReviewableTestingGame);

  let buttonUrl, buttonText, buttonVariant, buttonColor, buttonDisabled;
  const requiresAccount = props.game.competitive && (!user.loggedIn || user.guest);
  const guestLimit = guestAtLimit(user);
  let showSpectate = false;
  if (props.game.status === "Open") {
    // The requested role travels in navigation state; the URL only describes
    // the confirmed role. A spectator who clicks Join is seated over the
    // existing socket (or by the new session's role request).
    if (requiresAccount || guestLimit) {
      buttonUrl = welcomeUrlFor(`/game/${props.game.id}`, requiresAccount ? { login: true } : { signup: true });
    } else {
      buttonUrl = `/game/${props.game.id}`;
    }
    buttonText = requiresAccount ? "Sign in" : "Join";
    buttonColor = "primary";
    buttonVariant = "contained";
    buttonDisabled = false;
    showSpectate = !!props.game.spectating;
  } else if (props.game.status === "In Progress") {
    if (props.game.spectating /* || user.perms.canSpectateAny */) {
      // Spectating is open to guests and logged-out visitors even in
      // competitive games; only taking a seat requires an account.
      buttonUrl = `/game/${props.game.id}?spectate=true`;
      buttonText = "Spectate";
      buttonColor = "inherit";
      buttonVariant = "contained";
      buttonDisabled = false;
    } else {
      buttonUrl = "/play";
      buttonText = "Ongoing";
      buttonColor = "inherit"; //"rgba(211, 211, 211, 0.15)";
      buttonVariant = "contained";
      buttonDisabled = true;
    }
  } else if (props.game.status === "Finished") {
    buttonUrl = `/game/${props.game.id}`;
    buttonText = "Review";
    buttonColor = "inherit"; //"rgba(211, 211, 211, 0.15)";
    buttonVariant = "outlined";
    buttonDisabled = false;
  }

  const isRankedJoin =
    buttonText === "Join" && !guestLimit && (props.game.ranked || props.game.competitive);
  // The requested role travels in navigation state; the URL describes only
  // the confirmed role. The mounted game applies a different role over its
  // existing socket.
  const membershipState =
    buttonText === "Join"
      ? { requestedMembership: "player" }
      : buttonText === "Spectate"
        ? { requestedMembership: "spectator" }
        : buttonText === "Review"
          ? { review: true }
          : undefined;
  const tutorialGate = useRankedTutorialGate(() =>
    membershipState
      ? navigate(buttonUrl, { state: membershipState })
      : navigate(buttonUrl)
  );

  const columnSx = {
    width: ACTION_COLUMN_WIDTH,
    flexShrink: 0,
    display: "flex",
    flexDirection: "column",
    alignItems: "center",
    justifyContent: "center",
    textAlign: "center",
  };

  // A finished game swaps the action button for the result, so who won is
  // written out instead of hidden in the colour of a state icon.
  if (props.game.status === "Finished") {
    const outcome = getGameOutcome(props.game);

    return (
      <Box sx={columnSx}>
        <Link
          to={buttonUrl}
          aria-label={`Review game ${props.game.id}`}
          style={{ textDecoration: "none" }}
        >
          <Typography
            variant="caption"
            sx={{
              display: "block",
              fontWeight: 700,
              lineHeight: 1.3,
              color: getOutcomeColor(theme, outcome?.tone),
              "&:hover": { textDecoration: "underline" },
            }}
          >
            {outcome ? outcome.label : "Review"}
          </Typography>
        </Link>
        <Typography
          variant="caption"
          sx={{ display: "block", lineHeight: 1.3, color: "text.secondary" }}
        >
          <Time
            abbreviate
            minSec
            millisec={Date.now() - props.game.endTime}
            suffix={" ago"}
          />
        </Typography>
      </Box>
    );
  }

  const GameButton = (
    <Button
      component={Link}
      to={buttonUrl}
      state={membershipState}
      onClick={isRankedJoin ? tutorialGate.guard : buttonText === "Spectate" ? onSpectate : undefined}
      variant={buttonVariant}
      color={buttonColor}
      disabled={buttonDisabled}
      sx={{
        p: 0.5,
        width: "100%",
        fontWeight: "bold",
      }}
    >
      {buttonText}
    </Button>
  );

  const spectateButton = showSpectate && (
    <Button
      component={Link}
      to={`/game/${props.game.id}?spectate=true`}
      state={{ requestedMembership: "spectator" }}
      onClick={onSpectate}
      variant="outlined"
      color="inherit"
      sx={{
        p: 0.5,
        width: "100%",
        fontWeight: "bold",
      }}
    >
      Spectate
    </Button>
  );

  return (
    <Box sx={columnSx}>
      {canShowGameButton && (
        <Stack spacing={0.5} sx={{ width: "100%" }}>
          {(!isFullOpenGame || requiresAccount) && GameButton}
          {spectateButton}
        </Stack>
      )}
      {isRankedJoin && tutorialGate.dialog}
      <div
        style={{
          display: "flex",
          justifyContent: "center",
        }}
      >
        {props.game.broken && (
          <i
            className="fas fa-car-crash"
            style={{ fontSize: "24px", cursor: "not-allowed" }}
            title="Broken"
          />
        )}
        {props.game.private && !isReviewableTestingGame && (
          <i
            className="fas fa-lock"
            style={{ fontSize: "24px", cursor: "not-allowed" }}
            title="Private"
          />
        )}
      </div>
    </Box>
  );
};

export const GameRow = (props) => {
  const theme = useTheme();
  const user = useContext(UserContext);
  const siteInfo = useContext(SiteInfoContext);
  const errorAlert = useErrorAlert();
  // Build the hosting form on first use, retaining edits across close/reopen.
  const [ishostGameDialogueOpen, setIshostGameDialogueOpen] = useState(null);

  const showLobbyName = props.showLobbyName;
  const canBreakGame = user.perms?.breakGame && !props.game.broken;

  function onBreakGameClick() {
    if (!canBreakGame) return;
    if (!window.confirm("Break this game? This cannot be undone.")) return;
    axios
      .post("/api/mod/breakGame", { gameId: props.game.id })
      .then(() => {
        siteInfo.showAlert("Game broken.", "success");
      })
      .catch(errorAlert);
  }
  const showRedoButton = !props.small && props.game.status === "Finished";
  const lobbyName = props.game.lobbyName;
  const gameMode = getGameMode(props.game);

  if (!props.game.setup) return <></>;

  return (
    <div className="shiny-container" style={{ minWidth: "0px" }}>
      {props.game.competitive && <i className="shiny" />}
      {ishostGameDialogueOpen !== null && (
        <HostGameDialogue
          open={ishostGameDialogueOpen}
          setOpen={setIshostGameDialogueOpen}
          setup={props.game.setup}
          defaultLobby={props.game.lobby}
        />
      )}
      <Stack
        direction="row"
        spacing={1}
        sx={{
          p: { xs: 0.5, sm: 1 },
          width: "100%",
          alignItems: "center",
          background: getRowColor(props.game, false),
        }}
        key={props.game.id}
      >
        <Stack
          direction="column"
          sx={{
            minWidth: 0,
            flex: "1 1",
            gap: 0.25,
          }}
        >
          {showLobbyName && (
            <Stack direction="column" sx={{ minWidth: 0 }}>
              <Stack
                direction="row"
                spacing={0.75}
                sx={{
                  alignItems: "center",
                  minWidth: 0,
                }}
              >
                <Typography
                  variant="caption"
                  sx={{
                    flexShrink: 0,
                    fontWeight: 700,
                    letterSpacing: "0.05em",
                    lineHeight: 1.2,
                    textTransform: "uppercase",
                    color: getModeColor(theme, gameMode),
                  }}
                >
                  {GAME_MODE_LABELS[gameMode]}
                </Typography>
                {props.game.anonymousGame && (
                  <Tooltip title="Anonymous game">
                    <i
                      className="fas fa-theater-masks"
                      style={{
                        fontSize: "0.9rem",
                      }}
                    />
                  </Tooltip>
                )}
                {props.game.scheduled && props.game.status === "Open" && (
                  <Chip
                    size="small"
                    variant="outlined"
                    icon={<i className="far fa-clock" />}
                    label={
                      <ScheduledCountdown
                        scheduled={props.game.scheduled}
                        prefix="Starts in "
                      />
                    }
                    sx={{ flexShrink: 0 }}
                  />
                )}
                {(showRedoButton || canBreakGame) && (
                  <Stack
                    direction="row"
                    spacing={0}
                    sx={{
                      marginLeft: "auto",
                      alignItems: "center",
                    }}
                  >
                    {canBreakGame && (
                      <Tooltip title="Break game">
                        <IconButton
                          size="small"
                          onClick={onBreakGameClick}
                          sx={{ color: "text.secondary" }}
                          aria-label="Break game"
                        >
                          <i
                            className="fas fa-car-crash"
                            style={{ fontSize: "1rem" }}
                          />
                        </IconButton>
                      </Tooltip>
                    )}
                    {showRedoButton && (
                      <IconButton
                        size="small"
                        color="primary"
                        onClick={() => setIshostGameDialogueOpen(true)}
                        aria-label="Rehost"
                      >
                        <i
                          className="rehost fas fa-redo"
                          style={{ fontSize: "1rem" }}
                          title="Rehost"
                        />
                      </IconButton>
                    )}
                  </Stack>
                )}
              </Stack>
              <Box
                sx={{
                  minWidth: 0,
                  overflowX: "hidden",
                }}
              >
                <Typography
                  noWrap
                  variant="body2"
                  sx={{
                    lineHeight: 1.3,
                    wordBreak: "break-word",
                  }}
                >
                  {filterProfanity(lobbyName, user.settings)}
                </Typography>
              </Box>
            </Stack>
          )}
          <Setup
            setup={props.game.setup}
            key={props.game.setup.id}
            backgroundColor={getSetupBackgroundColor(props.game, true)}
          />
        </Stack>
        <GameStatus game={props.game} />
      </Stack>
    </div>
  );
};
