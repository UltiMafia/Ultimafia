import React, { useContext, useState } from "react";
import { useRankedTutorialGate } from "components/TutorialPrompt";
import { StartSpectating } from "hooks/useSpectatorEntry";
import { useNavigate } from "react-router-dom";
import axios from "axios";

import "css/shiny.css";
import { Link } from "react-router-dom";
import { PlayerCount } from "./PlayerCount";
import { UserContext, SiteInfoContext } from "Contexts";
import { filterProfanity } from "components/Basic";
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
import { useIsPhoneDevice } from "hooks/useIsPhoneDevice";
import { getRowColor, getSetupBackgroundColor } from "./gameRowColors.js";
import StateIcon from "components/StateIcon";
import { ScheduledCountdown } from "components/ScheduledCountdown";
import { guestAtLimit } from "../../../utils/guest";
import { welcomeUrlFor } from "../../../utils/authReturn";

export const GameStatus = (props) => {
  const navigate = useNavigate();
  const user = useContext(UserContext);
  const startSpectating = useContext(StartSpectating);
  const onSpectate = (event) => startSpectating?.(event, props.game.id, user.id);
  const isPhoneDevice = useIsPhoneDevice();
  const showGameState = props.showGameState;

  // Testing lobby games are only listed for Developers/Owners, and the
  // server lets them review those games even when locked.
  const isReviewableTestingGame =
    props.game.lobby === "Testing" && props.game.status === "Finished";
  // Private games are reviewable only by players who held a seat; the server
  // marks those rows `reviewable` for the current viewer.
  const isReviewablePrivateGame =
    props.game.private &&
    user.loggedIn &&
    props.game.reviewable === true;
  // Player capacity limits joining, not spectating. Keep the spectator action
  // available while a full lobby waits for its ready check.
  const isFullOpenGame =
    props.game.status === "Open" &&
    props.game.setup &&
    props.game.players >= props.game.setup.total;

  const canShowGameButton =
    !props.game.broken &&
    (!props.game.private ||
      isReviewableTestingGame ||
      isReviewablePrivateGame);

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

  const gameButtonWrapped = (
    <Box sx={{ width: "100px" }}>
      {canShowGameButton && (
        <Stack spacing={0.5}>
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

  return (
    <Stack
      direction="row"
      spacing={1}
      sx={{
        ml: 1,
        alignItems: "center",
      }}
    >
      {/* LOBBY ICON GOES HERE */}
      {/* <Box sx={{
        height: "60px",
        width: "60px",
      }}>
      </Box> */}
      {showGameState && !isPhoneDevice && (
        <StateIcon
          stateName={props.game.gameState || "Postgame"}
          winnerGroups={props.game.winnersInfo?.groups || []}
        />
      )}
      <Stack
        direction="column"
        sx={{
          gap: { xs: 0.5, sm: 1 },
          alignItems: "stretch",
          justifyContent: "center",
          alignSelf: "stretch",
          ml: 1,
          mr: 0.5,
        }}
      >
        <PlayerCount
          game={props.game}
          gameId={props.game.id}
          anonymousGame={props.game.anonymousGame}
          status={props.game.status}
          numSlotsTaken={props.game.players}
          spectatingAllowed={props.game.spectating}
          spectatorCount={props.game.spectatorCount}
        />
        {gameButtonWrapped}
      </Stack>
    </Stack>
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
  const showGameState = props.showGameState;
  const showGameTypeIcon = props.showGameTypeIcon;
  const showRedoButton = !props.small && props.game.status === "Finished";
  const lobbyName = props.game.lobbyName;

  if (!props.game.setup) return <></>;

  return (
    <div
      className={`shiny-container${props.game.competitive ? " competitive-game-row" : ""}`}
      style={{ minWidth: "0px" }}
    >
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
          background: getRowColor(
            props.game,
            false,
            theme.palette.mode === "light"
          ),
        }}
        key={props.game.id}
      >
        <GameStatus
          small={props?.small}
          game={props.game}
          status={props.status}
          showGameTypeIcon={showGameTypeIcon}
          showGameState={showGameState}
        />
        <Stack
          direction="column"
          sx={{
            minWidth: 0,
            flex: "1 1",
          }}
        >
          {showLobbyName && (
            <Stack
              direction="row"
              sx={{
                alignItems: "center",
              }}
            >
              {/* game option indicators go HERE */}
              <Stack
                direction="row"
                spacing={0.5}
                sx={{
                  alignItems: "center",
                }}
              >
                {props.game.ranked && (
                  <Tooltip title="ranked">
                    <i
                      className="fas fa-heart"
                      style={{
                        fontSize: "1rem",
                        color: "rgb(226, 59, 59)",
                      }}
                    />
                  </Tooltip>
                )}
                {props.game.competitive && (
                  <Tooltip title="competitive">
                    <i
                      className="fas fa-heart"
                      style={{
                        fontSize: "1rem",
                        color: "var(--gold-heart-color)",
                      }}
                    />
                  </Tooltip>
                )}
                {props.game.anonymousGame && (
                  <Tooltip title="Anonymous game">
                    <i
                      className="fas fa-theater-masks"
                      style={{
                        fontSize: "1rem",
                      }}
                    />
                  </Tooltip>
                )}
              </Stack>
              <Box
                sx={{
                  ml: 0.5,
                  flexShrink: "1",
                  overflowX: "hidden",
                }}
              >
                <Typography
                  noWrap
                  variant="caption"
                  style={{
                    wordBreak: "break-word",
                  }}
                >
                  {filterProfanity(lobbyName, user.settings)}
                </Typography>
              </Box>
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
                  sx={{ ml: 0.5, flexShrink: 0 }}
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
          )}
          <Setup
            setup={props.game.setup}
            key={props.game.setup.id}
            backgroundColor={
              props.game.competitive
                ? "rgba(0, 0, 0, 0.4)"
                : getSetupBackgroundColor(
                    props.game,
                    true,
                    theme.palette.mode === "light"
                  )
            }
          />
        </Stack>
      </Stack>
    </div>
  );
};
