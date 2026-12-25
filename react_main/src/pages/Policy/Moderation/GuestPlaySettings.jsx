import React, { useContext, useEffect, useState } from "react";
import axios from "axios";
import { FormControlLabel, Paper, Stack, Switch, Typography } from "@mui/material";
import { UserContext } from "Contexts";
import { useErrorAlert } from "components/Alerts";

export default function GuestPlaySettings() {
  const user = useContext(UserContext);
  const canManage = Boolean(user.perms?.manageGuestSignups);
  const errorAlert = useErrorAlert();
  const [enabled, setEnabled] = useState(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!canManage) return;
    const request = new AbortController();
    axios.get("/api/mod/guestSignups", { signal: request.signal })
      .then(({ data }) => {
        if (!request.signal.aborted) setEnabled(data.enabled);
      })
      .catch((e) => {
        if (!request.signal.aborted) errorAlert(e);
      });
    return () => request.abort();
  }, [canManage, errorAlert]);

  async function changeEnabled(event, checked) {
    setSaving(true);
    try {
      const { data } = await axios.post("/api/mod/guestSignups", { enabled: checked });
      setEnabled(data.enabled);
    } catch (e) {
      errorAlert(e);
    } finally {
      setSaving(false);
    }
  }

  if (!canManage) return null;
  return (
    <Paper sx={{ p: 2 }}>
      <Stack spacing={1}>
        <Typography variant="h3">Guest Play</Typography>
        <Typography variant="body2">
          When disabled, visitors must sign in to start playing. Existing guest sessions are not affected.
        </Typography>
        <FormControlLabel
          label="Guest sign-ups enabled"
          control={<Switch checked={enabled === true} disabled={enabled === null || saving} onChange={changeEnabled} />}
        />
      </Stack>
    </Paper>
  );
}
