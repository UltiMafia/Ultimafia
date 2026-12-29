import React, { useState } from "react";
import { Link } from "react-router-dom";
import { Box, Button, IconButton, Typography } from "@mui/material";
import partyHost from "images/roles/village/party-host-vivid.png";
import UiIcon from "components/ui/UiIcon";

export default function WrappedLobbyBanner({ userId, year }) {
  const storageKey = `wrapped:dismissed:${userId}:${year}`;
  const [dismissed, setDismissed] = useState(() => {
    try {
      return localStorage.getItem(storageKey) === "1";
    } catch {
      return false;
    }
  });

  function dismiss() {
    setDismissed(true);
    try {
      localStorage.setItem(storageKey, "1");
    } catch {
      // Still dismiss for this visit if storage is blocked.
    }
  }

  if (dismissed) return null;
  return (
    <Box
      component="aside"
      aria-label="UltiMafia Wrapped"
      sx={{
        display: "flex", alignItems: "center", gap: 1.5, p: 1.5,
        bgcolor: "#ff583c", color: "#19151c", borderRadius: 1,
      }}
    >
      <Box component="img" src={partyHost} alt="" sx={{ width: { xs: 45, sm: 60 }, imageRendering: "pixelated" }} />
      <Box sx={{ flex: 1, display: "flex", alignItems: "center", flexWrap: "wrap", gap: 1 }}>
        <Box sx={{ flex: "1 1 250px" }}>
          <Typography component="strong" sx={{ fontWeight: 800, color: "inherit" }}>
            Your {year} UltiMafia Wrapped is here!
          </Typography>
          <Typography variant="body2" color="inherit">
            See your wins, your regulars and who said your name the most.
          </Typography>
        </Box>
        <Button component={Link} to="/user/wrapped" size="small" variant="contained"
          endIcon={<UiIcon name="angle-right" size={16} />}
          sx={{ bgcolor: "#19151c", color: "#fff0cf", textTransform: "none", "&:hover": { bgcolor: "#352e39" } }}>
          View my Wrapped
        </Button>
      </Box>
      <IconButton aria-label="Dismiss Wrapped banner" color="inherit" onClick={dismiss} sx={{ alignSelf: "flex-start" }}>
        <UiIcon name="times" size={18} />
      </IconButton>
    </Box>
  );
}
