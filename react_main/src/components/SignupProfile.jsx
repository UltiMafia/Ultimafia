import React, { useEffect, useRef, useState } from "react";
import {
  Alert,
  Avatar,
  Box,
  Button,
  Paper,
  Stack,
  TextField,
  Typography,
} from "@mui/material";
import axios from "axios";
import banner from "../images/welcome_page/banner.webp";

export default function SignupProfile({ signupToken }) {
  const [name, setName] = useState("");
  const [picture, setPicture] = useState(null);
  const [error, setError] = useState("");
  const [nameError, setNameError] = useState("");
  const [busy, setBusy] = useState(false);
  const [created, setCreated] = useState(false);
  const picker = useRef(null);
  const playerName = name.trim();
  const valid = /^(?!.*[-_]{2})[\w-]{4,20}$/.test(playerName);

  useEffect(
    () => () => {
      if (picture) URL.revokeObjectURL(picture.url);
    },
    [picture],
  );

  function selectPicture(event) {
    const file = event.target.files[0];
    event.target.value = "";
    if (!file) return;
    if (
      !["image/png", "image/jpeg", "image/webp"].includes(file.type) ||
      file.size > 1024 * 1024
    ) {
      setError("Choose a PNG, JPG or WebP image up to 1 MB.");
      return;
    }
    setError("");
    setPicture({ file, url: URL.createObjectURL(file) });
  }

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
    window.location.replace("/play");
  }

  return (
    <Paper
      component="form"
      onSubmit={submit}
      elevation={2}
      sx={{
        mx: "auto",
        my: { xs: 2, md: 5 },
        width: "min(440px, 94%)",
        overflow: "hidden",
      }}
    >
      <Box
        component="img"
        src={banner}
        alt="UltiMafia"
        sx={{ display: "block", width: "100%" }}
      />
      <Stack spacing={2.5} sx={{ p: { xs: 2.5, sm: 3.5 } }}>
        <Typography
          component="h1"
          variant="h5"
          sx={{
            fontSize: { xs: 22, sm: 25 },
            fontWeight: 700,
            lineHeight: 1.25,
          }}
        >
          Choose your username
        </Typography>
        <TextField
          label="Username"
          required
          fullWidth
          value={name}
          disabled={busy || created}
          autoComplete="username"
          inputProps={{
            maxLength: 20,
            autoCapitalize: "none",
            spellCheck: false,
          }}
          onChange={(event) => {
            setName(event.target.value);
            setNameError("");
          }}
          error={!!nameError || (!!name && !valid && playerName.length >= 4)}
          onBlur={() => {
            if (name && !valid)
              setNameError(
                "Use 4–20 letters, numbers or single hyphens and underscores.",
              );
          }}
          helperText={
            nameError ||
            "4–20 characters. Use letters, numbers, and single hyphens or underscores."
          }
        />
        <Stack direction="row" spacing={2} alignItems="center">
          <Avatar
            src={picture?.url}
            alt="Profile picture preview"
            imgProps={{
              onError: () => {
                setPicture(null);
                setError(
                  "That image couldn’t be opened. Choose another picture.",
                );
              },
            }}
            sx={{
              width: 72,
              height: 72,
              bgcolor: "primary.main",
              color: "primary.contrastText",
              fontSize: 30,
            }}
          >
            {playerName[0]?.toUpperCase() || (
              <i className="fas fa-user" aria-hidden="true" />
            )}
          </Avatar>
          <Box>
            <Typography variant="body2" fontWeight={600}>
              Profile picture{" "}
              <Box component="span" color="text.secondary" fontWeight={400}>
                (optional)
              </Box>
            </Typography>
            <Typography variant="caption" color="text.secondary">
              PNG, JPG or WebP · up to 1 MB
            </Typography>
            <input
              ref={picker}
              type="file"
              hidden
              accept="image/png,image/jpeg,image/webp"
              onChange={selectPicture}
            />
            <Stack direction="row" spacing={1} sx={{ mt: 0.5 }}>
              <Button
                size="small"
                variant="outlined"
                disabled={busy}
                onClick={() => picker.current.click()}
              >
                {picture ? "Change" : "Choose picture"}
              </Button>
              {picture && (
                <Button
                  size="small"
                  variant="text"
                  color="inherit"
                  disabled={busy}
                  onClick={() => {
                    setPicture(null);
                    setError("");
                  }}
                >
                  Remove
                </Button>
              )}
            </Stack>
          </Box>
        </Stack>
        {error && (
          <Alert severity={created ? "warning" : "error"}>{error}</Alert>
        )}
        <Button
          type="submit"
          size="large"
          variant="contained"
          disabled={busy || !valid || !!nameError}
        >
          {busy
            ? "Saving…"
            : created
              ? picture
                ? "Retry upload"
                : "Continue"
              : "Create account"}
        </Button>
        <Button
          variant="text"
          color="inherit"
          sx={{ color: "text.secondary" }}
          disabled={busy}
          onClick={() =>
            window.location.replace(created ? "/play" : "/welcome")
          }
        >
          {created ? "Continue without picture" : "Back to sign in"}
        </Button>
      </Stack>
    </Paper>
  );
}
