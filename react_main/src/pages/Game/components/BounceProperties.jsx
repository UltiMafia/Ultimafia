import React, { useState } from "react";
import {
  Button, Checkbox, Divider, FormControlLabel, MenuItem, Stack, TextField, Typography,
} from "@mui/material";
import { MAX_VERTICES, mapPpm } from "shared/bounceMaps";
import {
  clamp, motionOf, motionSettings, round, shapeGeometry, shapeNames, splitVertex,
} from "./bounceEditor";

const BONK_SHAPE_SWATCHES = [
  "#89c04d", "#58b173", "#cff0a1", "#cdb380",
  "#c93c3e", "#5a1b1c", "#4386f7", "#e67e22",
  "#262626", "#f8fafc",
];

const BONK_BG_SWATCHES = [
  "#2c3e50", "#3b536b", "#38101c", "#1c2128", "#e8eff2",
];

function Section({ title, children }) {
  return (
    <Stack spacing={1.25} className="bounce-editor-section">
      <Typography variant="overline" color="text.secondary" className="bounce-editor-section-label">
        {title}
      </Typography>
      {children}
    </Stack>
  );
}

// Keep partial input ("-", "0.", an empty field) local until commit. In
// particular, deleting a digit in Width must not move every spawn to the edge.
function Numeric({ label, value, min = -10000, max = 10000, step = "any", onChange }) {
  const [text, setText] = useState(null);
  return (
    <TextField
      label={label} type="number" size="small" fullWidth value={text ?? round(value)}
      inputProps={{ min, max, step }}
      onChange={(event) => setText(event.target.value)}
      onKeyDown={(event) => {
        if (event.key === "Enter") {
          event.preventDefault();
          event.target.blur();
        }
      }}
      onBlur={() => {
        setText(null);
        if (!text || !Number.isFinite(Number(text))) return;
        const number = clamp(step === 1 ? Math.round(Number(text)) : Number(text), min, max);
        if (number !== value) onChange(number);
      }}
    />
  );
}

function Flag({ label, checked, onChange }) {
  return (
    <FormControlLabel label={label} sx={{ mx: 0 }}
      control={<Checkbox size="small" checked={!!checked} onChange={(e) => onChange(e.target.checked)} />} />
  );
}

function ColorField({ label, value, swatches, onChange }) {
  const [hex, setHex] = useState(null);
  return (
    <Stack spacing={0.75} className="bounce-color-field">
      <div className="bounce-color-row">
        <input
          type="color"
          className="bounce-color-swatch"
          aria-label={`${label} picker`}
          value={value}
          onChange={(e) => onChange(e.target.value)}
        />
        <TextField
          size="small"
          label={label}
          fullWidth
          value={hex ?? value}
          inputProps={{ maxLength: 7 }}
          onChange={(e) => {
            const next = e.target.value.trim();
            setHex(next);
            if (/^#[0-9a-fA-F]{6}$/.test(next)) onChange(next.toLowerCase());
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              e.target.blur();
            }
          }}
          onBlur={() => setHex(null)}
        />
      </div>
      {swatches && (
        <div className="bounce-swatches" role="group" aria-label={`${label} presets`}>
          {swatches.map((color) => (
            <button
              key={color}
              type="button"
              className={`bounce-swatch-btn${value.toLowerCase() === color ? " is-selected" : ""}`}
              style={{ backgroundColor: color }}
              aria-label={`Set ${label.toLowerCase()} to ${color}`}
              title={color}
              onClick={() => onChange(color)}
            />
          ))}
        </div>
      )}
    </Stack>
  );
}

export function MapProperties({ map, patch }) {
  function resize(width, height) {
    patch({
      width, height,
      spawns: map.spawns.map((spawn) => ({
        ...spawn, x: Math.min(spawn.x, width - 20), y: Math.min(spawn.y, height - 20),
      })),
    });
  }
  return (
    <Stack spacing={1.5} divider={<Divider />}>
      <Section title="Details">
        <TextField label="Map name" size="small" value={map.name} inputProps={{ maxLength: 40 }}
          onChange={(event) => patch({ name: event.target.value }, "name")} />
        <TextField label="Description" size="small" value={map.description} multiline maxRows={4}
          inputProps={{ maxLength: 160 }}
          onChange={(event) => patch({ description: event.target.value }, "description")} />
      </Section>
      <Section title="Arena">
        <div className="bounce-fields">
          <Numeric label="Width" value={map.width} min={480} max={2400} step={1}
            onChange={(width) => resize(width, map.height)} />
          <Numeric label="Height" value={map.height} min={360} max={1600} step={1}
            onChange={(height) => resize(map.width, height)} />
          <Numeric label="Gravity" value={map.gravity} min={0} max={1200}
            onChange={(gravity) => patch({ gravity })} />
        </div>
        <ColorField label="Background" value={map.background} swatches={BONK_BG_SWATCHES}
          onChange={(background) => patch({ background }, "background")} />
        <Typography variant="caption" color="text.secondary">
          Shrinking the arena moves outlying spawns inside. Platforms can extend past edges.
        </Typography>
      </Section>
      <Section title="Rules">
        <Stack spacing={0}>
          <Flag label="Flight" checked={map.fly} onChange={(fly) => patch({ fly })} />
          <Flag label="Player collisions" checked={!map.noCollision}
            onChange={(enabled) => patch({ noCollision: !enabled })} />
          <Flag label="High precision physics" checked={map.highQuality}
            onChange={(highQuality) => patch({ highQuality })} />
        </Stack>
      </Section>
    </Stack>
  );
}

export function SpawnProperties({ map, spawn, patch }) {
  const ppm = mapPpm(map);
  return (
    <Stack spacing={1.5} divider={<Divider />}>
      <Section title="Position & Velocity">
        <div className="bounce-fields">
          <Numeric label="X" value={spawn.x} min={20} max={map.width - 20} onChange={(x) => patch({ x })} />
          <Numeric label="Y" value={spawn.y} min={20} max={map.height - 20} onChange={(y) => patch({ y })} />
          <Numeric label="X speed (m/s)" value={spawn.xv / ppm} min={-60 / ppm} max={60 / ppm}
            onChange={(xv) => patch({ xv: xv * ppm })} />
          <Numeric label="Y speed (m/s)" value={spawn.yv / ppm} min={-60 / ppm} max={60 / ppm}
            onChange={(yv) => patch({ yv: yv * ppm })} />
        </div>
      </Section>
      <Section title="Teams">
        <Flag label="Free-for-all spawn" checked={spawn.ffa !== false}
          onChange={(ffa) => patch({ ffa })} />
        <Flag label="Red team spawn" checked={!!spawn.red} onChange={(red) => patch({ red })} />
        <Flag label="Blue team spawn" checked={!!spawn.blue} onChange={(blue) => patch({ blue })} />
        <Flag label="Green team spawn" checked={!!spawn.green} onChange={(green) => patch({ green })} />
        <Flag label="Yellow team spawn" checked={!!spawn.yellow} onChange={(yellow) => patch({ yellow })} />
        <Typography variant="caption" color="text.secondary">
          Choose which teams may use this spawn. At least one team is required.
        </Typography>
      </Section>
      <Section title="Priority">
        <Numeric label="Priority" value={spawn.priority} min={-1000} max={1000} step={1}
          onChange={(priority) => patch({ priority })} />
        <Typography variant="caption" color="text.secondary">
          Higher priorities spawn first; ties shuffle each round. Negative Y speed launches upward.
        </Typography>
      </Section>
    </Stack>
  );
}

function PolygonProperties({ points, patch }) {
  function changePoint(index, axis, value) {
    const next = points.slice();
    next[index] = points[index].slice();
    next[index][axis] = value;
    patch({ points: next });
  }
  return (
    <Section title="Polygon corners">
      <Typography variant="caption" color="text.secondary">
        Drag corners on the canvas or edit offsets from the center. Keep the shape convex.
      </Typography>
      {points.map(([x, y], index) => (
        <Stack key={index} spacing={0.25}>
          <div className="bounce-fields">
            <Numeric label={`Corner ${index + 1} X`} min={-4000} max={4000} value={x}
              onChange={(value) => changePoint(index, 0, value)} />
            <Numeric label={`Corner ${index + 1} Y`} min={-4000} max={4000} value={y}
              onChange={(value) => changePoint(index, 1, value)} />
          </div>
          <Stack direction="row" useFlexGap flexWrap="wrap" justifyContent="flex-end">
            <Button size="small" disabled={points.length >= MAX_VERTICES}
              aria-label={`Split corner ${index + 1}`}
              onClick={() => patch({ points: splitVertex(points, index) })}>Split corner</Button>
            <Button size="small" disabled={points.length <= 3} aria-label={`Remove corner ${index + 1}`}
              onClick={() => patch({ points: points.filter((_, i) => i !== index) })}>Remove</Button>
          </Stack>
        </Stack>
      ))}
    </Section>
  );
}

function MotionProperties({ shape, patch }) {
  const { moving, sink, pivot } = shape;
  const type = motionOf(shape);
  const rotation = moving?.axis === "rotate";
  return (
    <Section title="Motion">
      <TextField select label="Motion" value={type} size="small"
        onChange={(event) => patch(motionSettings(shape, event.target.value))}>
        {type === "template" && <MenuItem value="template">Original map physics</MenuItem>}
        <MenuItem value="static">Stationary</MenuItem>
        <MenuItem value="x">Slide horizontally</MenuItem>
        <MenuItem value="y">Slide vertically</MenuItem>
        <MenuItem value="rotate">Rock back and forth</MenuItem>
        <MenuItem value="sink">Sink or rise</MenuItem>
        <MenuItem value="pivot">Rotate around a pivot</MenuItem>
        <MenuItem value="free">Free movement</MenuItem>
      </TextField>
      {type === "template" && (
        <Typography variant="caption" color="text.secondary">
          Changing motion detaches this shape from its original body and joints. Undo restores them.
        </Typography>
      )}
      {moving && (
        <div className="bounce-fields">
          <Numeric label={rotation ? "Swing (°)" : "Travel (px)"} min={rotation ? 3 : 4} max={rotation ? 180 : 600}
            value={rotation ? moving.amplitude * 180 / Math.PI : moving.amplitude}
            onChange={(value) => patch({ moving: { ...moving, amplitude: rotation ? value * Math.PI / 180 : value } })} />
          <Numeric label="Period (s)" value={moving.period} min={0.5} max={60}
            onChange={(period) => patch({ moving: { ...moving, period } })} />
          <Numeric label="Phase (°)" value={moving.phase * 180 / Math.PI} min={-5729} max={5729}
            onChange={(value) => patch({ moving: { ...moving, phase: value * Math.PI / 180 } })} />
        </div>
      )}
      {sink && (
        <div className="bounce-fields">
          <Numeric label="Fall (px/s)" min={-400} max={500} value={sink.speed}
            onChange={(speed) => patch({ sink: { ...sink, speed } })} />
          <Numeric label="Shrink (%/s)" min={0} max={50} value={100 * sink.shrink}
            onChange={(value) => patch({ sink: { ...sink, shrink: value / 100 } })} />
        </div>
      )}
      {shape.bodyId && (
        <div className="bounce-fields">
          {!shape.free && (
            <>
              <Numeric label="Pivot X" value={pivot.x} onChange={(x) => patch({ pivot: { ...pivot, x } })} />
              <Numeric label="Pivot Y" value={pivot.y} onChange={(y) => patch({ pivot: { ...pivot, y } })} />
            </>
          )}
          <Numeric label="Density" min={0.001} max={2000} value={shape.density}
            onChange={(density) => patch({ density })} />
          <Numeric label="Spin (rad/s)" min={-40} max={40} value={shape.angularVelocity}
            onChange={(angularVelocity) => patch({ angularVelocity })} />
          <Numeric label="Spin damping" min={0} max={30} value={shape.angularDamping}
            onChange={(angularDamping) => patch({ angularDamping })} />
          {shape.free && <Numeric label="Drag" min={0} max={30} value={shape.linearDamping}
            onChange={(linearDamping) => patch({ linearDamping })} />}
        </div>
      )}
    </Section>
  );
}

export function ShapeProperties({ map, shape, patch, rename }) {
  const [name, setName] = useState(null);
  const invalid = name != null && (!name.trim() || Object.hasOwn(Object.prototype, name.trim()) ||
    map.shapes.some((other) => other !== shape && other.id === name.trim()));
  return (
    <Stack spacing={1.5} divider={<Divider />}>
      <Section title="Identity & Transform">
        <div className="bounce-fields">
          <TextField size="small" label="ID" value={name ?? shape.id} inputProps={{ maxLength: 32 }}
            error={!!invalid} helperText={invalid ? "Use a unique ID" : undefined}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter") e.target.blur(); }}
            onBlur={() => {
              if (name != null && !invalid && name.trim() !== shape.id) rename(name.trim());
              setName(null);
            }} />
          <TextField select label="Shape" size="small" value={shape.type}
            onChange={(event) => patch(shapeGeometry(event.target.value))}>
            {Object.entries(shapeNames).map(([type, label]) => <MenuItem key={type} value={type}>{label}</MenuItem>)}
          </TextField>
          <Numeric label="X" value={shape.x} onChange={(x) => patch({ x })} />
          <Numeric label="Y" value={shape.y} onChange={(y) => patch({ y })} />
          {shape.type === "rect" && (
            <>
              <Numeric label="Width" min={4} max={4000} value={shape.width} onChange={(width) => patch({ width })} />
              <Numeric label="Height" min={4} max={4000} value={shape.height} onChange={(height) => patch({ height })} />
            </>
          )}
          {shape.type === "circle" && <Numeric label="Radius" min={4} max={2000} value={shape.radius}
            onChange={(radius) => patch({ radius })} />}
          {shape.type !== "circle" && <Numeric label="Angle (°)" value={shape.angle * 180 / Math.PI}
            min={-5729} max={5729} onChange={(degrees) => patch({ angle: degrees * Math.PI / 180 })} />}
        </div>
      </Section>
      <Section title="Appearance">
        <ColorField label="Color" value={shape.color} swatches={BONK_SHAPE_SWATCHES}
          onChange={(color) => patch({ color }, "color")} />
      </Section>
      <Section title="Physics">
        {!shape.decorative && (
          <div className="bounce-fields">
            <Numeric label="Bounce" value={shape.bounce} min={0} max={1} step={0.05}
              onChange={(bounce) => patch({ bounce })} />
            <Numeric label="Friction" value={shape.friction} min={0} max={1} step={0.05}
              onChange={(friction) => patch({ friction })} />
          </div>
        )}
        <Stack spacing={0}>
          <Flag label="Decoration only" checked={shape.decorative}
            onChange={(decorative) => patch({ decorative, death: decorative ? false : shape.death })} />
          {!shape.decorative && (
            <>
              <Flag label="Lethal" checked={shape.death} onChange={(death) => patch({ death })} />
              <Flag label="Allow grappling" checked={shape.grapple} onChange={(grapple) => patch({ grapple })} />
            </>
          )}
        </Stack>
      </Section>
      <Section title="Capture zone">
        <Flag label="This shape is a capture zone" checked={!!shape.capZone}
          onChange={(enabled) => patch({
            capZone: enabled ? { name: "Cap Zone", type: 1, time: 10 } : undefined,
          })} />
        {shape.capZone && (
          <>
            <TextField size="small" label="Zone name" value={shape.capZone.name}
              inputProps={{ maxLength: 40 }}
              onChange={(event) => patch({ capZone: { ...shape.capZone, name: event.target.value } })} />
            <TextField select size="small" label="Capture type" value={shape.capZone.type}
              onChange={(event) => patch({
                capZone: { ...shape.capZone, type: Number(event.target.value) },
              })}>
              <MenuItem value={1}>Timed capture</MenuItem>
              <MenuItem value={2}>Red goal (instant win)</MenuItem>
              <MenuItem value={3}>Blue goal (instant win)</MenuItem>
              <MenuItem value={4}>Green goal (instant win)</MenuItem>
              <MenuItem value={5}>Yellow goal (instant win)</MenuItem>
            </TextField>
            {shape.capZone.type === 1 && (
              <Numeric label="Capture time (s)" value={shape.capZone.time} min={0.01} max={9999}
                onChange={(time) => patch({ capZone: { ...shape.capZone, time } })} />
            )}
            <Typography variant="caption" color="text.secondary">
              Stand inside a timed zone alone to capture it. Everyone outside is eliminated.
            </Typography>
          </>
        )}
      </Section>
      <MotionProperties shape={shape} patch={patch} />
      {shape.type === "poly" && <PolygonProperties points={shape.points} patch={patch} />}
    </Stack>
  );
}
