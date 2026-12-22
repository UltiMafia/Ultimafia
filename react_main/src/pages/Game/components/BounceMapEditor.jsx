import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Button,
  Checkbox,
  FormControlLabel,
  MenuItem,
  Stack,
  TextField,
  Typography,
} from "@mui/material";
import {
  DEFAULT_MAPS,
  encodeMapCode,
  decodeMapCode,
  normalizeMap,
} from "shared/bounceMaps";
import { getShapeTransform } from "shared/bounceMaps";
import { drawMap } from "./BounceRenderer";

const STORAGE_KEY = "bounce_saved_maps_v1";

function cloneMap(map) {
  return JSON.parse(JSON.stringify(map));
}

function blankMap() {
  return normalizeMap({
    name: "My Bounce Map",
    author: "Anonymous",
    description: "",
    width: 1200,
    height: 800,
    gravity: 380,
    spawns: [
      { x: 420, y: 480 },
      { x: 780, y: 480 },
    ],
    shapes: [
      {
        id: "floor",
        type: "rect",
        x: 600,
        y: 620,
        width: 760,
        height: 34,
        bounce: 0.3,
        friction: 0.5,
        color: "#5c7cfa",
      },
      {
        id: "left-wall",
        type: "rect",
        x: 140,
        y: 430,
        width: 28,
        height: 380,
        bounce: 0.4,
        friction: 0.5,
        color: "#868e96",
      },
      {
        id: "right-wall",
        type: "rect",
        x: 1060,
        y: 430,
        width: 28,
        height: 380,
        bounce: 0.4,
        friction: 0.5,
        color: "#868e96",
      },
    ],
  });
}

function loadSavedMaps() {
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) || "[]");
    if (!Array.isArray(raw)) return [];
    return raw.map((entry) => normalizeMap(entry));
  } catch (e) {
    return [];
  }
}

function pointInPolygon(x, y, points) {
  let inside = false;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const [xi, yi] = points[i];
    const [xj, yj] = points[j];
    if (
      ((yi > y) !== (yj > y)) &&
      x < ((xj - xi) * (y - yi)) / (yj - yi || 1e-9) + xi
    ) {
      inside = !inside;
    }
  }
  return inside;
}

function hitShape(shape, px, py, time = 0) {
  const tf = getShapeTransform(shape, time);
  const cos = Math.cos(-tf.angle);
  const sin = Math.sin(-tf.angle);
  const dx = px - tf.x;
  const dy = py - tf.y;
  const lx = dx * cos - dy * sin;
  const ly = dx * sin + dy * cos;
  if (shape.type === "rect") {
    return (
      Math.abs(lx) <= shape.width / 2 + 6 &&
      Math.abs(ly) <= shape.height / 2 + 6
    );
  }
  if (shape.type === "circle") {
    return Math.hypot(lx, ly) <= shape.radius + 6;
  }
  if (shape.type === "poly") {
    return pointInPolygon(lx, ly, shape.points);
  }
  return false;
}

function round(value, digits = 2) {
  const factor = 10 ** digits;
  return Math.round(Number(value) * factor) / factor;
}

export default function BounceMapEditor({
  initialMap,
  canUseInLobby,
  onUseInLobby,
  onClose,
  hostName,
}) {
  const [map, setMap] = useState(() => cloneMap(initialMap || blankMap()));
  const [selection, setSelection] = useState(null);
  const [savedMaps, setSavedMaps] = useState(loadSavedMaps);
  const [loadDefaultId, setLoadDefaultId] = useState("");
  const [loadSavedIndex, setLoadSavedIndex] = useState("");
  const [importCodeInput, setImportCodeInput] = useState("");
  const [shareCode, setShareCode] = useState("");
  const [status, setStatus] = useState("");
  const [snap, setSnap] = useState(10);
  const canvasRef = useRef(null);
  const mapRef = useRef(map);
  const dragRef = useRef(null);
  const shapeCounter = useRef(1);
  mapRef.current = map;

  const selectedShape = useMemo(() => {
    if (!selection || selection.kind !== "shape") return null;
    return map.shapes.find((shape) => shape.id === selection.id) || null;
  }, [map, selection]);
  const selectedSpawn =
    selection && selection.kind === "spawn"
      ? map.spawns[selection.index] || null
      : null;

  const redraw = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    drawMap(ctx, map, { time: 0, editor: true, selected: selection });
  }, [map, selection]);

  useEffect(() => {
    redraw();
  }, [redraw]);

  useEffect(() => {
    if (!initialMap) return;
    // Keep the editor's current draft unless it is still the untouched blank
    // map, so opening the lobby map reflects the host's selected map.
    setMap((current) => {
      if (current && current.name === "My Bounce Map") {
        return cloneMap(initialMap);
      }
      return current;
    });
  }, [initialMap]);

  useEffect(() => {
    function onKeyDown(event) {
      const tag = event.target?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      if ((event.key === "Delete" || event.key === "Backspace") && selection) {
        event.preventDefault();
        deleteSelected();
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  });

  function updateMap(updater) {
    setMap((current) => {
      let next = typeof updater === "function" ? updater(current) : updater;
      // Editing geometry or spawns invalidates the exact decoded bonk map;
      // unchanged bundled maps keep their native map for identical physics.
      const geometryChanged =
        next &&
        current &&
        (next.shapes !== current.shapes ||
          next.spawns !== current.spawns ||
          next.width !== current.width ||
          next.height !== current.height);
      if (geometryChanged && next.nativeMap) {
        const { nativeMap: _nativeMap, ...withoutNative } = next;
        next = withoutNative;
      }
      return next;
    });
  }

  function patchMap(patch) {
    updateMap((current) => ({ ...current, ...patch }));
  }

  function updateShape(id, patch) {
    updateMap((current) => ({
      ...current,
      shapes: current.shapes.map((shape) => {
        if (shape.id !== id) return shape;
        const next = { ...shape, ...patch };
        if (
          shape.pivot &&
          shape.pivot.x === shape.x &&
          shape.pivot.y === shape.y &&
          (patch.x !== undefined || patch.y !== undefined)
        ) {
          next.pivot = { x: next.x, y: next.y };
        }
        return next;
      }),
    }));
  }

  function updateSpawn(index, patch) {
    updateMap((current) => ({
      ...current,
      spawns: current.spawns.map((spawn, i) =>
        i === index ? { ...spawn, ...patch } : spawn
      ),
    }));
  }

  function newShapeId(prefix) {
    shapeCounter.current += 1;
    return `${prefix}-${Date.now().toString(36)}-${shapeCounter.current}`;
  }

  function addShape(type) {
    const id = newShapeId(type);
    const base = {
      id,
      type,
      x: 600,
      y: 360,
      angle: 0,
      bounce: 0.4,
      friction: 0.5,
      death: false,
      grapple: true,
      color: type === "circle" ? "#f08c00" : "#5c7cfa",
    };
    let shape;
    if (type === "rect") {
      shape = { ...base, width: 260, height: 28 };
    } else if (type === "circle") {
      shape = { ...base, radius: 60 };
    } else {
      shape = {
        ...base,
        points: [
          [-80, 60],
          [0, -70],
          [80, 60],
        ],
      };
    }
    updateMap((current) => ({ ...current, shapes: [...current.shapes, shape] }));
    setSelection({ kind: "shape", id });
  }

  function addSpawn() {
    if (map.spawns.length >= 16) {
      setStatus("Maps support up to 16 spawn points.");
      return;
    }
    const index = map.spawns.length;
    updateMap((current) => ({
      ...current,
      spawns: [
        ...current.spawns,
        { x: 600 + (index % 2 ? 70 : -70), y: 300 + index * 12 },
      ],
    }));
    setSelection({ kind: "spawn", index });
  }

  function deleteSelected() {
    if (!selection) return;
    if (selection.kind === "shape") {
      updateMap((current) => ({
        ...current,
        shapes: current.shapes.filter((shape) => shape.id !== selection.id),
      }));
      setSelection(null);
    } else if (selection.kind === "spawn") {
      if (map.spawns.length <= 1) {
        setStatus("A map needs at least one spawn point.");
        return;
      }
      updateMap((current) => ({
        ...current,
        spawns: current.spawns.filter((_, i) => i !== selection.index),
      }));
      setSelection(null);
    }
  }

  function duplicateSelected() {
    if (!selectedShape) return;
    const copy = {
      ...cloneMap(selectedShape),
      id: newShapeId(selectedShape.type),
      x: selectedShape.x + 40,
      y: selectedShape.y - 40,
    };
    updateMap((current) => ({ ...current, shapes: [...current.shapes, copy] }));
    setSelection({ kind: "shape", id: copy.id });
  }

  function moveLayer(direction) {
    if (!selectedShape) return;
    updateMap((current) => {
      const index = current.shapes.findIndex((s) => s.id === selectedShape.id);
      if (index === -1) return current;
      const nextIndex = index + direction;
      if (nextIndex < 0 || nextIndex >= current.shapes.length) return current;
      const shapes = [...current.shapes];
      const [item] = shapes.splice(index, 1);
      shapes.splice(nextIndex, 0, item);
      return { ...current, shapes };
    });
  }

  function eventPoint(event) {
    const canvas = canvasRef.current;
    const rect = canvas.getBoundingClientRect();
    const current = mapRef.current;
    return {
      x: ((event.clientX - rect.left) / rect.width) * current.width,
      y: ((event.clientY - rect.top) / rect.height) * current.height,
    };
  }

  function onPointerDown(event) {
    if (event.button !== undefined && event.button !== 0) return;
    event.preventDefault();
    const point = eventPoint(event);
    const current = mapRef.current;

    let spawnIndex = -1;
    let bestSpawnDist = 22;
    current.spawns.forEach((spawn, index) => {
      const dist = Math.hypot(spawn.x - point.x, spawn.y - point.y);
      if (dist < bestSpawnDist) {
        bestSpawnDist = dist;
        spawnIndex = index;
      }
    });

    if (spawnIndex !== -1) {
      setSelection({ kind: "spawn", index: spawnIndex });
      dragRef.current = {
        kind: "spawn",
        index: spawnIndex,
        offsetX: current.spawns[spawnIndex].x - point.x,
        offsetY: current.spawns[spawnIndex].y - point.y,
      };
      event.currentTarget.setPointerCapture?.(event.pointerId);
      return;
    }

    let hit = null;
    for (let i = current.shapes.length - 1; i >= 0; i--) {
      if (hitShape(current.shapes[i], point.x, point.y, 0)) {
        hit = current.shapes[i];
        break;
      }
    }
    if (hit) {
      setSelection({ kind: "shape", id: hit.id });
      dragRef.current = {
        kind: "shape",
        id: hit.id,
        offsetX: hit.x - point.x,
        offsetY: hit.y - point.y,
      };
      event.currentTarget.setPointerCapture?.(event.pointerId);
    } else {
      setSelection(null);
      dragRef.current = null;
    }
  }

  function onPointerMove(event) {
    if (!dragRef.current) return;
    const point = eventPoint(event);
    const drag = dragRef.current;
    const step = snap > 0 ? snap : 1;
    const snapValue = (value) => Math.round(value / step) * step;

    if (drag.kind === "spawn") {
      const x = Math.max(10, Math.min(mapRef.current.width - 10, snapValue(point.x + drag.offsetX)));
      const y = Math.max(10, Math.min(mapRef.current.height - 10, snapValue(point.y + drag.offsetY)));
      updateSpawn(drag.index, { x, y });
    } else {
      const x = Math.max(-200, Math.min(mapRef.current.width + 200, snapValue(point.x + drag.offsetX)));
      const y = Math.max(-200, Math.min(mapRef.current.height + 200, snapValue(point.y + drag.offsetY)));
      updateShape(drag.id, { x, y });
    }
  }

  function onPointerUp(event) {
    dragRef.current = null;
    event.currentTarget.releasePointerCapture?.(event.pointerId);
  }

  function doImportCode() {
    const result = decodeMapCode(importCodeInput);
    if (!result.ok) {
      setStatus(result.error || "Could not read map code.");
      return;
    }
    setMap(result.map);
    setSelection(null);
    setStatus(`Loaded ${result.map.name} by ${result.map.author}.`);
  }

  function copyCode() {
    const code = encodeMapCode(map);
    setShareCode(code);
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard
        .writeText(code)
        .then(() => setStatus("Map code copied to clipboard."))
        .catch(() => setStatus("Map code generated below — copy it manually."));
    } else {
      setStatus("Map code generated below — copy it manually.");
    }
  }

  function saveMap() {
    const normalized = normalizeMap(map);
    if (!normalized.name) {
      setStatus("Give your map a name before saving.");
      return;
    }
    setMap(normalized);
    setSavedMaps((prev) => {
      const next = prev.filter(
        (entry) =>
          !(
            entry.name === normalized.name &&
            entry.author === normalized.author
          )
      );
      next.unshift(normalized);
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
      } catch (e) {
        setStatus("Browser storage is full; could not save.");
      }
      return next;
    });
    setStatus(`Saved "${normalized.name}" in this browser.`);
  }

  function loadSaved() {
    if (loadSavedIndex === "") return;
    const saved = savedMaps[Number(loadSavedIndex)];
    if (!saved) return;
    setMap(cloneMap(saved));
    setSelection(null);
    setStatus(`Loaded "${saved.name}" from browser storage.`);
  }

  function loadDefault() {
    const builtin = DEFAULT_MAPS.find((m) => m.id === loadDefaultId);
    if (!builtin) return;
    setMap(normalizeMap(builtin));
    setSelection(null);
    setStatus(`Loaded default map "${builtin.name}" by ${builtin.author}.`);
  }

  function deleteSaved() {
    if (loadSavedIndex === "") return;
    const index = Number(loadSavedIndex);
    const target = savedMaps[index];
    const next = savedMaps.filter((_, i) => i !== index);
    setSavedMaps(next);
    setLoadSavedIndex("");
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch (e) {
      // ignore quota errors
    }
    setStatus(`Deleted saved map "${target?.name || ""}".`);
  }

  function useInLobby() {
    if (!canUseInLobby) return;
    const result = decodeMapCode(encodeMapCode(map));
    if (!result.ok) {
      setStatus(result.error || "Fix the map before using it.");
      return;
    }
    onUseInLobby?.(result.map);
    setStatus("Sent map to the lobby.");
  }

  const moving = selectedShape?.moving;
  const updateMoving = (patch) => {
    if (!selectedShape) return;
    if (patch.axis === "none") {
      updateMap((currentMap) => ({
        ...currentMap,
        shapes: currentMap.shapes.map((shape) => {
          if (shape.id !== selectedShape.id) return shape;
          const { moving: _moving, ...rest } = shape;
          return rest;
        }),
      }));
      return;
    }
    const current = selectedShape.moving || {
      axis: "x",
      amplitude: 100,
      period: 6,
      phase: 0,
    };
    updateShape(selectedShape.id, { moving: { ...current, ...patch } });
  };

  return (
    <div className="bounce-editor">
      <div className="bounce-editor-header">
        <Typography variant="h5">Bounce Map Editor</Typography>
        <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
          <Button variant="contained" size="small" onClick={useInLobby} disabled={!canUseInLobby}>
            Use in lobby
          </Button>
          <Button variant="outlined" size="small" onClick={onClose}>
            Close editor
          </Button>
        </Stack>
      </div>
      <Typography variant="body2" className="bounce-editor-hint">
        Click a platform or spawn to select it, drag to move, and use the
        properties panel to edit it. Host can send the map to the lobby.
      </Typography>

      <div className="bounce-editor-body">
        <div className="bounce-editor-canvas-wrap">
          <canvas
            ref={canvasRef}
            className="bounce-editor-canvas"
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={onPointerUp}
          />
          <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap className="bounce-editor-tools">
            <Button size="small" variant="outlined" onClick={() => addShape("rect")}>
              + Rectangle
            </Button>
            <Button size="small" variant="outlined" onClick={() => addShape("circle")}>
              + Circle
            </Button>
            <Button size="small" variant="outlined" onClick={() => addShape("poly")}>
              + Polygon
            </Button>
            <Button size="small" variant="outlined" onClick={addSpawn}>
              + Spawn
            </Button>
            <Button size="small" color="error" variant="outlined" onClick={deleteSelected} disabled={!selection}>
              Delete
            </Button>
            <Button size="small" variant="outlined" onClick={duplicateSelected} disabled={!selectedShape}>
              Duplicate
            </Button>
            <Button size="small" variant="outlined" onClick={() => moveLayer(1)} disabled={!selectedShape}>
              Layer up
            </Button>
            <Button size="small" variant="outlined" onClick={() => moveLayer(-1)} disabled={!selectedShape}>
              Layer down
            </Button>
            <TextField
              select
              size="small"
              label="Snap"
              value={snap}
              onChange={(e) => setSnap(Number(e.target.value))}
              sx={{ minWidth: 92 }}
            >
              <MenuItem value={1}>1 px</MenuItem>
              <MenuItem value={5}>5 px</MenuItem>
              <MenuItem value={10}>10 px</MenuItem>
              <MenuItem value={25}>25 px</MenuItem>
            </TextField>
          </Stack>
        </div>

        <div className="bounce-editor-side">
          <Typography variant="subtitle1">Map</Typography>
          <Stack spacing={1}>
            <TextField
              size="small"
              label="Map Name"
              value={map.name}
              onChange={(e) => patchMap({ name: e.target.value })}
            />
            <TextField
              size="small"
              label="Author"
              value={map.author}
              onChange={(e) => patchMap({ author: e.target.value })}
            />
            <Stack direction="row" spacing={1}>
              <TextField
                size="small"
                type="number"
                label="Width"
                value={map.width}
                onChange={(e) => patchMap({ width: Math.max(480, Math.min(2400, Number(e.target.value) || 1200)) })}
              />
              <TextField
                size="small"
                type="number"
                label="Height"
                value={map.height}
                onChange={(e) => patchMap({ height: Math.max(360, Math.min(1600, Number(e.target.value) || 800)) })}
              />
            </Stack>
            <TextField
              size="small"
              type="number"
              label="Gravity"
              value={map.gravity}
              onChange={(e) => patchMap({ gravity: Math.max(0, Math.min(900, Number(e.target.value) || 0)) })}
            />
          </Stack>

          <Typography variant="subtitle1" sx={{ mt: 1.5 }}>
            Properties
          </Typography>
          {!selection && (
            <Typography variant="body2" color="text.secondary">
              Nothing selected. Click a platform or spawn point on the canvas.
            </Typography>
          )}
          {selectedSpawn && (
            <Stack spacing={1}>
              <Typography variant="body2">
                Spawn #{selection.index + 1}
              </Typography>
              <Stack direction="row" spacing={1}>
                <TextField
                  size="small"
                  type="number"
                  label="X"
                  value={round(selectedSpawn.x)}
                  onChange={(e) => updateSpawn(selection.index, { x: Number(e.target.value) || 0 })}
                />
                <TextField
                  size="small"
                  type="number"
                  label="Y"
                  value={round(selectedSpawn.y)}
                  onChange={(e) => updateSpawn(selection.index, { y: Number(e.target.value) || 0 })}
                />
              </Stack>
            </Stack>
          )}
          {selectedShape && (
            <Stack spacing={1}>
              <Stack direction="row" spacing={1}>
                <TextField
                  size="small"
                  label="ID"
                  value={selectedShape.id}
                  onChange={(e) => updateShape(selectedShape.id, { id: e.target.value })}
                />
                <TextField
                  size="small"
                  select
                  label="Type"
                  value={selectedShape.type}
                  onChange={(e) => {
                    const type = e.target.value;
                    const patch = { type };
                    if (type === "rect") {
                      patch.width = selectedShape.width || 220;
                      patch.height = selectedShape.height || 28;
                    } else if (type === "circle") {
                      patch.radius = selectedShape.radius || 60;
                    } else {
                      patch.points = selectedShape.points || [
                        [-80, 60],
                        [0, -70],
                        [80, 60],
                      ];
                    }
                    updateShape(selectedShape.id, patch);
                  }}
                >
                  <MenuItem value="rect">Rectangle</MenuItem>
                  <MenuItem value="circle">Circle</MenuItem>
                  <MenuItem value="poly">Polygon</MenuItem>
                </TextField>
              </Stack>
              <Stack direction="row" spacing={1}>
                <TextField
                  size="small"
                  type="number"
                  label="X"
                  value={round(selectedShape.x)}
                  onChange={(e) => updateShape(selectedShape.id, { x: Number(e.target.value) || 0 })}
                />
                <TextField
                  size="small"
                  type="number"
                  label="Y"
                  value={round(selectedShape.y)}
                  onChange={(e) => updateShape(selectedShape.id, { y: Number(e.target.value) || 0 })}
                />
              </Stack>
              {selectedShape.type === "rect" && (
                <Stack direction="row" spacing={1}>
                  <TextField
                    size="small"
                    type="number"
                    label="Width"
                    value={round(selectedShape.width)}
                    onChange={(e) => updateShape(selectedShape.id, { width: Math.max(8, Number(e.target.value) || 8) })}
                  />
                  <TextField
                    size="small"
                    type="number"
                    label="Height"
                    value={round(selectedShape.height)}
                    onChange={(e) => updateShape(selectedShape.id, { height: Math.max(8, Number(e.target.value) || 8) })}
                  />
                </Stack>
              )}
              {selectedShape.type === "circle" && (
                <TextField
                  size="small"
                  type="number"
                  label="Radius"
                  value={round(selectedShape.radius)}
                  onChange={(e) => updateShape(selectedShape.id, { radius: Math.max(8, Number(e.target.value) || 8) })}
                />
              )}
              <Stack direction="row" spacing={1}>
                <TextField
                  size="small"
                  type="number"
                  label="Angle (rad)"
                  inputProps={{ step: 0.05 }}
                  value={round(selectedShape.angle || 0, 3)}
                  onChange={(e) => updateShape(selectedShape.id, { angle: Number(e.target.value) || 0 })}
                />
                <TextField
                  size="small"
                  type="number"
                  label="Bounce"
                  inputProps={{ step: 0.05, min: 0, max: 1 }}
                  value={round(selectedShape.bounce ?? 0.4)}
                  onChange={(e) => updateShape(selectedShape.id, { bounce: Math.max(0, Math.min(1, Number(e.target.value) || 0)) })}
                />
              </Stack>
              <Stack direction="row" spacing={1}>
                <TextField
                  size="small"
                  type="number"
                  label="Friction"
                  inputProps={{ step: 0.05, min: 0, max: 1 }}
                  value={round(selectedShape.friction ?? 0.4)}
                  onChange={(e) => updateShape(selectedShape.id, { friction: Math.max(0, Math.min(1, Number(e.target.value) || 0)) })}
                />
                <TextField
                  size="small"
                  type="color"
                  label="Color"
                  value={selectedShape.color || "#5c7cfa"}
                  onChange={(e) => updateShape(selectedShape.id, { color: e.target.value })}
                />
              </Stack>
              <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
                <FormControlLabel
                  control={
                    <Checkbox
                      checked={!!selectedShape.death}
                      onChange={(e) => updateShape(selectedShape.id, { death: e.target.checked })}
                    />
                  }
                  label="Hazard (kills on touch)"
                />
                <FormControlLabel
                  control={
                    <Checkbox
                      checked={selectedShape.grapple !== false}
                      onChange={(e) => updateShape(selectedShape.id, { grapple: e.target.checked })}
                    />
                  }
                  label="Grapple-able"
                />
              </Stack>
              <TextField
                size="small"
                select
                label="Moving"
                value={moving?.axis || "none"}
                onChange={(e) => updateMoving({ axis: e.target.value })}
              >
                <MenuItem value="none">Stationary</MenuItem>
                <MenuItem value="x">Slide X</MenuItem>
                <MenuItem value="y">Slide Y</MenuItem>
                <MenuItem value="rotate">Rotate</MenuItem>
              </TextField>
              {moving && (
                <Stack spacing={1}>
                  <Stack direction="row" spacing={1}>
                    <TextField
                      size="small"
                      type="number"
                      label={moving.axis === "rotate" ? "Amplitude (rad)" : "Amplitude (px)"}
                      inputProps={{ step: moving.axis === "rotate" ? 0.1 : 10 }}
                      value={round(moving.amplitude ?? 80, moving.axis === "rotate" ? 2 : 1)}
                      onChange={(e) => updateMoving({ amplitude: Number(e.target.value) || 0 })}
                    />
                    <TextField
                      size="small"
                      type="number"
                      label="Period (s)"
                      inputProps={{ step: 0.5, min: 0.5 }}
                      value={round(moving.period ?? 6)}
                      onChange={(e) => updateMoving({ period: Math.max(0.5, Number(e.target.value) || 0.5) })}
                    />
                  </Stack>
                  <TextField
                    size="small"
                    type="number"
                    label="Phase"
                    inputProps={{ step: 0.1 }}
                    value={round(moving.phase ?? 0)}
                    onChange={(e) => updateMoving({ phase: Number(e.target.value) || 0 })}
                  />
                </Stack>
              )}
            </Stack>
          )}

          <Typography variant="subtitle1" sx={{ mt: 1.5 }}>
            Save &amp; share
          </Typography>
          <Stack spacing={1}>
            <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
              <Button size="small" variant="contained" onClick={saveMap}>
                Save to browser
              </Button>
              <Button size="small" variant="outlined" onClick={copyCode}>
                Generate map code
              </Button>
            </Stack>
            <Stack direction="row" spacing={1}>
              <TextField
                size="small"
                select
                label="Saved maps"
                value={loadSavedIndex}
                onChange={(e) => setLoadSavedIndex(e.target.value)}
                sx={{ flex: 1 }}
              >
                {savedMaps.length === 0 && (
                  <MenuItem value="">No saved maps</MenuItem>
                )}
                {savedMaps.map((saved, index) => (
                  <MenuItem key={`${saved.name}-${index}`} value={index}>
                    {saved.name} — {saved.author}
                  </MenuItem>
                ))}
              </TextField>
              <Button size="small" variant="outlined" onClick={loadSaved} disabled={loadSavedIndex === ""}>
                Load
              </Button>
              <Button size="small" color="error" variant="outlined" onClick={deleteSaved} disabled={loadSavedIndex === ""}>
                Delete
              </Button>
            </Stack>
            <Stack direction="row" spacing={1}>
              <TextField
                size="small"
                select
                label="Bundled maps"
                value={loadDefaultId}
                onChange={(e) => setLoadDefaultId(e.target.value)}
                sx={{ flex: 1 }}
              >
                {DEFAULT_MAPS.map((builtin) => (
                  <MenuItem key={builtin.id} value={builtin.id}>
                    {builtin.name} — {builtin.author}
                  </MenuItem>
                ))}
              </TextField>
              <Button size="small" variant="outlined" onClick={loadDefault} disabled={!loadDefaultId}>
                Load
              </Button>
            </Stack>
            <Stack direction="row" spacing={1}>
              <TextField
                size="small"
                label="Import map code"
                value={importCodeInput}
                onChange={(e) => setImportCodeInput(e.target.value)}
                sx={{ flex: 1 }}
              />
              <Button size="small" variant="outlined" onClick={doImportCode}>
                Import
              </Button>
            </Stack>
            {shareCode && (
              <TextField
                size="small"
                multiline
                minRows={2}
                maxRows={4}
                label="Shareable map code"
                value={shareCode}
                InputProps={{ readOnly: true }}
                onFocus={(e) => e.target.select()}
              />
            )}
            {status && (
              <Typography variant="body2" className="bounce-editor-status">
                {status}
              </Typography>
            )}
          </Stack>
        </div>
      </div>
    </div>
  );
}
