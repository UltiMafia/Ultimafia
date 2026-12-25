import React, { useContext, useEffect, useMemo, useRef, useState } from "react";
import axios from "axios";
import {
  Alert, Box, Button, Dialog, DialogActions, DialogContent, DialogTitle, Divider,
  InputAdornment, Stack, Tab, Tabs, TextField, Typography,
} from "@mui/material";
import { UserContext } from "Contexts";
import { useViewActive } from "hooks/useViewActivity";
import { useIsPhoneDevice } from "hooks/useIsPhoneDevice";
import { LatestRequest } from "lib/latestRequest";
import { DEFAULT_MAPS, BOUNCE_MAP_PAGE_SIZE, decodeMapCode, isSavedMapId } from "shared/bounceMaps";
import { drawMap } from "pages/Game/components/BounceRenderer";
import { VoteWidget } from "./VoteWidget";
import { filterProfanity } from "./Basic";
import { Loading } from "./Loading";
import { PageNav } from "./Nav";
import UiIcon from "./ui/UiIcon";
import { paginateMaps } from "./bounceMapPagination";
import "css/gameBounce.css";

const bundled = DEFAULT_MAPS.map((map) => ({ id: map.id, map, bundled: true }));

export function mapError(error, fallback) {
  const message = error?.response?.data;
  return typeof message === "string" && message.length <= 200 ? message : fallback;
}

function readEntry(entry) {
  const result = decodeMapCode(entry.code);
  if (!result.ok) throw new Error(result.error);
  return { ...entry, map: { ...result.map, author: entry.creator?.name || result.map.author } };
}

export function useBounceMap(id) {
  const user = useContext(UserContext);
  const active = useViewActive();
  const template = bundled.find((entry) => entry.id === id);
  const [response, setResponse] = useState(null);
  const [reload, setReload] = useState(0);
  const request = useRef(new LatestRequest());

  useEffect(() => {
    if (!active || !isSavedMapId(id)) return;
    const current = request.current;
    const { signal, isCurrent } = current.begin();
    const key = { id, userId: user.id };
    setResponse(null);
    axios.get(`/api/bounceMap/${encodeURIComponent(id)}`, { signal })
      .then(({ data }) => {
        if (isCurrent()) setResponse({ ...key, entry: readEntry(data) });
      })
      .catch((error) => {
        if (isCurrent()) setResponse({ ...key, error: mapError(error, "Unable to load this map.") });
      });
    return () => current.invalidate();
  }, [active, id, user.id, reload]);

  if (template) return { entry: template };
  if (!id || id === "custom") return {};
  if (!isSavedMapId(id)) return { error: "Unknown map." };
  if (response?.id !== id || response.userId !== user.id) return { loading: true };
  return { ...response, retry: () => setReload((value) => value + 1) };
}

function Preview({ map }) {
  const ref = useRef(null);
  useEffect(() => {
    drawMap(ref.current.getContext("2d"), map, { showSpawns: true });
  }, [map]);
  return <canvas className="bounce-map-preview" aria-label="Map preview" ref={ref} />;
}

export function useBounceMapRatings(ids, active = true) {
  const [ratings, setRatings] = useState({});
  const key = ids.filter(Boolean).join(",");
  useEffect(() => {
    if (!active || !key) {
      setRatings({});
      return undefined;
    }
    let cancelled = false;
    const request = new LatestRequest();
    const { signal, isCurrent } = request.begin();
    axios.get("/api/bounceMap/ratings", { params: { ids: key }, signal })
      .then(({ data }) => {
        if (!cancelled && isCurrent()) setRatings(data || {});
      })
      .catch(() => {
        if (!cancelled && isCurrent()) setRatings({});
      });
    return () => {
      cancelled = true;
      request.invalidate();
    };
  }, [active, key]);
  return ratings;
}

export function BounceMapRow({ entry, children, compact = false }) {
  const user = useContext(UserContext);
  const { map } = entry;
  const mapId = entry.id || map.id;
  const [vote, setVote] = useState({ vote: entry.vote ?? 0, voteCount: entry.voteCount ?? 0 });
  useEffect(() => {
    setVote({ vote: entry.vote ?? 0, voteCount: entry.voteCount ?? 0 });
  }, [mapId, entry.vote, entry.voteCount]);
  const words = (value) => filterProfanity(value, user.settings);
  return (
    <div className={`bounce-map-row${compact ? " bounce-map-compact" : ""}${mapId ? " bounce-map-row-votable" : ""}`}>
      {mapId && (
        <div className="bounce-map-vote">
          <VoteWidget
            item={{ id: mapId, vote: vote.vote, voteCount: vote.voteCount }}
            itemHolder={null}
            setItemHolder={setVote}
            itemType="bounceMap"
          />
        </div>
      )}
      <Preview map={map} />
      <div className="bounce-map-details">
        <Typography variant="subtitle1" component="div" fontWeight="bold">
          {words(map.name)}
        </Typography>
        <Typography variant="body2" color="text.secondary">
          By {words(map.author)} · {map.spawns.length} {map.spawns.length === 1 ? "spawn" : "spawns"}
          {entry.creator && (entry.listed ? " · Public" : " · Private")}
        </Typography>
        {!compact && map.description && (
          <Typography variant="body2">{words(map.description)}</Typography>
        )}
      </div>
      <Stack className="bounce-map-actions" direction="row" spacing={0.5} useFlexGap flexWrap="wrap">
        {children}
      </Stack>
    </div>
  );
}

// The directory, editor, lobby and host picker all show the same records.
export default function BounceMapBrowser({
  active = true, initialScope = "bundled", renderActions, onSelect,
  disabled, actionLabel = "Select", refresh = 0,
}) {
  const user = useContext(UserContext);
  const [scope, setScope] = useState(initialScope);
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);
  const [result, setResult] = useState(null);
  const [reload, setReload] = useState(0);
  const request = useRef(new LatestRequest());
  const filter = useMemo(() => ({ scope, q: query.trim(), page }), [scope, query, page]);

  useEffect(() => {
    if (!active || scope === "bundled") return;
    const current = request.current;
    const { signal, isCurrent } = current.begin();
    setResult(null);
    const timer = window.setTimeout(() => {
      axios.get("/api/bounceMap/list", { params: filter, signal })
        .then(({ data }) => {
          if (!isCurrent()) return;
          setResult({ ...data, filter, userId: user.id, maps: data.maps.map(readEntry) });
          if (data.page !== filter.page) setPage(data.page);
        })
        .catch((error) => {
          if (isCurrent()) setResult({ filter, userId: user.id, error: mapError(error, "Unable to load maps.") });
        });
    }, filter.q ? 220 : 0);
    return () => {
      window.clearTimeout(timer);
      current.invalidate();
    };
  }, [active, filter, scope, reload, refresh, user.id]);

  const search = filter.q.toLowerCase();
  const rawData = useMemo(() => {
    if (scope === "bundled") {
      const matches = bundled.filter(({ map }) =>
        [map.name, map.author, map.description].some((text) => text.toLowerCase().includes(search)));
      return paginateMaps(matches, page, BOUNCE_MAP_PAGE_SIZE);
    }
    return result?.filter === filter && result.userId === user.id ? result : null;
  }, [scope, search, result, filter, user.id, page]);
  const visibleIds = useMemo(() => (rawData?.maps || []).map((entry) => entry.id), [rawData]);
  const ratings = useBounceMapRatings(visibleIds, active);
  const data = useMemo(() => {
    if (!rawData) return null;
    return {
      ...rawData,
      maps: (rawData.maps || []).map((entry) => (
        ratings[entry.id] ? { ...entry, ...ratings[entry.id] } : entry
      )),
    };
  }, [rawData, ratings]);

  return (
    <Stack className="bounce-map-browser" spacing={1.5}>
      <div className="bounce-map-filter">
        <Tabs variant="scrollable" scrollButtons="auto" aria-label="Map lists" value={scope}
          onChange={(_, next) => {
            setScope(next);
            setQuery("");
            setPage(1);
          }}>
          <Tab value="bundled" label="Bundled" />
          <Tab value="public" label="Community" />
          {user.loggedIn && <Tab value="mine" label="Yours" />}
        </Tabs>
        <TextField
          size="small" value={query} placeholder="Search maps"
          onChange={(event) => {
            setQuery(event.target.value);
            setPage(1);
          }}
          inputProps={{ "aria-label": "Search maps", maxLength: 80 }}
          InputProps={{
            startAdornment: <InputAdornment position="start"><UiIcon name="search" size={18} /></InputAdornment>,
          }}
        />
      </div>
      {!data ? <Loading extraSmall /> : data.error ? (
        <Alert severity="error" action={<Button onClick={() => setReload(reload + 1)}>Retry</Button>}>
          {data.error}
        </Alert>
      ) : (
        <>
          {scope === "mine" && !search && (
            <Typography variant="body2" color="text.secondary">
              {data.total} of {data.limit} maps saved
            </Typography>
          )}
          {!data.maps.length && (
            <Typography variant="body2">
              {search ? "No maps match this search." : scope === "mine"
                ? "You haven’t saved any maps yet." : "No public maps yet."}
            </Typography>
          )}
          <Stack divider={<Divider />}>
            {data.maps.map((entry) => (
              <BounceMapRow key={entry.id} entry={entry} compact={!!onSelect}>
                {onSelect ? (
                  <Button size="small" variant="outlined" disabled={disabled}
                    onClick={() => onSelect(entry)}>{actionLabel}</Button>
                ) : renderActions(entry)}
              </BounceMapRow>
            ))}
          </Stack>
          {data.pages > 1 && (
            <Box sx={{ display: "flex", justifyContent: "center", pt: 1 }}>
              <PageNav page={data.page} maxPage={data.pages} onNav={setPage} />
            </Box>
          )}
        </>
      )}
    </Stack>
  );
}

export function BounceMapPicker({ value, code, disabled, onChange }) {
  const [open, setOpen] = useState(false);
  const active = useViewActive();
  const isPhone = useIsPhoneDevice();
  // Keep the exact revision previewed by the host. Choosing the same map
  // again after an edit replaces both its preview and its revision.
  const { entry, loading, error, retry } = useBounceMap(value.map ? null : value.id);
  useEffect(() => {
    if (entry?.revision) onChange(entry);
  }, [entry]);
  const custom = useMemo(() => value.id === "custom" && code ? decodeMapCode(code) : null, [value.id, code]);
  const selected = custom?.ok ? custom : value.map ? value : entry;
  const change = (next) => {
    setOpen(false);
    onChange(next);
  };
  const choose = <Button variant="outlined" size="small" disabled={disabled}
    onClick={() => setOpen(true)}>Choose map</Button>;

  return (
    <Stack spacing={0.5}>
      <Typography variant="caption" color="text.secondary">Map</Typography>
      {selected ? (
        <BounceMapRow entry={selected} compact>{choose}</BounceMapRow>
      ) : (
        <>
          {loading && <Loading extraSmall />}
          {(error || custom?.error) && (
            <Alert severity="warning" action={retry && <Button onClick={retry}>Retry</Button>}>
              {error || custom.error}
            </Alert>
          )}
          {choose}
        </>
      )}
      <Dialog open={active && open} fullWidth fullScreen={isPhone} onClose={() => setOpen(false)}>
        <DialogTitle>Choose map</DialogTitle>
        <DialogContent dividers>
          <BounceMapBrowser onSelect={change} active={active && open} />
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setOpen(false)}>Cancel</Button>
          <Button onClick={() => change({ id: "custom" })}>Use map code</Button>
        </DialogActions>
      </Dialog>
    </Stack>
  );
}
