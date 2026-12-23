import React, {
  lazy, Suspense, useContext, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState,
} from "react";
import {
  Alert, Button, Dialog, DialogActions, DialogContent, DialogTitle,
  MenuItem, Stack, TextField, Typography,
} from "@mui/material";
import { UserContext } from "Contexts";
import { Loading } from "components/Loading";
import { MAX_SHAPES, MAX_SPAWNS, getShapeTransform, normalizeMap, validateMap } from "shared/bounceMaps";
import { drawMap } from "./BounceRenderer";
import {
  addObject, blankMap, dragObject, editorHistory, hitObject, moveObject, shapeNames,
} from "./bounceEditor";
import { MapProperties, ShapeProperties, SpawnProperties } from "./BounceProperties";
import BounceMapFiles from "./BounceMapFiles";

const BouncePlaytest = lazy(() => import("./BouncePlaytest"));

function readDraft(key) {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return { raw };
    const { map, revision } = JSON.parse(raw);
    if (!Array.isArray(map?.shapes) || !Array.isArray(map?.spawns)) throw new Error();
    // A draft can have a temporarily invalid polygon. Bound the geometry here
    // and run full validation before allowing any test, save or lobby use.
    return { raw, revision, map: normalizeMap(map) };
  } catch {
    return { error: "Draft recovery is unavailable. Save a copy before leaving." };
  }
}

function useDraft(key, map, dirty, revision) {
  const [initial] = useState(() => readDraft(key));
  const lastWrite = useRef(initial.raw);
  const [draft, setDraft] = useState(initial.map ? initial : null);
  const [warning, setWarning] = useState(initial.error);

  function write(raw) {
    if (raw === lastWrite.current) return;
    try {
      if (localStorage.getItem(key) !== lastWrite.current) {
        setWarning("Another editor changed this draft. Save a copy before leaving.");
        return;
      }
      if (raw == null) localStorage.removeItem(key);
      else localStorage.setItem(key, raw);
      lastWrite.current = raw;
      setWarning("");
    } catch {
      setWarning("Could not save the draft in this browser. Save a copy before leaving.");
    }
  }

  useEffect(() => {
    if (!draft && !initial.error) write(dirty ? JSON.stringify({ map, revision }) : null);
  }, [draft, dirty, map, revision, initial.error]);

  useEffect(() => {
    if (!dirty || !warning) return;
    function beforeUnload(event) {
      event.preventDefault();
      event.returnValue = "";
    }
    window.addEventListener("beforeunload", beforeUnload);
    return () => window.removeEventListener("beforeunload", beforeUnload);
  }, [dirty, warning]);

  return {
    draft, warning,
    dismiss: () => setDraft(null),
    clear: () => { write(null); setDraft(null); },
  };
}

function pointerPosition(event) {
  const canvas = event.currentTarget;
  const rect = canvas.getBoundingClientRect();
  const unit = canvas.width / rect.width;
  return {
    x: (event.clientX - rect.left) * unit,
    y: (event.clientY - rect.top) * canvas.height / rect.height,
    unit,
  };
}

function EditorCanvas({ map, selection, shape, snap, zoom, dispatch, active }) {
  const canvas = useRef(null);
  const drag = useRef(null);
  const lastZoom = useRef(zoom);
  useLayoutEffect(() => {
    if (!active) {
      drag.current = null;
      return;
    }
    const element = canvas.current;
    function draw() {
      drawMap(element.getContext("2d"), map, {
        editor: true, selected: selection, grid: snap, unit: map.width / (element.clientWidth || map.width),
      });
    }
    draw();
    if (lastZoom.current !== zoom) {
      lastZoom.current = zoom;
      const viewport = element.parentElement;
      const center = shape ? getShapeTransform(shape, 0) : map.spawns[selection?.index];
      viewport.scrollLeft = element.clientWidth * ((center?.x ?? map.width / 2) / map.width) - viewport.clientWidth / 2;
      viewport.scrollTop = element.clientHeight * ((center?.y ?? map.height / 2) / map.height) - viewport.clientHeight / 2;
    }
    const observer = new ResizeObserver(draw);
    observer.observe(element);
    return () => observer.disconnect();
  }, [map, selection, snap, zoom, active]);

  function down(event) {
    if (!active || (event.button !== 0 && event.button !== 1)) return;
    const viewport = event.currentTarget.parentElement;
    const scrollable = viewport.scrollWidth > viewport.clientWidth || viewport.scrollHeight > viewport.clientHeight;
    const pan = event.button === 1 || (event.pointerType === "touch" && !event.isPrimary);
    if (pan ? !scrollable : drag.current) return;
    event.preventDefault();
    event.currentTarget.focus({ preventScroll: true });
    const point = pointerPosition(event);
    const hit = hitObject(map, shape, point, point.unit);
    // Canvas dragging owns touch input. Let empty space, a second finger or
    // the middle mouse button scroll the zoomed view without editing the map.
    if (pan || (!hit && scrollable)) {
      event.currentTarget.setPointerCapture(event.pointerId);
      drag.current = {
        pointer: event.pointerId, viewport, deselectOnClick: !pan,
        x: event.clientX, y: event.clientY, left: viewport.scrollLeft, top: viewport.scrollTop,
      };
      return;
    }
    dispatch({ type: "select", selection: hit?.selection || null });
    if (!hit) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { ...hit, point, map, pointer: event.pointerId };
  }

  function move(event) {
    const origin = drag.current;
    if (!active || origin?.pointer !== event.pointerId) return;
    if (origin.viewport) {
      const dx = event.clientX - origin.x;
      const dy = event.clientY - origin.y;
      if (!origin.moved && Math.hypot(dx, dy) < 3) return;
      origin.moved = true;
      origin.viewport.scrollLeft = origin.left - dx;
      origin.viewport.scrollTop = origin.top - dy;
      return;
    }
    const cursor = pointerPosition(event);
    if (!origin.moved && Math.hypot(cursor.x - origin.point.x, cursor.y - origin.point.y) < 2 * cursor.unit) return;
    origin.moved = true;
    dispatch({ type: "edit", map: dragObject(origin, cursor, snap), group: origin });
  }

  function end(event) {
    const origin = drag.current;
    if (origin?.pointer !== event.pointerId) return;
    drag.current = null;
    if (active && event.type === "pointerup" && origin.deselectOnClick && !origin.moved) {
      dispatch({ type: "select", selection: null });
    }
  }

  return (
    <div className="bounce-editor-viewport">
      <canvas className="bounce-editor-canvas" ref={canvas} tabIndex={0}
        aria-label="Map editor canvas" style={{ width: `${zoom}%` }}
        onPointerDown={down} onPointerMove={move} onPointerUp={end}
        onPointerCancel={end} onLostPointerCapture={end} />
    </div>
  );
}

export default function BounceMapEditor({
  initialMap, saved, active = true, draftKey, onClose, onSaved,
  onUseInLobby, canUseInLobby, applying, initialMode = "Classic", initialTeams = 0,
}) {
  const user = useContext(UserContext);
  const [clean, setClean] = useState(() => initialMap || blankMap(user.name));
  const [state, dispatch] = useReducer(editorHistory, { map: clean, selection: null, past: [], future: [] });
  const { map, selection } = state;
  const [record, setRecord] = useState(saved);
  const [files, setFiles] = useState(null);
  const [closing, setClosing] = useState(false);
  const [notice, setNotice] = useState("");
  const [snap, setSnap] = useState(10);
  const [zoom, setZoom] = useState(100);
  const [test, setTest] = useState(null);
  const dirty = map !== clean;
  const recovery = useDraft(`bounce_draft_v2:${user.id || "guest"}:${draftKey}`, map, dirty, record?.revision);
  const validation = useMemo(() => validateMap(map), [map]);
  const index = selection?.kind === "shape" ? map.shapes.findIndex((s) => s.id === selection.id) : -1;
  const shape = map.shapes[index];
  const spawn = selection?.kind === "spawn" ? map.spawns[selection.index] : null;
  const value = shape ? `shape:${shape.id}` : spawn ? `spawn:${selection.index}` : "map";
  const full = map.shapes.length >= MAX_SHAPES;
  const spawnsFull = map.spawns.length >= MAX_SPAWNS;
  const canRemove = !!shape || (spawn && map.spawns.length > 1);
  const editing = active && !test && !applying && !files && !closing && !recovery.draft;

  useEffect(() => {
    if (!active) setClosing(false);
  }, [active]);

  function edit(next, nextSelection, group) {
    setNotice("");
    dispatch({ type: "edit", map: next, selection: nextSelection, group });
  }
  function patchMap(patch, group) {
    edit({ ...map, ...patch }, undefined, group);
  }
  function patchObject(patch, group) {
    edit(moveObject(map, selection, patch), undefined, group);
  }
  function select(next) {
    dispatch({ type: "select", selection: next });
  }
  function add(type, source) {
    if (type === "spawn" ? spawnsFull : full) return;
    const next = addObject(map, type, source);
    edit(next.map, next.selection);
  }
  function remove() {
    if (!canRemove) return;
    if (shape) edit({ ...map, shapes: map.shapes.filter((item) => item !== shape) }, null);
    else edit({ ...map, spawns: map.spawns.filter((item) => item !== spawn) }, null);
  }
  function changeLayer(direction) {
    const shapes = map.shapes.slice();
    shapes.splice(index, 1);
    shapes.splice(index + direction, 0, shape);
    patchMap({ shapes });
  }
  function load(next) {
    edit(next, null);
    setFiles(null);
    setZoom(100);
  }
  function finishSave(next, item) {
    setClean(next);
    edit(next, null);
    setFiles(null);
    recovery.clear();
    if (item) {
      setRecord(item);
      onSaved?.(item);
    }
    setNotice(item ? "Map saved to your account." : "Map saved in this browser.");
  }
  function keyboard(event) {
    if (!editing || event.isComposing || event.target.isContentEditable ||
        event.target.closest("input,textarea,select,[role=combobox],[role=menu],[role=dialog]")) return;
    const key = event.key.toLowerCase();
    if (event.metaKey || event.ctrlKey) {
      if (key === "z" || key === "y") {
        dispatch({ type: key === "y" || event.shiftKey ? "redo" : "undo" });
      } else if (key === "d" && (shape || spawn)) add(shape?.type || "spawn", shape || spawn);
      else if (key === "s") setFiles("save");
      else return;
    } else if (shape || spawn) {
      if (key === "delete" || key === "backspace") remove();
      else if (key === "escape") select(null);
      else if (["arrowleft", "arrowright", "arrowup", "arrowdown"].includes(key)) {
        const step = event.shiftKey ? snap || 10 : 1;
        const axis = key === "arrowleft" || key === "arrowright" ? "x" : "y";
        const direction = key === "arrowleft" || key === "arrowup" ? -1 : 1;
        patchObject({ [axis]: (shape || spawn)[axis] + direction * step });
      } else return;
    } else return;
    event.preventDefault();
    event.stopPropagation();
  }

  if (test) {
    return (
      <Suspense fallback={<Loading small />}>
        <BouncePlaytest map={test} active={active} initialMode={initialMode} initialTeams={initialTeams} onClose={() => setTest(null)} />
      </Suspense>
    );
  }
  return (
    <div className="bounce-editor" onKeyDown={keyboard}
      onBlur={() => { if (state.group) dispatch({ type: "finishEdit" }); }}>
      <div className="bounce-editor-header">
        <Typography variant={onUseInLobby ? "h5" : "h2"}>Bounce Map Editor</Typography>
        <Stack className="bounce-file-actions" direction="row" spacing={0.75} useFlexGap flexWrap="wrap">
          <Button size="small" disabled={applying} onClick={() => dirty ? setClosing(true) : onClose()}>Close</Button>
          <Button size="small" variant="outlined" disabled={applying} onClick={() => setFiles("open")}>Open</Button>
          <Button size="small" variant="contained" disabled={applying} onClick={() => setFiles("save")}>Save and share</Button>
          {canUseInLobby && <Button size="small" variant="contained" disabled={applying || !validation.ok}
            onClick={() => onUseInLobby(validation.map, recovery.clear)}>
            {applying ? "Applying…" : "Use in lobby"}
          </Button>}
        </Stack>
      </div>
      {recovery.warning && <Alert severity="warning">{recovery.warning}</Alert>}
      {notice && !dirty && <Alert severity="success" onClose={() => setNotice("")}>{notice}</Alert>}
      {!validation.ok && <Alert severity="warning">{validation.error}</Alert>}
      <div className="bounce-editor-body" inert={applying ? "" : undefined}>
        <div className="bounce-editor-canvas-wrap">
          <div className="bounce-editor-toolbar">
            <Stack className="bounce-edit-tools" direction="row" spacing={0.75} useFlexGap flexWrap="wrap" alignItems="center">
              <Button size="small" variant="contained" color="primary" onClick={() => setTest(validation.map)} disabled={!validation.ok || applying}>
                Test map
              </Button>
              <Button size="small" variant="outlined" title="Undo (Ctrl+Z)" disabled={!state.past.length} onClick={() => dispatch({ type: "undo" })}>Undo</Button>
              <Button size="small" variant="outlined" title="Redo (Ctrl+Shift+Z)" disabled={!state.future.length} onClick={() => dispatch({ type: "redo" })}>Redo</Button>
              <TextField select size="small" label="Grid" value={snap} onChange={(e) => setSnap(e.target.value)} sx={{ minWidth: 86 }}>
                {[0, 1, 5, 10, 25, 50].map((n) => <MenuItem key={n} value={n}>{n ? `${n} px` : "Off"}</MenuItem>)}
              </TextField>
              <TextField select size="small" label="Zoom" value={zoom} onChange={(e) => setZoom(e.target.value)} sx={{ minWidth: 86 }}>
                {[100, 150, 200, 300].map((n) => <MenuItem key={n} value={n}>{n === 100 ? "Fit" : `${n}%`}</MenuItem>)}
              </TextField>
            </Stack>
          </div>
          <EditorCanvas map={map} selection={selection} shape={shape} snap={snap} zoom={zoom}
            dispatch={dispatch} active={editing} />
          <div className="bounce-editor-footer">
            <Stack className="bounce-add-tools" direction="row" spacing={0.75} useFlexGap flexWrap="wrap">
              {Object.entries(shapeNames).map(([type, label]) => (
                <Button size="small" key={type} variant="outlined" disabled={full} onClick={() => add(type)}>+ {label}</Button>
              ))}
              <Button size="small" variant="outlined" disabled={spawnsFull} onClick={() => add("spawn")}>+ Spawn</Button>
            </Stack>
            <Typography variant="caption" color="text.secondary" className="bounce-editor-status">
              {map.shapes.length}/{MAX_SHAPES} shapes · {map.spawns.length}/{MAX_SPAWNS} spawns
              {dirty && !recovery.warning && " · Draft saved"}
            </Typography>
          </div>
          <Typography variant="caption" color="text.secondary" className="bounce-editor-hint">
            Drag to move or resize. Drag empty space to pan. Arrow keys nudge 1 px (Shift uses the grid). Ctrl+D duplicates. Del removes.
          </Typography>
        </div>
        <Stack spacing={1.5} className="bounce-editor-side">
          <Stack direction="row" spacing={1} alignItems="center">
            <TextField select size="small" label="Object" value={value} fullWidth
              onChange={(event) => {
                const choice = event.target.value;
                select(choice === "map" ? null : choice.startsWith("shape:")
                  ? { kind: "shape", id: choice.slice(6) } : { kind: "spawn", index: Number(choice.slice(6)) });
              }}>
              <MenuItem value="map">Map settings</MenuItem>
              {map.spawns.map((_, i) => <MenuItem value={`spawn:${i}`} key={i}>Spawn {i + 1}</MenuItem>)}
              {map.shapes.map((item, i) => (
                <MenuItem key={item.id} value={`shape:${item.id}`}>
                  <span className="bounce-object-item">
                    <span className="bounce-object-dot" style={{ backgroundColor: item.color }} />
                    <span>{i + 1}. {shapeNames[item.type]} · {item.id}</span>
                  </span>
                </MenuItem>
              ))}
            </TextField>
            {selection && <Button size="small" onClick={() => select(null)}>Map</Button>}
          </Stack>
          {selection && (
            <Stack className="bounce-object-tools" direction="row" spacing={0.5} useFlexGap flexWrap="wrap">
              <Button size="small" variant="outlined" title="Duplicate (Ctrl+D)" disabled={shape ? full : spawnsFull}
                onClick={() => add(shape?.type || "spawn", shape || spawn)}>Duplicate</Button>
              <Button size="small" variant="outlined" title="Delete (Del)" disabled={!canRemove} color="error" onClick={remove}>Delete</Button>
              {shape && (
                <>
                  <Button size="small" variant="outlined" disabled={index === map.shapes.length - 1}
                    onClick={() => changeLayer(1)}>Layer up</Button>
                  <Button size="small" variant="outlined" disabled={index === 0}
                    onClick={() => changeLayer(-1)}>Layer down</Button>
                </>
              )}
            </Stack>
          )}
          {!selection && <MapProperties map={map} patch={patchMap} />}
          {shape && <ShapeProperties key={value} map={map} shape={shape} patch={patchObject}
            rename={(id) => edit(moveObject(map, selection, { id }), { ...selection, id })} />}
          {spawn && <SpawnProperties key={value} map={map} spawn={spawn} patch={patchObject} />}
        </Stack>
      </div>
      {files && <BounceMapFiles action={files} active={active} saved={record} map={map}
        onClose={() => setFiles(null)} onLoad={load} onSaved={finishSave} />}
      <Dialog open={active && closing} onClose={() => setClosing(false)}>
        <DialogTitle>Discard changes?</DialogTitle>
        <DialogContent>The current draft will be removed. Your saved maps will stay unchanged.</DialogContent>
        <DialogActions>
          <Button onClick={() => setClosing(false)}>Keep editing</Button>
          <Button color="error" onClick={() => { recovery.clear(); onClose(); }}>Discard</Button>
        </DialogActions>
      </Dialog>
      <Dialog open={active && !!recovery.draft}>
        <DialogTitle>Restore draft?</DialogTitle>
        <DialogContent sx={{ overflowWrap: "anywhere" }}>
          This browser has unsaved changes to “{recovery.draft?.map.name}”.
          {record && record.revision !== recovery.draft?.revision &&
            " The saved map has changed. Save the restored draft as a copy to keep both."}
        </DialogContent>
        <DialogActions>
          <Button color="error" onClick={recovery.clear}>Discard draft</Button>
          <Button variant="contained" onClick={() => {
            if (record && record.revision !== recovery.draft.revision) setRecord(null);
            load(recovery.draft.map);
            recovery.dismiss();
          }}>Restore draft</Button>
        </DialogActions>
      </Dialog>
    </div>
  );
}
