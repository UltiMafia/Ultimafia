import React, { useEffect, useRef, useState, useContext } from "react";
import { useViewNavigate as useNavigate } from "hooks/useViewActivity";
import { LatestRequest } from "../lib/latestRequest.js";

import Dialog from "@mui/material/Dialog";
import DialogActions from "@mui/material/DialogActions";
import DialogContent from "@mui/material/DialogContent";

import axios from "axios";
import {
  Alert,
  Box,
  Button,
  Divider,
  IconButton,
  Paper,
  Stack,
  TextField,
  Typography,
} from "@mui/material";
import { UserContext } from "Contexts";
import { useCompetitiveFortuneRequirement } from "hooks/useCompetitiveFortuneRequirement";
import { useErrorAlert } from "components/Alerts";
import Form from "components/Form";
import { useForm } from "components/Form";
import Setup from "components/Setup";
import UsernameField from "components/UsernameField";
import { ensureGuestSession, guestAtLimit, isGuestLimitError } from "../utils/guest";
import { welcomeUrlFor } from "../utils/authReturn";
import { isValidUsername, USERNAME_INVALID_MESSAGE } from "shared/username";

import HostMafia from "./gameTypeHostForms/HostMafia";
import HostJotto from "./gameTypeHostForms/HostJotto";
import HostAcrotopia from "./gameTypeHostForms/HostAcrotopia";
import HostSecretDictator from "./gameTypeHostForms/HostSecretDictator";
import HostWackyWords from "./gameTypeHostForms/HostWackyWords";
import HostDrawIt from "./gameTypeHostForms/HostDrawIt";
import HostLiarsDice from "./gameTypeHostForms/HostLiarsDice";
import HostTexasHoldEm from "./gameTypeHostForms/HostTexasHoldEm";
import HostCheat from "./gameTypeHostForms/HostCheat";
import HostRatscrew from "./gameTypeHostForms/HostRatscrew";
import HostBattlesnakes from "./gameTypeHostForms/HostBattlesnakes";
import HostDiceWars from "./gameTypeHostForms/HostDiceWars";
import HostConnectFour from "./gameTypeHostForms/HostConnectFour";
import HostSpotIt from "./gameTypeHostForms/HostSpotIt";
import HostBattleship from "./gameTypeHostForms/HostBattleship";
import HostChess from "./gameTypeHostForms/HostChess";
import HostBounce from "./gameTypeHostForms/HostBounce";
import { useIsPhoneDevice } from "hooks/useIsPhoneDevice";
import { getSetupBackgroundColor } from "pages/Play/LobbyBrowser/gameRowColors";
import { useTheme } from "@mui/material/styles";

const AuthDialog = React.lazy(() =>
  import("components/Auth").then(({ Auth }) => ({ default: Auth }))
);

export default function HostGameDialogue({ open, setOpen, setup, preSelectedDeck, preSelectedMap, defaultLobby }) {
  const theme = useTheme();
  const user = useContext(UserContext);
  const errorAlert = useErrorAlert();
  const [hostError, setHostError] = useState("");
  const [hosting, setHosting] = useState(false);
  const [signInOpen, setSignInOpen] = useState(false);
  const [guestName, setGuestName] = useState("");
  const [guestNameError, setGuestNameError] = useState("");
  const [guestError, setGuestError] = useState("");
  const [guestBusy, setGuestBusy] = useState(false);
  const hostRequest = useRef(new LatestRequest());

  useEffect(() => {
    setHostError("");
    setGuestNameError("");
    setGuestError("");
    setGuestName("");
    hostRequest.current.invalidate();
  }, [open]);

  async function submitGuest() {
    if (guestBusy) return;
    const name = guestName.trim();
    if (!isValidUsername(name)) {
      setGuestNameError(USERNAME_INVALID_MESSAGE);
      return;
    }
    setGuestBusy(true);
    setGuestNameError("");
    setGuestError("");
    const result = await ensureGuestSession(user, name);
    setGuestBusy(false);
    if (!result.ok) {
      if (result.nameError) setGuestNameError(result.nameError);
      else setGuestError(result.message || "Could not start guest play. Please try again.");
      return;
    }
    // The user context now carries the guest session; this dialog re-renders
    // with the normal host form.
  }

  function hostErrorText(error) {
    const message = error?.response?.data || error?.message || error;
    return typeof message === "string" && message.length <= 200
      ? message
      : "Unable to host the game right now. Try again in a moment.";
  }
  const isPhoneDevice = useIsPhoneDevice();
  const navigate = useNavigate();

  function getNormalizedGameType(gameType) {
    return String(gameType || "").trim();
  }

  const [initialFormFields, onHostGame, supportsGameType] = GameTypeHostForm(
    getNormalizedGameType(setup.gameType)
  );

  function GameTypeHostForm(gameType) {
    switch (gameType) {
      case "Mafia":
        return [...HostMafia(), true];
      case "Jotto":
        return [...HostJotto(), true];
      case "Acrotopia":
        return [...HostAcrotopia(), true];
      case "Secret Dictator":
        return [...HostSecretDictator(), true];
      case "Wacky Words":
        return [...HostWackyWords(), true];
      case "Draw It":
        return [...HostDrawIt(), true];
      case "Liars Dice":
        return [...HostLiarsDice(), true];
      case "Texas Hold Em":
        return [...HostTexasHoldEm(), true];
      case "Cheat":
        return [...HostCheat(), true];
      case "Ratscrew":
        return [...HostRatscrew(), true];
      case "Battlesnakes":
        return [...HostBattlesnakes(), true];
      case "Dice Wars":
        return [...HostDiceWars(), true];
      case "Connect Four":
        return [...HostConnectFour(), true];
      case "Spot It":
        return [...HostSpotIt(), true];
      case "Battleship":
        return [...HostBattleship(), true];
      case "Chess":
        return [...HostChess(), true];
      case "Bounce":
        return [...HostBounce(preSelectedMap), true];
    }

    console.error(`Failed to get form fields for game type: ${setup.gameType}`);
    return [[], () => Promise.reject(new Error("Unsupported game type for hosting.")), false];
  }

  const [formFields, updateFormFields] = useForm(initialFormFields);

  useEffect(
    function () {
      const [newFormFields] = GameTypeHostForm(getNormalizedGameType(setup.gameType));
      if (preSelectedDeck) {
        for (let field of newFormFields) {
          if (field.ref === "anonymousGame") field.value = true;
          if (field.ref === "anonymousDeckId") field.value = preSelectedDeck;
        }
      }
      if (defaultLobby) {
        for (let field of newFormFields) {
          if (field.ref === "lobby") field.value = defaultLobby;
        }
      }
      updateFormFields({ type: "setFields", fields: newFormFields });
    },
    [setup.gameType, preSelectedDeck, preSelectedMap, defaultLobby]
  );

  function getFormFieldValue(ref) {
    for (let field of formFields) if (field.ref === ref) return field.value;
  }

  const onHostGameWrapper = () => {
    if (hosting || !user.loggedIn) return;
    if (guestAtLimit(user)) {
      setOpen(false);
      navigate(welcomeUrlFor(window.location.pathname + window.location.search));
      return;
    }
    setHostError("");
    if (!supportsGameType) {
      setHostError("This setup cannot be hosted right now. Please refresh and try again.");
      return;
    }
    // Cancelling makes this attempt's result ineligible for the dialog and the
    // page, though the server may still create the game.
    const request = hostRequest.current.begin();
    setHosting(true);
    onHostGame(setup.id, getFormFieldValue)
      .then((res) => {
        const current = request.isCurrent();
        // Close before navigating: the dialog renders in a portal, so it stays
        // visible over the game even while the lobby it lives in is frozen.
        if (current) setOpen(false);
        user.refreshGameMembership();
        user.refreshHearts();
        if (current) navigate(`/game/${res.data}`);
      })
      .catch((error) => {
        if (isGuestLimitError(error)) {
          if (request.isCurrent()) setOpen(false);
          navigate(welcomeUrlFor(window.location.pathname + window.location.search));
          return;
        }
        const text = hostErrorText(error);
        // A site alert would cover the Cancel and Host buttons on phones, so it
        // is only for an attempt the dialog can no longer show.
        if (request.isCurrent()) setHostError(text);
        else errorAlert(text);
      })
      .finally(() => setHosting(false));
  };

  const lobby = getFormFieldValue("lobby");
  const isRanked = getFormFieldValue("ranked");
  const isCompetitive = getFormFieldValue("competitive");
  const fortuneRequirement = useCompetitiveFortuneRequirement(
    Boolean(open && isCompetitive)
  );

  const previousModes = useRef({ ranked: isRanked, competitive: isCompetitive });
  useEffect(() => {
    const previous = previousModes.current;
    previousModes.current = { ranked: isRanked, competitive: isCompetitive };

    if (isRanked && isCompetitive) {
      updateFormFields({
        ref: previous.ranked ? "ranked" : "competitive",
        prop: "value",
        value: false,
      });
      return;
    }

    if (isCompetitive) {
      updateFormFields({
        ref: "lobby",
        prop: "value",
        value: "Competitive",
      });
    } else if (previous.competitive && lobby === "Competitive") {
      updateFormFields({
        ref: "lobby",
        prop: "value",
        value: defaultLobby && defaultLobby !== "Competitive" ? defaultLobby : "Main",
      });
    }
  }, [isRanked, isCompetitive]);

  if (!user.loggedIn) {
    const guestsEnabled = user.guestSignupsEnabled !== false;
    const guestNameValue = guestName || "";
    return (
      <>
        <Dialog
          open={open}
          onClose={() => setOpen(false)}
          scroll="body"
          fullScreen={isPhoneDevice}
        >
          <Box
            component="form"
            onSubmit={(event) => {
              event.preventDefault();
              if (guestsEnabled) submitGuest();
            }}
          >
            <DialogContent sx={{ px: 2, pt: 2, pb: 1 }}>
              <Stack direction="column" spacing={1.25}>
                {guestsEnabled ? (
                  <>
                    <Typography variant="h6" sx={{ fontWeight: 700 }}>
                      Host as a guest
                    </Typography>
                    <Typography variant="body2" color="text.secondary">
                      Pick a name to host this game. You can create an account
                      later to keep your name, stats and history.
                    </Typography>
                    <UsernameField
                      value={guestNameValue}
                      autoFocus
                      disabled={guestBusy}
                      onChange={(value) => {
                        setGuestName(value);
                        setGuestNameError("");
                        setGuestError("");
                      }}
                      onBlur={() => {
                        if (guestNameValue.trim() && !isValidUsername(guestNameValue))
                          setGuestNameError(USERNAME_INVALID_MESSAGE);
                      }}
                      error={guestNameError}
                    />
                    {guestError && <Alert severity="error">{guestError}</Alert>}
                    <Button
                      type="button"
                      variant="text"
                      size="small"
                      color="inherit"
                      disabled={guestBusy}
                      onClick={() => setSignInOpen(true)}
                      sx={{ color: "text.secondary", alignSelf: "flex-start" }}
                    >
                      Already have an account? Sign in
                    </Button>
                  </>
                ) : (
                  <Alert severity="info">
                    Guest play is currently unavailable. Sign in to host games.
                  </Alert>
                )}
              </Stack>
            </DialogContent>
            <DialogActions sx={{ px: 2, pb: 2, pt: 0 }}>
              <Button variant="outlined" onClick={() => setOpen(false)}>
                Cancel
              </Button>
              {guestsEnabled ? (
                <Button type="submit" disabled={guestBusy}>
                  {guestBusy ? "Starting…" : "Continue"}
                </Button>
              ) : (
                <Button type="button" onClick={() => setSignInOpen(true)}>
                  Sign in
                </Button>
              )}
            </DialogActions>
          </Box>
        </Dialog>
        <React.Suspense fallback={null}>
          <AuthDialog
            asDialog
            open={signInOpen}
            onClose={() => setSignInOpen(false)}
          />
        </React.Suspense>
      </>
    );
  }

  const canHost = user.loggedIn;
  var alertText = "";

  const fortune = Number(user.points) || 0;

  if (user.perms && !user.perms.playRanked && isRanked) {
    alertText = `You are unable to play ranked games. Please contact an admin if this is in error.`;
  } else if (user.perms && !user.perms.playCompetitive && isCompetitive) {
    alertText = `You are unable to play competitive games. Please contact an admin if this is in error.`;
  } else if (
    isCompetitive &&
    fortuneRequirement > 0 &&
    fortune < fortuneRequirement
  ) {
    alertText = `You need at least ${fortuneRequirement} fortune to play competitive games. You have ${fortune}.`;
  }

  return (
    <>
      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        scroll="body"
        fullScreen={isPhoneDevice}
        {...(setup.gameType === "Bounce" && { fullWidth: true, maxWidth: "xs" })}
      >
        <DialogContent sx={{ px: 2, pt: 2, pb: 1 }}>
          <Stack direction="column" spacing={1}>
            <Setup
              setup={setup}
              backgroundColor={getSetupBackgroundColor(
                {
                  lobby: lobby,
                  competitive: isCompetitive,
                  ranked: isRanked,
                },
                true,
                theme.palette.mode === "light"
              )}
            />
            {hostError && <Alert severity="error">{hostError}</Alert>}
            {alertText && <Alert severity="warning">{alertText}</Alert>}
            {isCompetitive && !alertText && fortuneRequirement === 0 && (
              <Alert severity="info">
                No fortune is required to play competitive games.
              </Alert>
            )}
            {canHost && <Form compact fields={formFields} onChange={updateFormFields} />}
          </Stack>
        </DialogContent>
        <DialogActions sx={{ px: 2, pb: 2, pt: 0 }}>
          <Button variant="outlined" onClick={() => setOpen(false)}>
            Cancel
          </Button>
          <Button onClick={onHostGameWrapper} disabled={hosting || !canHost}>
            Host
          </Button>
        </DialogActions>
      </Dialog>
    </>
  );
}
