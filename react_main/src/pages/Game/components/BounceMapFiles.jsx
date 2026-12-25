import React, { useContext, useEffect, useMemo, useState } from "react";
import axios from "axios";
import {
  Alert, Button, Checkbox, Dialog, DialogActions, DialogContent, DialogTitle,
  FormControlLabel, MenuItem, Stack, Tab, Tabs, TextField, Typography,
} from "@mui/material";
import { UserContext } from "Contexts";
import { useIsPhoneDevice } from "hooks/useIsPhoneDevice";
import BounceMapBrowser, { BounceMapRow, mapError } from "components/BounceMapBrowser";
import { decodeMapCode, encodeMapCode, validateMap } from "shared/bounceMaps";
import { blankMap } from "./bounceEditor";

// Keep the original key and object format so pre-library browser saves open.
const STORAGE_KEY = "bounce_saved_maps_v1";

function readLocal() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    const items = JSON.parse(raw || "[]");
    if (!Array.isArray(items)) throw new Error();
    return { raw, items };
  } catch {
    return { error: "Cannot read the maps in this browser. Check browser storage or use a map code." };
  }
}

export default function BounceMapFiles({ action, active, map, saved, onClose, onLoad, onSaved }) {
  const user = useContext(UserContext);
  const isPhone = useIsPhoneDevice();
  const saving = action === "save";
  const [tab, setTab] = useState(saving && !user.loggedIn ? "browser" : "account");
  const [local, setLocal] = useState(readLocal);
  const [index, setIndex] = useState("");
  const [name, setName] = useState(map.name);
  const [author, setAuthor] = useState(map.author);
  const [listed, setListed] = useState(saved?.listed || false);
  const [code, setCode] = useState("");
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const [confirm, setConfirm] = useState(null);
  const validation = useMemo(() => {
    if (!saving) return null;
    return validateMap({ ...map, name, author: tab === "account" ? user.name : author });
  }, [saving, map, name, author, user.name, tab]);
  const encoded = validation?.ok ? encodeMapCode(validation.map) : "";
  const selected = useMemo(() => index === "" ? null : validateMap(local.items[index]), [local, index]);
  const imported = useMemo(() => code ? decodeMapCode(code) : null, [code]);

  useEffect(() => {
    if (!active) setConfirm(null);
  }, [active]);

  function changeTab(_, value) {
    setError("");
    setNotice("");
    setTab(value);
  }

  function replace(next) {
    setConfirm({
      title: "Replace the current map?", button: "Replace",
      detail: `Open “${next.name}” in this editor. You can undo this change.${saved ? " Updating your account map will overwrite its contents." : ""}`,
      accept: () => onLoad(next),
    });
  }

  function updateLocal(items) {
    try {
      if (localStorage.getItem(STORAGE_KEY) !== local.raw) {
        setIndex("");
        setLocal(readLocal());
        setError("The saved maps changed in another tab. Check the list and try again.");
        return false;
      }
      const raw = JSON.stringify(items);
      localStorage.setItem(STORAGE_KEY, raw);
      setIndex("");
      setLocal({ raw, items });
      setError("");
      return true;
    } catch {
      setError("Could not write browser storage. Free some space or copy a map code.");
      return false;
    }
  }

  function saveLocal() {
    const next = validation.map;
    const existing = local.items.findIndex((item) => item?.name === next.name && item?.author === next.author);
    const write = () => {
      if (updateLocal([next, ...local.items.filter((_, i) => i !== existing)])) onSaved(next);
    };
    if (existing === -1) write();
    else setConfirm({
      title: "Overwrite browser save?", button: "Overwrite",
      detail: `Replace the saved copy of “${next.name}” by ${next.author} on this device?`, accept: write,
    });
  }

  function deleteLocal() {
    setConfirm({
      title: "Delete browser save?", button: "Delete",
      detail: `Remove “${local.items[index]?.name || "this map"}” from this browser?`,
      accept: () => {
        if (updateLocal(local.items.filter((_, i) => i !== index))) setNotice("Browser save deleted.");
      },
    });
  }

  async function saveAccount(copy) {
    if (!active || pending || !validation.ok) return;
    setPending(true);
    setError("");
    try {
      const { data } = await axios.post("/api/bounceMap/create", {
        code: encoded,
        listed: copy ? false : listed,
        ...(saved && !copy ? { id: saved.id, revision: saved.revision } : {}),
      });
      onSaved(validation.map, data);
    } catch (error) {
      setError(mapError(error, "Unable to save this map. Your changes are still here."));
    } finally {
      setPending(false);
    }
  }

  async function copyCode() {
    try {
      await navigator.clipboard.writeText(encoded);
      setNotice("Map code copied.");
    } catch {
      setNotice("Select and copy the map code above.");
    }
  }

  return (
    <>
      <Dialog open={active} fullScreen={isPhone} maxWidth="sm" fullWidth onClose={() => !pending && onClose()}>
        <DialogTitle>{saving ? "Save and share" : "Open map"}</DialogTitle>
        <DialogContent dividers>
          <Stack spacing={2}>
            <Tabs variant="fullWidth" className="bounce-storage-tabs" aria-label="Map storage"
              value={tab} onChange={changeTab}>
              {(!saving || user.loggedIn) &&
                <Tab value="account" disabled={pending} label={saving ? "Account" : "Library"} />}
              <Tab value="browser" disabled={pending} label="Browser" />
              <Tab value="code" disabled={pending} label="Map code" />
            </Tabs>
            {saving && (
              <>
                <TextField size="small" label="Map name" value={name} disabled={pending} inputProps={{ maxLength: 40 }}
                  onChange={(e) => { setName(e.target.value); setNotice(""); }} />
                {tab !== "account" && <TextField size="small" label="Author" value={author} inputProps={{ maxLength: 40 }}
                  onChange={(e) => { setAuthor(e.target.value); setNotice(""); }} />}
                {!validation.ok && <Alert severity="error">{validation.error}</Alert>}
              </>
            )}
            {tab === "account" && (saving ? (
              <>
                <FormControlLabel disabled={pending} label="List publicly in Community"
                  control={<Checkbox checked={listed} onChange={(e) => setListed(e.target.checked)} />} />
                <Typography variant="body2">
                  Saved as {user.name}. {listed
                    ? "Anyone can view, copy and host this map."
                    : "Only you can find this map in the library. Using it in a game shares the layout with that lobby."}
                </Typography>
              </>
            ) : (
              <BounceMapBrowser active={active} onSelect={(entry) => replace(entry.map)} actionLabel="Open" />
            ))}
            {tab === "browser" && (local.error ? (
              <Alert severity="error">{local.error}</Alert>
            ) : saving ? (
              <Typography variant="body2">This copy is stored only in this browser on this device.</Typography>
            ) : local.items.length ? (
              <>
                <TextField select size="small" label="Saved maps" value={index}
                  onChange={(e) => { setIndex(e.target.value); setNotice(""); }}>
                  {local.items.map((item, i) => (
                    <MenuItem key={i} value={i}>
                      {typeof item?.name === "string" ? item.name : "Unreadable map"}
                      {typeof item?.author === "string" && ` by ${item.author}`}
                    </MenuItem>
                  ))}
                </TextField>
                {selected?.ok && <BounceMapRow entry={selected} compact />}
                {selected?.error && <Alert severity="error">{selected.error}</Alert>}
              </>
            ) : <Typography variant="body2">No maps saved in this browser.</Typography>)}
            {tab === "code" && (saving ? (
              encoded && <TextField label="Shareable map code" value={encoded} multiline rows={4}
                InputProps={{ readOnly: true }} onFocus={(e) => e.target.select()} />
            ) : (
              <>
                <TextField label="Import map code" placeholder="Paste a BNC1: code or Bounce map JSON"
                  value={code} multiline rows={4} onChange={(e) => setCode(e.target.value)} />
                {imported?.error && <Alert severity="error">{imported.error}</Alert>}
                {imported?.ok && <BounceMapRow entry={imported} compact />}
              </>
            ))}
            {notice && <Alert severity="info">{notice}</Alert>}
            {error && <Alert severity="error">{error}</Alert>}
          </Stack>
        </DialogContent>
        <DialogActions sx={{ flexWrap: "wrap", gap: 0.5 }} disableSpacing>
          <Button disabled={pending} onClick={onClose}>{saving && tab === "code" ? "Close" : "Cancel"}</Button>
          {!saving && tab === "account" && <Button onClick={() => replace(blankMap(user.name))}>New map</Button>}
          {saving && tab === "account" && (
            <>
              {saved && <Button disabled={pending || !encoded} onClick={() => saveAccount(true)}>Save private copy</Button>}
              <Button disabled={pending || !encoded} variant="contained" onClick={() => saveAccount(false)}>
                {pending ? "Saving…" : saved ? "Update map" : "Save to account"}
              </Button>
            </>
          )}
          {tab === "browser" && (saving ? (
            <Button variant="contained" disabled={!!local.error || !encoded} onClick={saveLocal}>Save to browser</Button>
          ) : (
            <>
              <Button color="error" disabled={index === ""} onClick={deleteLocal}>Delete</Button>
              <Button variant="contained" disabled={!selected?.ok} onClick={() => replace(selected.map)}>Load map</Button>
            </>
          ))}
          {tab === "code" && (saving ? (
            <Button variant="contained" disabled={!encoded} onClick={copyCode}>Copy code</Button>
          ) : (
            <Button variant="contained" disabled={!imported?.ok} onClick={() => replace(imported.map)}>Import</Button>
          ))}
        </DialogActions>
      </Dialog>
      <Dialog open={active && !!confirm} onClose={() => setConfirm(null)}>
        <DialogTitle>{confirm?.title}</DialogTitle>
        <DialogContent sx={{ overflowWrap: "anywhere" }}>{confirm?.detail}</DialogContent>
        <DialogActions>
          <Button onClick={() => setConfirm(null)}>Cancel</Button>
          <Button color="error" onClick={() => {
            if (!active || !confirm) return;
            setConfirm(null);
            confirm.accept();
          }}>{confirm?.button}</Button>
        </DialogActions>
      </Dialog>
    </>
  );
}
