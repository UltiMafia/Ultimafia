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
import { welcomeUrlFor } from "utils/authReturn";

export default function GuestLimitDialog({ open, onClose, redirectTo }) {
  return (
    <Dialog open={open} onClose={onClose} maxWidth="xs" fullWidth>
      <DialogTitle sx={{ px: 2, pt: 2, pb: 0.5, fontSize: "1.15rem" }}>
        You've played 20 games
      </DialogTitle>
      <DialogContent sx={{ px: 2, pb: 1 }}>
        <DialogContentText variant="body2">
          Create an account to keep playing. Your guest name, stats and game
          history carry over.
        </DialogContentText>
      </DialogContent>
      <DialogActions sx={{ px: 2, pb: 2, pt: 0 }}>
        <Button onClick={onClose} color="inherit">
          Not now
        </Button>
        <Button
          component={Link}
          to={welcomeUrlFor(redirectTo, { signup: true })}
          onClick={onClose}
          variant="contained"
        >
          Create account
        </Button>
      </DialogActions>
    </Dialog>
  );
}
