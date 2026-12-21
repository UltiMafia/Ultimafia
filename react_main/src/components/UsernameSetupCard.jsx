import React, { useRef } from "react";
import {
  Alert,
  Box,
  Button,
  Paper,
  Stack,
  Typography,
} from "@mui/material";
import UsernameField from "./UsernameField";
import { Avatar } from "../pages/User/UserWidgets";
import banner from "../images/welcome_page/banner.webp";

// Shared "Choose your username" card used by the sign-up flow (SignupProfile)
// and the guest entry flow (GuestNamePicker): banner, username field with
// shared rules, optional profile picture and primary/secondary actions.
export default function UsernameSetupCard({
  title = "Choose your username",
  description,
  name,
  onNameChange,
  nameError,
  onNameBlur,
  nameDisabled = false,
  autoFocus = false,
  picture,
  onSelectPicture,
  onRemovePicture,
  onPictureError,
  pictureDisabled = false,
  error,
  errorSeverity = "error",
  busy = false,
  busyLabel = "Saving…",
  submitLabel,
  submitDisabled = false,
  onSubmit,
  secondaryLabel,
  onSecondary,
  secondaryDisabled = false,
}) {
  const picker = useRef(null);
  const playerName = String(name || "").trim();

  function selectPicture(event) {
    const file = event.target.files[0];
    event.target.value = "";
    if (!file) return;
    if (
      !["image/png", "image/jpeg", "image/webp"].includes(file.type) ||
      file.size > 1024 * 1024
    ) {
      if (onPictureError) onPictureError("Choose a PNG, JPG or WebP image up to 1 MB.");
      return;
    }
    if (onPictureError) onPictureError("");
    if (onSelectPicture) {
      onSelectPicture({ file, url: URL.createObjectURL(file) });
    }
  }

  return (
    <Paper
      component="form"
      onSubmit={onSubmit}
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
          {title}
        </Typography>
        {description && (
          <Typography variant="body2" color="text.secondary">
            {description}
          </Typography>
        )}
        <UsernameField
          value={name}
          disabled={nameDisabled || busy}
          autoFocus={autoFocus}
          onChange={onNameChange}
          error={nameError}
          onBlur={onNameBlur}
        />
        <Stack direction="row" spacing={2} alignItems="center">
          {picture ? (
            <Box
              component="img"
              src={picture.url}
              alt="Profile picture preview"
              onError={() => {
                if (onRemovePicture) onRemovePicture();
                if (onPictureError) {
                  onPictureError("That image couldn’t be opened. Choose another picture.");
                }
              }}
              sx={{ width: 60, height: 60, borderRadius: "50%", objectFit: "cover" }}
            />
          ) : (
            <Avatar name={playerName} mediumlarge />
          )}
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
                disabled={pictureDisabled || busy}
                onClick={() => picker.current.click()}
              >
                {picture ? "Change" : "Choose picture"}
              </Button>
              {picture && (
                <Button
                  size="small"
                  variant="text"
                  color="inherit"
                  disabled={pictureDisabled || busy}
                  onClick={() => {
                    if (onRemovePicture) onRemovePicture();
                    if (onPictureError) onPictureError("");
                  }}
                >
                  Remove
                </Button>
              )}
            </Stack>
          </Box>
        </Stack>
        {error && <Alert severity={errorSeverity}>{error}</Alert>}
        <Button
          type="submit"
          size="large"
          variant="contained"
          disabled={busy || submitDisabled}
        >
          {busy ? busyLabel : submitLabel}
        </Button>
        {secondaryLabel && (
          <Button
            variant="text"
            color="inherit"
            sx={{ color: "text.secondary" }}
            disabled={busy || secondaryDisabled}
            onClick={onSecondary}
          >
            {secondaryLabel}
          </Button>
        )}
      </Stack>
    </Paper>
  );
}
