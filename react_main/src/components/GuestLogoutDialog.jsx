import React from "react";
import { Link } from "react-router-dom";
import {
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogContentText,
  DialogTitle,
} from "@mui/material";

// A guest account only exists through its browser session: logging out deletes
// every session for it and there is no way to sign back in. Signing up upgrades
// the guest document in place (same id, rating, stats and game history), so
// point the user at that instead of only warning them.
export default function GuestLogoutDialog({
  open,
  name,
  busy = false,
  onClose,
  onConfirm,
}) {
  return (
    <Dialog
      open={open}
      onClose={busy ? undefined : onClose}
      maxWidth="xs"
      fullWidth
    >
      <DialogTitle>Save your guest account?</DialogTitle>
      <DialogContent>
        <DialogContentText>
          You’re playing as a guest{name ? ` (${name})` : ""}. If you log out
          now, you’ll lose this account forever — you won’t be able to sign
          back in, and its stats and progress can’t be recovered.
        </DialogContentText>
        <DialogContentText sx={{ mt: 1.5 }}>
          Signing up upgrades this guest account to a full account and keeps
          your name, stats, and game history.
        </DialogContentText>
      </DialogContent>
      <DialogActions
        sx={{
          px: 3,
          pb: 2,
          gap: 1,
          flexWrap: "wrap",
          "& > :not(:first-of-type)": { ml: 0 },
        }}
      >
        <Button onClick={onClose} disabled={busy} sx={{ mr: "auto" }}>
          Cancel
        </Button>
        <Button onClick={onConfirm} color="error" disabled={busy}>
          {busy ? "Logging out…" : "Log out anyway"}
        </Button>
        <Button
          component={Link}
          to="/welcome"
          onClick={onClose}
          variant="contained"
          size="large"
        >
          Sign up &amp; keep my account
        </Button>
      </DialogActions>
    </Dialog>
  );
}
