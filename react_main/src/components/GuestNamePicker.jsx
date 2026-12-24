import React, { useContext, useEffect, useState } from "react";
import { Button, Stack } from "@mui/material";
import axios from "axios";
import { UserContext } from "Contexts";
import { useErrorAlert } from "./Alerts";
import UsernameSetupCard from "./UsernameSetupCard";
import { ensureGuestSession } from "../utils/guest";
import { isValidUsername, USERNAME_INVALID_MESSAGE } from "shared/username";

// Guest counterpart of SignupProfile: the same "Choose your username" card
// (banner, username field, optional profile picture) with guest-specific copy
// and a one-tap join that creates the guest session and enters the game.
export default function GuestNamePicker({
  defaultName,
  onJoined,
  onCancel,
  onSignIn,
  description = "Pick a name and jump straight into the game. You can create an account later to keep your name, avatar, stats and progress.",
  submitLabel = "Join the game",
  busyLabel = "Joining…",
}) {
  const user = useContext(UserContext);
  const errorAlert = useErrorAlert();
  const [name, setName] = useState(defaultName || "");
  const [nameError, setNameError] = useState("");
  const [error, setError] = useState("");
  const [picture, setPicture] = useState(null);
  const [busy, setBusy] = useState(false);
  const playerName = name.trim();
  const valid = isValidUsername(playerName);

  useEffect(
    () => () => {
      if (picture) URL.revokeObjectURL(picture.url);
    },
    [picture],
  );

  async function submit(event) {
    event.preventDefault();
    if (busy || !valid) return;
    setBusy(true);
    setError("");
    setNameError("");
    const result = await ensureGuestSession(user, playerName);
    if (!result.ok) {
      setBusy(false);
      if (result.nameError) setNameError(result.nameError);
      else if (result.message) setError(result.message);
      else setError("Could not start guest play. Please try again.");
      return;
    }
    if (picture) {
      try {
        const form = new FormData();
        form.append("image", picture.file);
        await axios.post("/api/user/avatar", form);
        await user.refreshUser();
      } catch {
        errorAlert(
          "You’re in, but your picture didn’t upload. You can add one later in Settings."
        );
      }
    }
    setBusy(false);
    onJoined();
  }

  return (
    <Stack sx={{ width: "100%", alignItems: "center" }}>
      <UsernameSetupCard
        title="Choose your username"
        description={description}
        name={name}
        onNameChange={(value) => {
          setName(value);
          setNameError("");
        }}
        nameError={nameError}
        onNameBlur={() => {
          if (name && !valid) setNameError(USERNAME_INVALID_MESSAGE);
        }}
        nameDisabled={busy}
        autoFocus
        picture={picture}
        onSelectPicture={setPicture}
        onRemovePicture={() => {
          setPicture(null);
          setError("");
        }}
        onPictureError={setError}
        pictureDisabled={busy}
        error={error}
        busy={busy}
        busyLabel={busyLabel}
        submitLabel={submitLabel}
        submitDisabled={!valid || !!nameError}
        onSubmit={submit}
        secondaryLabel="Already have an account? Sign in"
        onSecondary={onSignIn}
      />
      <Button
        variant="text"
        color="inherit"
        sx={{ color: "text.secondary", mt: -1.5, mb: 3 }}
        disabled={busy}
        onClick={onCancel}
      >
        Back to the lobby
      </Button>
    </Stack>
  );
}
