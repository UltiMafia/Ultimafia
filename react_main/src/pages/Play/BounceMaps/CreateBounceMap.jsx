import React, { useContext, useEffect, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { Alert, Button, Paper, Stack } from "@mui/material";
import { UserContext } from "Contexts";
import { useViewActive, useViewNavigate } from "hooks/useViewActivity";
import { Loading } from "components/Loading";
import { useBounceMap } from "components/BounceMapBrowser";
import BounceMapEditor from "pages/Game/components/BounceMapEditor";

export default function CreateBounceMap() {
  const location = useLocation();
  const user = useContext(UserContext);
  const params = new URLSearchParams(location.search);
  const edit = params.get("edit");
  const copy = params.get("copy");
  const source = edit || copy;
  return <MapSource key={`${user.id}:${edit}:${copy}`} source={source} edit={edit} />;
}

function MapSource({ source, edit }) {
  const active = useViewActive();
  const navigate = useViewNavigate();
  const user = useContext(UserContext);
  // Freeze the version being edited. Returning from a retained game must
  // neither reset the draft nor silently advance its revision.
  const [initial, setInitial] = useState(null);
  const { entry, error, retry } = useBounceMap(initial ? null : source);
  useEffect(() => {
    if (entry) setInitial(entry);
  }, [entry]);
  useEffect(() => {
    if (active) document.title = "Bounce Map Editor | UltiMafia";
  }, [active]);

  const unauthorized = initial && edit && (!user.loggedIn || initial.creator?.id !== user.id);
  if (error || unauthorized || source === "custom") {
    return (
      <Paper className="bounce-map-page" sx={{ p: { xs: 2, sm: 2.5 } }}>
        <Stack spacing={1}>
          <Alert severity="error" action={retry && <Button onClick={retry}>Retry</Button>}>
            {error || "Choose one of your saved maps to edit."}
          </Alert>
          <Button component={Link} to="/play/bounceMaps">All maps</Button>
        </Stack>
      </Paper>
    );
  }
  if (source && !initial) {
    return (
      <Paper className="bounce-map-page" sx={{ p: { xs: 2, sm: 2.5 } }}>
        <Loading small />
      </Paper>
    );
  }
  const initialMap = !initial || edit ? initial?.map : {
    ...initial.map, id: undefined, name: `${initial.map.name.slice(0, 33)} (copy)`,
    author: user.name || "Anonymous",
  };
  return (
    <Paper className="bounce-map-page" sx={{ p: { xs: 2, sm: 2.5 } }}>
      <BounceMapEditor initialMap={initialMap} saved={edit ? initial : null} active={active}
        draftKey={edit || (source ? `copy-${source}` : "new")}
        onClose={() => navigate(edit ? "/play/bounceMaps?scope=mine" : "/play/bounceMaps")}
        onSaved={(item) => navigate(`/play/bounceMaps?map=${item.id}`, { replace: true })} />
    </Paper>
  );
}
