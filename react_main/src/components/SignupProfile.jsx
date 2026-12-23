import React, { useContext, useEffect, useState } from "react";
import axios from "axios";
import { UserContext } from "Contexts";
import UsernameSetupCard from "./UsernameSetupCard";
import { isValidUsername, USERNAME_INVALID_MESSAGE } from "shared/username";
import {
  normalizeReturnPath,
  welcomeRedirectTarget,
  welcomeUrlFor,
} from "utils/authReturn";

export default function SignupProfile({ signupToken }) {
  const user = useContext(UserContext);
  const [name, setName] = useState("");
  const [picture, setPicture] = useState(null);
  const [error, setError] = useState("");
  const [nameError, setNameError] = useState("");
  const [busy, setBusy] = useState(false);
  const [created, setCreated] = useState(false);
  const playerName = name.trim();
  const valid = isValidUsername(playerName);
  const redirectTo = welcomeRedirectTarget(window.location.search, "/play");
  const redirectParam = normalizeReturnPath(
    new URLSearchParams(window.location.search).get("redirect")
  );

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
    try {
      if (!created) {
        const { data } = await axios.post("/api/auth", {
          signupToken,
          name: playerName,
        });
        axios.defaults.headers.common["x-csrf"] = data.csrf;
        setCreated(true);
      }
    } catch (err) {
      if (err.response?.data?.nameError)
        setNameError(err.response.data.nameError);
      else setError("Couldn’t finish signup. Please sign in again.");
      setBusy(false);
      return;
    }
    if (picture) {
      const form = new FormData();
      form.append("image", picture.file);
      try {
        await axios.post("/api/user/avatar", form);
      } catch {
        setError(
          "Your account is ready, but the picture didn’t upload. Try again or continue without it.",
        );
        setBusy(false);
        return;
      }
    }
    const session = await user.refreshUser();
    if (!session?.id || session.guest) window.location.replace(redirectTo);
  }

  return (
    <UsernameSetupCard
      name={name}
      onNameChange={(value) => {
        setName(value);
        setNameError("");
      }}
      nameError={nameError}
      onNameBlur={() => {
        if (name && !valid) setNameError(USERNAME_INVALID_MESSAGE);
      }}
      nameDisabled={busy || created}
      picture={picture}
      onSelectPicture={setPicture}
      onRemovePicture={() => {
        setPicture(null);
        setError("");
      }}
      onPictureError={setError}
      pictureDisabled={busy}
      error={error}
      errorSeverity={created ? "warning" : "error"}
      busy={busy}
      busyLabel="Saving…"
      submitLabel={created ? (picture ? "Retry upload" : "Continue") : "Create account"}
      submitDisabled={!valid || !!nameError}
      onSubmit={submit}
      secondaryLabel={created ? "Continue without picture" : "Back to sign in"}
      onSecondary={() =>
        window.location.replace(
          created ? redirectTo : welcomeUrlFor(redirectParam)
        )
      }
      secondaryDisabled={busy}
    />
  );
}
