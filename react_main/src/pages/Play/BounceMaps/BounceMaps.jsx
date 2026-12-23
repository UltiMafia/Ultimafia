import React, { useContext, useEffect, useMemo, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import axios from "axios";
import {
  Alert, Button, Dialog, DialogActions, DialogContent, DialogTitle,
  IconButton, Paper, Stack, TextField, Tooltip, Typography,
} from "@mui/material";
import UiIcon from "components/ui/UiIcon";
import { UserContext } from "Contexts";
import { useViewActive, useViewNavigate } from "hooks/useViewActivity";
import { Loading } from "components/Loading";
import BounceMapBrowser, {
  BounceMapRow, mapError, useBounceMap, useBounceMapRatings,
} from "components/BounceMapBrowser";
import { filterProfanity } from "components/Basic";

export default function BounceMaps() {
  const user = useContext(UserContext);
  const active = useViewActive();
  const navigate = useViewNavigate();
  const location = useLocation();
  const params = new URLSearchParams(location.search);
  const id = params.get("map");
  const { entry, error, retry, loading } = useBounceMap(id);
  const ratings = useBounceMapRatings(useMemo(() => (id ? [id] : []), [id]), active);
  const ratedEntry = entry && ratings[entry.id] ? { ...entry, ...ratings[entry.id] } : entry;
  const [refresh, setRefresh] = useState(0);
  const [deleting, setDeleting] = useState(null);
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState("");
  const [share, setShare] = useState("");
  const [notice, setNotice] = useState("");

  useEffect(() => {
    if (active) document.title = "Bounce Maps | UltiMafia";
    setDeleting(null);
    setShare("");
    setNotice("");
  }, [active, location.key]);

  async function remove() {
    if (!active || !deleting || pending) return;
    setPending(true);
    setFailure("");
    try {
      await axios.post("/api/bounceMap/delete", { id: deleting.id, revision: deleting.revision });
      setDeleting(null);
      if (id) navigate("/play/bounceMaps?scope=mine", { replace: true });
      else {
        setNotice("Map deleted.");
        setRefresh((value) => value + 1);
      }
    } catch (error) {
      setFailure(mapError(error, "Could not delete the map. Try again."));
    } finally {
      setPending(false);
    }
  }

  async function copyLink(mapId) {
    const url = `${window.location.origin}/play/bounceMaps?map=${encodeURIComponent(mapId)}`;
    setShare("");
    setNotice("");
    try {
      await navigator.clipboard.writeText(url);
      setNotice("Map link copied.");
    } catch {
      setShare(url);
    }
  }

  function actions(item) {
    const owned = user.loggedIn && item.creator?.id === user.id;
    const mapId = encodeURIComponent(item.id);
    return (
      <>
        {user.loggedIn && (
          <Button component={Link} size="small" variant="outlined" to={`/play/host?game=Bounce&map=${mapId}`}>
            Host
          </Button>
        )}
        {owned && (
          <Button component={Link} size="small" to={`/play/createBounceMap?edit=${mapId}`}>Edit</Button>
        )}
        <Button component={Link} size="small" to={`/play/createBounceMap?copy=${mapId}`}>
          {item.bundled ? "Use template" : "Make a copy"}
        </Button>
        {(item.listed || item.bundled) && (
          <Tooltip title="Copy link">
            <IconButton size="small" aria-label="Copy link" onClick={() => copyLink(item.id)}>
              <UiIcon name="link" size={20} />
            </IconButton>
          </Tooltip>
        )}
        {owned && (
          <Button size="small" color="error" disabled={pending}
            onClick={() => { setFailure(""); setDeleting(item); }}>Delete</Button>
        )}
      </>
    );
  }

  return (
    <Paper className="bounce-map-page" sx={{ p: { xs: 2, sm: 2.5 } }}>
      <Stack spacing={2}>
      <div className="bounce-editor-header">
        <Typography variant="h2">Bounce Maps</Typography>
        <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap">
          {id && <Button component={Link} to="/play/bounceMaps">All maps</Button>}
          <Button component={Link} variant="contained" to="/play/createBounceMap">Create map</Button>
        </Stack>
      </div>
      {notice && <Alert severity="success" onClose={() => setNotice("")}>{notice}</Alert>}
      {id ? (
        loading ? <Loading extraSmall /> : error ? (
          <Alert severity="error" action={retry && <Button onClick={retry}>Retry</Button>}>{error}</Alert>
        ) : ratedEntry ? (
          <BounceMapRow entry={ratedEntry}>{actions(ratedEntry)}</BounceMapRow>
        ) : <Alert severity="error">Unknown map.</Alert>
      ) : (
        <BounceMapBrowser active={active} refresh={refresh} renderActions={actions}
          initialScope={user.loggedIn && params.get("scope") === "mine" ? "mine" : "bundled"} />
      )}
      <Dialog open={active && !!deleting} onClose={() => !pending && setDeleting(null)}>
        <DialogTitle>Delete map?</DialogTitle>
        <DialogContent>
          <Typography sx={{ overflowWrap: "anywhere" }}>
            “{filterProfanity(deleting?.map.name, user.settings)}” will be deleted from your account.
            Existing games will keep their copies.
          </Typography>
          {failure && <Alert severity="error">{failure}</Alert>}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setDeleting(null)} disabled={pending}>Cancel</Button>
          <Button color="error" onClick={remove} disabled={pending}>
            {pending ? "Deleting…" : "Delete map"}
          </Button>
        </DialogActions>
      </Dialog>
      <Dialog open={active && !!share} onClose={() => setShare("")} fullWidth>
        <DialogTitle>Copy map link</DialogTitle>
        <DialogContent>
          <TextField fullWidth autoFocus margin="dense" label="Link" value={share}
            InputProps={{ readOnly: true }} onFocus={(event) => event.target.select()} />
        </DialogContent>
        <DialogActions><Button onClick={() => setShare("")}>Close</Button></DialogActions>
      </Dialog>
      </Stack>
    </Paper>
  );
}
