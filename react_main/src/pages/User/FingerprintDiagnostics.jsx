import React, { useEffect, useState } from "react";
import axios from "axios";
import {
  Alert, Box, Button, Chip, CircularProgress, Dialog, DialogActions,
  DialogContent, DialogTitle, Divider, IconButton, Paper, Stack, Tooltip, Typography,
  useMediaQuery, useTheme,
} from "@mui/material";

const labels = {
  allowed: "Allowed", restricted: "Restricted", "blocked-ip": "Blocked by IP",
  "blocked-account": "Blocked (account ban)",
  "blocked-fingerprint": "Blocked by fingerprint", "not-run": "Not run",
  "no-match": "No match", "exempt-match": "Match (exempt)", block: "Full match",
  restrict: "Partial match", match: "Match", present: "Present", absent: "Absent",
  invalid: "Invalid", verified: "Verified", mismatch: "Hash mismatch", unsupported: "Unsupported",
  "ip-reputation": "IP reputation", "shared-ip": "Shared IP", "shared-email": "Shared email",
  fingerprint: "Fingerprint match", whitelisted: "Cleared by staff", armored: "Plot Armor",
};
const display = (value) => labels[value] ?? value ?? "—";
const fields = {
  stable: [["platform", "Platform"], ["hardwareConcurrency", "Logical cores"], ["screenSize", "Screen size"], ["fonts", "Fonts"], ["navigatorKeyCount", "Navigator key count"], ["canvasDigest", "Canvas digest"], ["webgl", "WebGL"]],
  unstable: [["userAgent", "User agent"], ["timeZone", "Time zone"], ["timezoneOffset", "UTC offset (minutes)"], ["language", "Language"], ["languages", "Languages"]],
};

function Details({ values, rows }) {
  return <Box component="dl" sx={{ m: 0, mt: 1, display: "grid", gridTemplateColumns: "minmax(105px, 1fr) 2fr", gap: 0.75 }}>
    {rows.map(([key, label]) => {
      const value = values?.[key];
      return <React.Fragment key={key}>
        <Typography component="dt" variant="body2" color="text.secondary">{label}</Typography>
        <Typography component="dd" variant="body2" sx={{ m: 0, overflowWrap: "anywhere" }}>
          {Array.isArray(value) ? value.join(", ") || "None" : value && typeof value === "object" ? JSON.stringify(value) : display(value)}
        </Typography>
      </React.Fragment>;
    })}
  </Box>;
}

function Timeline({ rows, showComponents }) {
  return <Stack spacing={1.5}>
    {rows.map((row, index) => <Paper key={`${row.at}:${index}`} variant="outlined" sx={{ p: 2 }}>
      <Stack direction="row" justifyContent="space-between" alignItems="center" spacing={1}>
        <Box>
          <Typography variant="subtitle2">{row.source === "signup" ? "Signup" : "Login"}</Typography>
          <Typography component="time" dateTime={row.at} variant="caption" color="text.secondary">
            {new Date(row.at).toLocaleString(undefined, { timeZone: "UTC", dateStyle: "medium", timeStyle: "medium" })} UTC
          </Typography>
        </Box>
        {row.outcome && <Chip size="small" variant="outlined" label={display(row.outcome)} color={row.outcome === "allowed" ? "success" : "warning"} />}
      </Stack>
      <Details values={{ ...row, ...row.checks }} rows={[
        ["signal", "Fingerprint received"], ["componentStatus", "Components"],
        ...(row.checks ? [["fingerprint", "Fingerprint check"], ["ip", "IP check"], ...(row.checks.fingerprintExempt ? [["exemption", "Fingerprint exemption"]] : []), ...(row.checks.review ? [["review", "Review"]] : []), ...(row.outcome === "restricted" ? [["restriction", "Restriction reason"]] : [])] : []),
      ].map(([key, label]) => key === "exemption" ? ["fingerprintExempt", label] : [key, label])} />
      {showComponents && (row.components ? <>
        <Divider sx={{ my: 1.5 }} />
        <Typography variant="subtitle2">Stable components</Typography>
        <Details values={row.components.stable} rows={fields.stable} />
        <Typography variant="subtitle2" sx={{ mt: 1.5 }}>Unstable components</Typography>
        <Details values={row.components.unstable} rows={fields.unstable} />
      </> : <Typography variant="caption" color="text.secondary" sx={{ display: "block", mt: 1 }}>No component values captured for this event.</Typography>)}
    </Paper>)}
  </Stack>;
}

function DiagnosticDialog({ userId, close }) {
  const theme = useTheme();
  const fullScreen = useMediaQuery(theme.breakpoints.down("sm"));
  const [rows, setRows] = useState(null);
  const [showComponents, setShowComponents] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [request, setRequest] = useState({ components: false });

  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    axios.get("/api/mod/fingerprintDiagnostics", {
      params: { userId, ...(request.components ? { components: "true" } : {}) },
      signal: controller.signal,
    }).then(({ data }) => {
      if (!Array.isArray(data)) throw new Error("Invalid diagnostics response");
      if (!active) return;
      setRows(data);
      setShowComponents(request.components);
    }).catch((err) => {
      if (active) setError(err.response?.status === 403 ? "You don’t have permission to view these diagnostics." : "Could not load fingerprint diagnostics.");
    }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; controller.abort(); };
  }, [userId, request]);

  function load(components) {
    if (!components) {
      setRows((old) => old?.map(({ components: _, ...row }) => row) ?? null);
      setShowComponents(false);
    }
    setError("");
    setLoading(true);
    setRequest({ components });
  }

  return <Dialog open onClose={close} fullWidth maxWidth="sm" fullScreen={fullScreen} scroll="paper" aria-labelledby="fingerprint-diagnostics-title">
    <DialogTitle id="fingerprint-diagnostics-title">Fingerprint Diagnostics</DialogTitle>
    <DialogContent dividers sx={{ minHeight: 180 }}>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
        Account {userId} · Up to 20 events from the last seven days. Values are client-reported, not proof of identity.
      </Typography>
      {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
      {loading && <Stack direction="row" alignItems="center" spacing={1} sx={{ mb: 2 }} role="status"><CircularProgress size={18} /><Typography variant="body2">Loading diagnostics…</Typography></Stack>}
      {rows?.length ? <Timeline rows={rows} showComponents={showComponents} /> : !loading && !error && <Alert severity="info">No recent diagnostics. Collection may be disabled or the records may have expired.</Alert>}
    </DialogContent>
    <DialogActions sx={{ px: 3, py: 1.5, flexWrap: "wrap" }}>
      {error && <Button disabled={loading} onClick={() => load(request.components)}>Retry</Button>}
      {rows?.some((row) => row.componentStatus === "verified") && <Button disabled={loading} onClick={() => load(!showComponents)}>
        {showComponents ? "Hide components" : "Show components (audited)"}
      </Button>}
      <Button onClick={close}>Close</Button>
    </DialogActions>
  </Dialog>;
}

export default function FingerprintDiagnostics({ userId }) {
  const [open, setOpen] = useState(false);
  return <>
    <Tooltip title="Fingerprint diagnostics">
      <IconButton size="small" aria-label="View fingerprint diagnostics" onClick={() => setOpen(true)}>
        <i className="fas fa-fingerprint" aria-hidden="true" />
      </IconButton>
    </Tooltip>
    {open && <DiagnosticDialog userId={userId} close={() => setOpen(false)} />}
  </>;
}
