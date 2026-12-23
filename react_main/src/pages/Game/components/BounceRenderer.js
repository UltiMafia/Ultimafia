import { DISPLAY_SCALE, TEAM_COLORS, getShapeTransform, playerRadius } from "shared/bounceMaps";
import defaultAvatarUrl from "images/avatar.webp";
import { editorHandles } from "./bounceEditor";
import { interpolateJoints } from "./bounceInterpolation";
import { bonkShakeOffset, SHAKE_TOTAL_SECONDS } from "./bounceShake";

const TAU = 2 * Math.PI;
const BONK_GOLD = "#ffd43b";
const BONK_NAME_FONT = '"Roboto", "Helvetica Neue", Arial, sans-serif';
const MAX_EXTRAPOLATION = 0.05;
const BONK_SCALE = DISPLAY_SCALE;
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const lerp = (a, b, t) => a + (b - a) * t;
const lerpAngle = (a, b, t) => a + Math.atan2(Math.sin(b - a), Math.cos(b - a)) * t;

const emptyImpactShake = () => ({ x: 0, y: 0, age: 0, active: false });

export function createEffects() {
  return {
    bursts: [],
    shake: { time: 0, duration: 0, power: 0, x: 0, y: 0 },
    impactShake: emptyImpactShake(),
  };
}

export function clearEffects(effects) {
  if (!effects) return;
  effects.overlay = null;
  effects.bursts.length = 0;
  effects.shake.time = 0;
  effects.shake.duration = 0;
  effects.shake.power = 0;
  effects.shake.x = 0;
  effects.shake.y = 0;
  effects.impactShake = emptyImpactShake();
}

export function hasActiveEffects(effects) {
  return Boolean(effects && (
    effects.bursts.length > 0 ||
    effects.shake.time > 0 ||
    effects.impactShake?.active
  ));
}

export function spawnImpactShake(effects, event) {
  if (!effects || !event) return;
  const x = Number(event.x);
  const y = Number(event.y);
  if (!Number.isFinite(x) || !Number.isFinite(y) || Math.hypot(x, y) < 0.1) return;
  effects.impactShake = { x, y, age: 0, active: true };
}

function addShake(effects, power, duration) {
  if (!effects) return;
  const s = effects.shake;
  if (power >= s.power || s.time <= 0) {
    s.power = power;
    s.duration = duration;
    s.time = duration;
  }
}

export function spawnDeathEffect(effects, event, map) {
  if (!effects || !map) return;
  const r = playerRadius(map);
  const rawX = Number.isFinite(event.x) ? event.x : map.width / 2;
  const rawY = Number.isFinite(event.y) ? event.y : map.height / 2;
  const offscreen = rawX < 0 || rawX > map.width || rawY < 0 || rawY > map.height;
  const x = clamp(rawX, r * 0.8, map.width - r * 0.8);
  const y = clamp(rawY, r * 0.8, map.height - r * 0.8);
  const baseColor = event.color || "#4386f7";
  const isDeathArrow = event.source === "deathArrow" || event.source === "arrow";
  const inward = Math.atan2(map.height / 2 - rawY, map.width / 2 - rawX);

  const particles = [];
  const count = 20;
  for (let i = 0; i < count; i++) {
    const spread = offscreen
      ? inward + (Math.random() - 0.5) * 1.65
      : (TAU * i) / count + (Math.random() - 0.5) * 0.35;
    const speed = (offscreen ? 260 : 190) + Math.random() * 340;
    const roll = Math.random();
    const color = roll < 0.56 ? baseColor : (roll < 0.86 || !isDeathArrow ? "#ffffff" : "#111111");
    particles.push({
      x,
      y,
      vx: Math.cos(spread) * speed,
      vy: Math.sin(spread) * speed - (offscreen ? 40 : 60),
      size: r * (0.18 + Math.random() * 0.3),
      angle: Math.random() * TAU,
      spin: (Math.random() - 0.5) * 10,
      life: 0,
      maxLife: 0.48 + Math.random() * 0.38,
      color,
      square: Math.random() < 0.42,
      gravity: 460,
      drag: 3.1,
    });
  }

  effects.bursts.push({
    x,
    y,
    color: baseColor,
    life: 0,
    maxLife: 0.86,
    ringStart: r * 0.9,
    ringEnd: r * (offscreen ? 4.8 : 3.9),
    ringLife: 0.42,
    flashLife: 0.18,
    flashRadius: r * 1.65,
    particles,
  });
  addShake(effects, offscreen ? 9 : 7, 0.24);
}

export function spawnHitEffect(effects, event, map) {
  if (!effects || !map || !Number.isFinite(event.x) || !Number.isFinite(event.y)) return;
  const r = playerRadius(map);
  const x = clamp(event.x, 0, map.width);
  const y = clamp(event.y, 0, map.height);
  const baseColor = event.color || "#ffffff";
  const particles = [];
  for (let i = 0; i < 8; i++) {
    const a = (TAU * i) / 8 + (Math.random() - 0.5) * 0.5;
    const speed = 130 + Math.random() * 190;
    particles.push({
      x,
      y,
      vx: Math.cos(a) * speed,
      vy: Math.sin(a) * speed,
      size: r * (0.14 + Math.random() * 0.16),
      angle: Math.random() * TAU,
      spin: (Math.random() - 0.5) * 8,
      life: 0,
      maxLife: 0.26 + Math.random() * 0.16,
      color: i % 2 === 0 ? baseColor : "#ffffff",
      square: Math.random() < 0.5,
      gravity: 220,
      drag: 4.5,
    });
  }
  effects.bursts.push({
    x,
    y,
    color: baseColor,
    life: 0,
    maxLife: 0.42,
    ringStart: r * 0.65,
    ringEnd: r * 2.1,
    ringLife: 0.22,
    flashLife: 0.08,
    flashRadius: r * 0.9,
    particles,
  });
  addShake(effects, 3.2, 0.12);
}

export function spawnShotEffect(effects, x, y, angle, color, r) {
  if (!effects) return;
  const particles = [];
  for (let i = 0; i < 4; i++) {
    const a = angle + (Math.random() - 0.5) * 0.7;
    const speed = 90 + Math.random() * 140;
    particles.push({
      x: x + Math.cos(angle) * r * 0.9,
      y: y + Math.sin(angle) * r * 0.9,
      vx: Math.cos(a) * speed,
      vy: Math.sin(a) * speed,
      size: r * (0.12 + Math.random() * 0.1),
      angle: 0,
      spin: 0,
      life: 0,
      maxLife: 0.18 + Math.random() * 0.1,
      color: i === 0 ? "#ffffff" : (color || "#ffffff"),
      square: false,
      gravity: 40,
      drag: 6,
    });
  }
  effects.bursts.push({
    x,
    y,
    color: color || "#ffffff",
    life: 0,
    maxLife: 0.3,
    ringStart: 0,
    ringEnd: 0,
    ringLife: 0,
    flashLife: 0,
    flashRadius: 0,
    particles,
  });
}

export function stepEffects(effects, rawDt) {
  if (!effects) return;
  const dt = Math.min(0.05, Math.max(0, rawDt));
  if (effects.shake.time > 0) {
    effects.shake.time = Math.max(0, effects.shake.time - dt);
    const ratio = effects.shake.duration > 0 ? effects.shake.time / effects.shake.duration : 0;
    const mag = effects.shake.power * ratio * ratio;
    effects.shake.x = (Math.random() * 2 - 1) * mag;
    effects.shake.y = (Math.random() * 2 - 1) * mag;
  } else {
    effects.shake.x = 0;
    effects.shake.y = 0;
  }
  if (effects.impactShake?.active) {
    effects.impactShake.age += dt;
    if (effects.impactShake.age >= SHAKE_TOTAL_SECONDS) {
      effects.impactShake.active = false;
    }
  }
  for (let i = effects.bursts.length - 1; i >= 0; i--) {
    const burst = effects.bursts[i];
    burst.life += dt;
    for (let j = burst.particles.length - 1; j >= 0; j--) {
      const pt = burst.particles[j];
      pt.life += dt;
      if (pt.life >= pt.maxLife) {
        burst.particles.splice(j, 1);
        continue;
      }
      const damp = Math.exp(-pt.drag * dt);
      pt.vx *= damp;
      pt.vy = pt.vy * damp + pt.gravity * dt;
      pt.x += pt.vx * dt;
      pt.y += pt.vy * dt;
      pt.angle += pt.spin * dt;
    }
    if (burst.life >= burst.maxLife && burst.particles.length === 0) {
      effects.bursts.splice(i, 1);
    }
  }
}

function drawEffects(ctx, effects) {
  if (!effects || !effects.bursts.length) return;
  ctx.save();
  for (const burst of effects.bursts) {
    if (burst.flashLife > 0 && burst.life < burst.flashLife) {
      const t = burst.life / burst.flashLife;
      const alpha = (1 - t) * (1 - t);
      circle(ctx, burst.x, burst.y, lerp(burst.flashRadius * 0.45, burst.flashRadius, t));
      ctx.fillStyle = `rgba(255, 255, 255, ${alpha * 0.85})`;
      ctx.fill();
    }
    if (burst.ringLife > 0 && burst.life < burst.ringLife) {
      const t = burst.life / burst.ringLife;
      const eased = 1 - Math.pow(1 - t, 3);
      circle(ctx, burst.x, burst.y, lerp(burst.ringStart, burst.ringEnd, eased));
      ctx.strokeStyle = burst.color;
      ctx.globalAlpha = 1 - t;
      ctx.lineWidth = Math.max(1.5, (1 - t) * 8);
      ctx.stroke();
      ctx.globalAlpha = 1;
    }
    for (const pt of burst.particles) {
      const t = clamp(pt.life / pt.maxLife, 0, 1);
      const alpha = 1 - t * t;
      const scale = 1 - t * 0.35;
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.translate(pt.x, pt.y);
      ctx.rotate(pt.angle);
      ctx.fillStyle = pt.color;
      const s = pt.size * scale;
      if (pt.square) ctx.fillRect(-s, -s, s * 2, s * 2);
      else {
        circle(ctx, 0, 0, s);
        ctx.fill();
      }
      ctx.restore();
    }
  }
  ctx.restore();
}

const avatarCache = new Map();

function getCachedAvatar(url, onLoad) {
  if (!url || typeof Image === "undefined") return null;
  let entry = avatarCache.get(url);
  if (!entry) {
    const img = new Image();
    entry = { img, status: "loading", listeners: new Set() };
    avatarCache.set(url, entry);
    img.onload = () => {
      entry.status = img.naturalWidth > 0 ? "loaded" : "error";
      const listeners = [...entry.listeners];
      entry.listeners.clear();
      for (const listener of listeners) listener();
    };
    img.onerror = () => {
      entry.status = "error";
      entry.listeners.clear();
    };
    img.src = url;
  }
  if (entry.status === "loaded") return entry.img;
  if (entry.status === "loading" && onLoad) entry.listeners.add(onLoad);
  return null;
}

export function interpolateSnapshots(prev, next, alpha, renderT = next.t) {
  const dt = Math.min(MAX_EXTRAPOLATION, Math.max(0, renderT - next.t));
  const shapes = Object.create(null);
  for (const [id, b] of Object.entries(next.shapes)) {
    const a = prev.shapes[id] || b;
    shapes[id] = {
      x: lerp(a.x, b.x, alpha),
      y: lerp(a.y, b.y, alpha),
      angle: lerpAngle(a.angle, b.angle, alpha),
      scaleX: lerp(a.scaleX, b.scaleX, alpha),
      scaleY: lerp(a.scaleY, b.scaleY, alpha),
    };
  }
  const prevPlayers = new Map(prev.players.map((p) => [p.id, p]));
  const players = next.players.map((p) => {
    const a = prevPlayers.get(p.id) || p;
    const prevAim = a.aim || p.aim || { x: 0, y: -1 };
    const nextAim = p.aim || prevAim;
    const angle = lerpAngle(
      Math.atan2(prevAim.y, prevAim.x),
      Math.atan2(nextAim.y, nextAim.x),
      alpha
    );
    const charge = lerp(a.charge || 0, p.charge || 0, alpha);
    return {
      ...p,
      x: lerp(a.x, p.x, alpha) + p.vx * dt,
      y: lerp(a.y, p.y, alpha) + p.vy * dt,
      charge: p.charge > 0 || a.charge > 0 ? charge : 0,
      aim: { x: Math.cos(angle), y: Math.sin(angle) },
      grapple: p.grapple && a.grapple ? {
        x: lerp(a.grapple.x, p.grapple.x, alpha),
        y: lerp(a.grapple.y, p.grapple.y, alpha),
      } : p.grapple,
    };
  });
  const prevArrows = new Map(prev.arrows.map((a) => [a.id, a]));
  const arrows = next.arrows.map((arrow) => {
    const a = prevArrows.get(arrow.id) || arrow;
    return {
      ...arrow,
      x: lerp(a.x, arrow.x, alpha) + arrow.vx * dt,
      y: lerp(a.y, arrow.y, alpha) + arrow.vy * dt,
      angle: lerpAngle(a.angle, arrow.angle, alpha),
    };
  });
  const prevZones = new Map((prev.capZones || []).map((zone) => [zone.i, zone]));
  const capZones = (next.capZones || []).map((zone) => {
    const a = prevZones.get(zone.i);
    if (!a) return zone;
    return {
      ...zone,
      p: lerp(a.p, zone.p, alpha),
      progress: lerp(a.progress || 0, zone.progress || 0, alpha),
    };
  });
  const joints = interpolateJoints(prev.joints, next.joints, alpha);
  return { ...next, shapes, players, arrows, capZones, joints };
}

export function shapePath(ctx, shape) {
  ctx.beginPath();
  if (shape.type === "rect") {
    ctx.rect(-shape.width / 2, -shape.height / 2, shape.width, shape.height);
  } else if (shape.type === "circle") {
    ctx.arc(0, 0, shape.radius, 0, TAU);
  } else {
    shape.points.forEach(([x, y], index) => {
      if (!index) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.closePath();
  }
}

function circle(ctx, x, y, radius) {
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, TAU);
}

function positionShape(ctx, pose) {
  ctx.translate(pose.x, pose.y);
  ctx.rotate(pose.angle || 0);
  ctx.scale(pose.scaleX ?? pose.scale ?? 1, pose.scaleY ?? pose.scale ?? 1);
}

function drawSelection(ctx, map, selected, unit) {
  const shape = map.shapes.find((item) => item.id === selected.id);
  const spawn = selected.kind === "spawn" && map.spawns[selected.index];
  ctx.save();
  if (spawn) circle(ctx, spawn.x, spawn.y, playerRadius(map) + unit * 2);
  else if (shape) {
    positionShape(ctx, getShapeTransform(shape, 0));
    shapePath(ctx, shape);
  } else {
    ctx.restore();
    return;
  }
  ctx.strokeStyle = "#000000";
  ctx.lineWidth = 3 * unit;
  ctx.stroke();
  ctx.strokeStyle = BONK_GOLD;
  ctx.lineWidth = 1.5 * unit;
  ctx.stroke();
  if (shape) {
    for (const [x, y] of editorHandles(shape)) {
      circle(ctx, x, y, 4.5 * unit);
      ctx.fillStyle = "#fff";
      ctx.fill();
      ctx.strokeStyle = "#000000";
      ctx.stroke();
    }
  }
  ctx.restore();
}

const bgCache = new Map();
const MAX_BG_CACHE = 8;

function lighten(hex, amount) {
  const match = /^#?([0-9a-fA-F]{6})$/.exec(hex || "");
  if (!match) return hex;
  const value = parseInt(match[1], 16);
  const mix = (c) => Math.round(c + (255 - c) * amount);
  const r = mix((value >> 16) & 255);
  const g = mix((value >> 8) & 255);
  const b = mix(value & 255);
  return `#${((1 << 24) + (r << 16) + (g << 8) + b).toString(16).slice(1)}`;
}

function getCachedBackdrop(width, height, background, vignette) {
  const key = `${width}x${height}:${background}:${vignette ? 1 : 0}`;
  const hit = bgCache.get(key);
  if (hit) return hit;
  if (typeof document === "undefined") return null;
  const off = document.createElement("canvas");
  off.width = width;
  off.height = height;
  const octx = off.getContext("2d");
  octx.fillStyle = background;
  octx.fillRect(0, 0, width, height);
  // bonk.io's radial backdrop: #3b536b centre fading to #2c3e50 at the edge.
  const cx = width / 2;
  const cy = height / 2;
  const scale = width / 730;
  const outer = 540 * scale;
  const inner = background.toLowerCase() === "#2c3e50" ? "#3b536b" : lighten(background, 0.14);
  const grad = octx.createRadialGradient(cx, cy, 10 * scale, cx, cy, outer);
  grad.addColorStop(0, inner);
  grad.addColorStop(1, background);
  octx.fillStyle = grad;
  octx.fillRect(0, 0, width, height);
  if (bgCache.size >= MAX_BG_CACHE) bgCache.delete(bgCache.keys().next().value);
  bgCache.set(key, off);
  return off;
}

// Maps, library thumbnails, lobby previews and live games share the paint
// order. Only the editor adds selection, grid and lethal-surface markings.
export function drawMap(ctx, map, options = {}) {
  const {
    time = 0, showSpawns, selected, editor, grid, shapeTransforms,
    capZones, capZoneColors,
  } = options;
  const { canvas } = ctx;
  if (canvas.width !== map.width) canvas.width = map.width;
  if (canvas.height !== map.height) canvas.height = map.height;
  const unit = options.unit || 1;
  const scale = BONK_SCALE;
  const backdrop = getCachedBackdrop(map.width, map.height, map.background, true);
  if (backdrop) {
    ctx.drawImage(backdrop, 0, 0);
  } else {
    ctx.fillStyle = map.background;
    ctx.fillRect(0, 0, map.width, map.height);
  }

  if (editor && grid) {
    const spacing = grid * Math.max(1, Math.ceil(12 * unit / grid));
    ctx.beginPath();
    for (let x = 0; x <= map.width; x += spacing) {
      ctx.moveTo(x, 0);
      ctx.lineTo(x, map.height);
    }
    for (let y = 0; y <= map.height; y += spacing) {
      ctx.moveTo(0, y);
      ctx.lineTo(map.width, y);
    }
    ctx.strokeStyle = "rgba(255, 255, 255, 0.09)";
    ctx.lineWidth = unit;
    ctx.stroke();
  }

  const zonesByShape = new Map();
  for (const [index, shape] of map.shapes.entries()) {
    if (!shape.capZone) continue;
    zonesByShape.set(shape.id, {
      i: shape.nativeIndex ?? index,
      shapeId: shape.id,
      ty: shape.capZone.type || 1,
      progress: 0,
      ownerId: null,
      team: null,
    });
  }
  for (const zone of capZones || []) {
    if (!zone) continue;
    if (zone.shapeId) zonesByShape.set(zone.shapeId, zone);
  }
  const isCapZone = (shape) => zonesByShape.has(shape.id);

  // bonk.io offsets every solid fixture's black silhouette by 2 px.
  for (const shape of map.shapes) {
    if (shape.decorative || shape.sink?.shrink) continue;
    ctx.save();
    const pose = shapeTransforms?.[shape.id] || getShapeTransform(shape, time);
    ctx.translate(pose.x + 2, pose.y + 2);
    ctx.rotate(pose.angle || 0);
    ctx.scale(pose.scaleX ?? pose.scale ?? 1, pose.scaleY ?? pose.scale ?? 1);
    shapePath(ctx, shape);
    if (isCapZone(shape)) {
      ctx.strokeStyle = "rgba(0, 0, 0, 0.17)";
      ctx.lineWidth = 3 * scale;
      ctx.stroke();
    } else {
      ctx.fillStyle = "rgba(0, 0, 0, 0.17)";
      ctx.fill();
    }
    ctx.restore();
  }

  for (const shape of map.shapes) {
    const capZone = isCapZone(shape) ? zonesByShape.get(shape.id) : null;
    const pose = shapeTransforms?.[shape.id] || getShapeTransform(shape, time);
    ctx.save();
    positionShape(ctx, pose);
    shapePath(ctx, shape);
    if (capZone) {
      ctx.strokeStyle = capZone.progress >= 1 ? "#99ff99" : "#ffffff";
      ctx.lineWidth = 3 * scale;
      ctx.stroke();
      if (capZone.progress > 0) {
        const inset = 1.2 * scale;
        let color = "#f44336";
        if (capZoneColors?.[capZone.i]) color = capZoneColors[capZone.i];
        else if (capZone.team && TEAM_COLORS[capZone.team]) color = TEAM_COLORS[capZone.team];
        ctx.fillStyle = color;
        ctx.beginPath();
        if (shape.type === "circle") {
          const radius = Math.max(0, (shape.radius - inset) * capZone.progress);
          ctx.arc(0, 0, radius, 0, TAU);
        } else if (shape.type === "rect") {
          const w = Math.max(0, (shape.width - inset) * capZone.progress);
          const h = Math.max(0, (shape.height - inset) * capZone.progress);
          ctx.rect(-w / 2, -h / 2, w, h);
        } else {
          let cx = 0;
          let cy = 0;
          for (const [x, y] of shape.points) { cx += x; cy += y; }
          cx /= shape.points.length;
          cy /= shape.points.length;
          shape.points.forEach(([x, y], index) => {
            const px = cx * (1 - capZone.progress) + x * capZone.progress;
            const py = cy * (1 - capZone.progress) + y * capZone.progress;
            if (index) ctx.lineTo(px, py);
            else ctx.moveTo(px, py);
          });
          ctx.closePath();
        }
        ctx.fill();
      }
    } else {
      ctx.fillStyle = shape.color;
      ctx.fill();
    }
    if (editor && (shape.death || shape.decorative)) {
      ctx.setLineDash([5 * unit, 3 * unit]);
      ctx.strokeStyle = shape.death ? "#ff4d4f" : "#ffffff";
      ctx.lineWidth = unit * 2;
      ctx.stroke();
    }
    ctx.restore();
  }

  for (const joint of options.joints || []) {
    ctx.save();
    ctx.strokeStyle = "rgba(204, 204, 204, 0.5)";
    ctx.lineWidth = Math.max(1, 1 * scale);
    ctx.beginPath();
    ctx.moveTo(joint.x1, joint.y1);
    ctx.lineTo(joint.x2, joint.y2);
    ctx.stroke();
    ctx.restore();
  }

  if (showSpawns || editor) {
    ctx.save();
    const r = playerRadius(map);
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.font = `600 ${r * 1.1}px ${BONK_NAME_FONT}`;
    for (const [i, spawn] of map.spawns.entries()) {
      circle(ctx, spawn.x, spawn.y, r);
      ctx.fillStyle = "rgba(255, 255, 255, 0.85)";
      ctx.fill();
      ctx.strokeStyle = "rgba(0, 0, 0, 0.6)";
      ctx.lineWidth = Math.max(1.2, r / 9);
      ctx.stroke();
      ctx.fillStyle = "#111111";
      ctx.fillText(String(i + 1), spawn.x, spawn.y + 0.5);
      if (editor) {
        const flags = [
          ["ffa", "#d0d0d0"], ["red", "#f44336"], ["blue", "#2196f3"],
          ["green", "#4caf50"], ["yellow", "#ffeb3b"],
        ].filter(([key]) => spawn[key] !== false);
        const step = TAU / Math.max(1, flags.length);
        flags.forEach(([, color], index) => {
          const angle = -Math.PI / 2 + index * step;
          circle(ctx, spawn.x + Math.cos(angle) * (r + 5 * unit),
            spawn.y + Math.sin(angle) * (r + 5 * unit), 3 * unit);
          ctx.fillStyle = color;
          ctx.fill();
        });
      }
    }
    ctx.restore();
  }
  if (editor && selected) drawSelection(ctx, map, selected, unit);
}

// Match bonk.io's native Box2D arrow fixture (ARROW_HALF_WIDTH = 0.5,
// ARROW_HALF_HEIGHT = 0.25 metres, where 1 metre = playerRadius).
// Regular Arrows are tinted rectangles with no outline; Death Arrows use the
// same shape with a thick black border.
function drawArrowRect(ctx, arrow, r, ownerColor, unit) {
  const width = r;
  const height = r * 0.5;
  ctx.save();
  ctx.translate(arrow.x, arrow.y);
  ctx.rotate(arrow.angle);
  ctx.fillStyle = ownerColor || "#4386f7";
  ctx.beginPath();
  ctx.rect(-width / 2, -height / 2, width, height);
  ctx.fill();
  if (arrow.death) {
    ctx.strokeStyle = "#000000";
    ctx.lineWidth = Math.max(2, r * 0.17);
    ctx.stroke();
  }
  ctx.restore();
}

const BOW_PATH_DATA = "m114.05 30.11c-0.0803 0.74407-0.64894 2.1252 0.91901 3.1704 2.7413 1.8273 9.0233 3.9185 11.991 5.1753 10.039 4.6824 14.447 13.672 14.909 23.6-0.713 6.6337-2.2823 8.9108-4.2522 12.473-2.2641 3.7577-5.1172 7.3068-10.205 9.2368-5.5936 2.1734-11.892 4.4776-12.888 5.525-0.9953 1.1108-1.1385 2.0264-0.81347 3.003 0.46674 1.2346 1.8329 2.0383 1.0661 2.6348-0.47838 0.48093-2.3609-1.7505-2.5721-3.0512-0.44096-2.7157 0.9776-4.6861 3.6794-5.742 4.7609-2.0121 10.509-4.036 13.796-6.6929 3.2945-3.1048 6.628-10.107 6.6585-15.464 0.28839-9.9814-1.8154-15.057-3.3235-16.942-2.8508-4.958-9.0618-6.9388-15.43-10.117-4.6088-2.4494-4.897-2.9946-5.0595-5.3264-0.0552-0.94254 1.4023-4.505 2.5416-4.0908 0.77534 0.29507-0.76917 1.1512-1.0158 2.6073z";
let bowPath;
function drawBowSprite(ctx, radius) {
  if (typeof Path2D !== "undefined") {
    if (bowPath === undefined) {
      try { bowPath = new Path2D(BOW_PATH_DATA); } catch { bowPath = null; }
    }
    if (bowPath) {
      const scale = radius * 4 / 255;
      ctx.save();
      ctx.translate(radius / 2 - 112.13 * scale, -67.526 * scale / 2 - 27.469 * scale);
      ctx.scale(scale, scale);
      ctx.fillStyle = "#e4e4d8";
      ctx.fill(bowPath);
      ctx.restore();
      return;
    }
  }
  ctx.save();
  ctx.strokeStyle = "#e4e4d8";
  ctx.lineWidth = Math.max(2, radius * 0.12);
  ctx.beginPath();
  ctx.arc(radius * 0.55, 0, radius * 0.5, -1.15, 1.15);
  ctx.stroke();
  ctx.restore();
}

function drawSpecialRing(ctx, p, mode, map, scale) {
  if (mode === "Classic") return;
  const radius = p.r + 1 * scale;
  ctx.save();
  ctx.translate(p.x, p.y);
  if (mode === "Grapple" && p.energy < 500) {
    ctx.beginPath();
    ctx.arc(0, 0, radius, 0, TAU);
    ctx.strokeStyle = "rgba(255, 51, 51, 0.5)";
    ctx.lineWidth = 2 * scale;
    ctx.stroke();
  }
  const progress = clamp((p.energy - 500) / 500, 0, 1);
  if (progress > 0 && (mode === "Grapple" || !(p.charge > 0))) {
    ctx.beginPath();
    ctx.arc(0, 0, radius, -Math.PI / 2, -Math.PI / 2 + TAU * progress);
    ctx.strokeStyle = "rgba(255, 255, 255, 0.3)";
    ctx.lineWidth = 2 * scale;
    ctx.stroke();
  } else if (progress > 0 && mode !== "Grapple") {
    // While drawing, the ready ring stays visible (bonk.io does not clear it).
    ctx.beginPath();
    ctx.arc(0, 0, radius, 0, TAU);
    ctx.strokeStyle = "rgba(255, 255, 255, 0.3)";
    ctx.lineWidth = 2 * scale;
    ctx.stroke();
  }
  ctx.restore();
}

// Matches bonk.io's arrow aim graphic from doArrows: the bow SVG sprite sits
// at radius/2, the arrow rectangle slides from radius/2 to well behind the
// ball as charge grows, and thin white string/aim lines connect them.
function drawBowAndAim(ctx, p, mode, scale) {
  const death = mode === "Death Arrows";
  const angle = Math.atan2(p.aim.y, p.aim.x);
  const charge = clamp(p.charge || 0, 0, 1);
  const R = p.r;
  const offset = Math.sqrt(charge * 100) / 4 * R;
  const arrowX = R / 2 - offset;
  const arrowY = -R / 4;
  const arrowW = R;
  const arrowH = R / 2;

  ctx.save();
  ctx.translate(p.x, p.y);
  ctx.rotate(angle);

  drawBowSprite(ctx, R);

  ctx.fillStyle = p.color || "#d32f2f";
  ctx.beginPath();
  ctx.rect(arrowX, arrowY, arrowW, arrowH);
  ctx.fill();
  if (death) {
    ctx.strokeStyle = "#000000";
    ctx.lineWidth = Math.max(1, scale * 0.6);
    ctx.stroke();
  }

  ctx.strokeStyle = "rgba(255, 255, 255, 0.3)";
  ctx.lineWidth = Math.max(1, scale * 0.6);
  ctx.beginPath();
  ctx.moveTo(0.6 * R, -1.6 * R);
  ctx.lineTo(arrowX, -R / 4);
  ctx.moveTo(0.6 * R, 1.6 * R);
  ctx.lineTo(arrowX, R / 4);
  ctx.moveTo(0, 0);
  ctx.lineTo(5 * R, 0);
  ctx.stroke();
  ctx.restore();
}

function drawOutside(ctx, map, p, unit) {
  const r = Math.max(p.r * 0.6, 5 * unit);
  const x = clamp(p.x, r * 2, map.width - r * 2);
  const y = clamp(p.y, r * 2, map.height - r * 2);
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(Math.atan2(p.y - y, p.x - x));
  ctx.beginPath();
  ctx.moveTo(r * 1.6, 0);
  ctx.lineTo(-r, -r);
  ctx.lineTo(-r, r);
  ctx.closePath();
  ctx.fillStyle = p.color;
  ctx.fill();
  ctx.strokeStyle = "#ffffff";
  ctx.lineWidth = Math.max(1.2, unit);
  ctx.stroke();
  ctx.restore();
}

// bonk.io player names: 11 * scaleRatio white text centred below the ball.
function drawName(ctx, player, map, unit) {
  const scale = BONK_SCALE;
  const fontSize = Math.max(11, 11 * scale);
  ctx.save();
  ctx.font = `400 ${fontSize}px ${BONK_NAME_FONT}`;
  const maxWidth = map.width - 12 * unit;
  const x = clamp(player.x + 1, 8 * unit, map.width - 8 * unit);
  const y = clamp(player.y + 1.2 * player.r, 0, map.height - fontSize);
  ctx.textAlign = "center";
  ctx.textBaseline = "top";
  ctx.shadowColor = "rgba(0, 0, 0, 0.3)";
  ctx.shadowBlur = 0;
  ctx.shadowOffsetY = Math.max(1, 3 * scale * 0.6);
  ctx.fillStyle = "#ffffff";
  ctx.fillText(player.name, x, y, maxWidth);
  ctx.restore();
}

function drawMeter(ctx, player, mode, unit) {
  const arrows = mode === "Arrows" || mode === "Death Arrows";
  let label = mode === "Grapple" ? "Grapple" : "Heavy";
  let value = player.energy / 1000;
  if (arrows) {
    label = player.cooldown > 0 ? `Ready in ${player.cooldown.toFixed(1)}s` :
      player.charge > 0 ? `Draw ${Math.round(player.charge * 100)}%` : "Arrow ready";
    value = player.charge || clamp((player.energy - 500) / 500, 0, 1);
  }
  ctx.save();
  ctx.scale(unit, unit);
  ctx.font = `600 11px ${BONK_NAME_FONT}`;
  ctx.fillStyle = "rgba(0, 0, 0, 0.35)";
  ctx.beginPath();
  if (ctx.roundRect) ctx.roundRect(8, 8, 104, 30, 4);
  else ctx.rect(8, 8, 104, 30);
  ctx.fill();
  ctx.fillStyle = "#f1f5f9";
  ctx.textBaseline = "top";
  ctx.textAlign = "left";
  ctx.fillText(label, 15, 13, 90);
  ctx.fillStyle = "rgba(255, 255, 255, 0.18)";
  ctx.fillRect(15, 28, 90, 3);
  ctx.fillStyle = player.cooldown > 0 ? "rgba(255, 255, 255, 0.65)" : "#89c04d";
  ctx.fillRect(15, 28, value * 90, 3);
  ctx.restore();
}

// Matches UltiMafia's real default no-avatar background (UserWidgets.jsx).
export const NO_AVATAR_COLORS = [
  "#fff59d",
  "#ef9a9a",
  "#9fa8da",
  "#ce93d8",
  "#a5d6a7",
  "#f48fb1",
  "#ffcc80",
  "#90deea",
  "#80cbc4",
];

export function noAvatarColor(name) {
  const text = String(name || "");
  if (!text) return NO_AVATAR_COLORS[0];
  let rand = 0;
  for (let i = 0; i < text.length; i++) rand ^= text.charCodeAt(i);
  rand ^= text.charCodeAt(1);
  rand ^= rand << 13;
  rand ^= rand >> 7;
  rand ^= rand << 17;
  rand = Math.abs(rand) / Math.pow(2, 31);
  return NO_AVATAR_COLORS[Math.floor(rand * NO_AVATAR_COLORS.length)];
}

const avatarColorCache = new Map();

function rgbToHex(r, g, b) {
  return `#${((1 << 24) + (r << 16) + (g << 8) + b).toString(16).slice(1)}`;
}

function sampleAvatarColor(img, cacheKey) {
  if (avatarColorCache.has(cacheKey)) return avatarColorCache.get(cacheKey);
  if (typeof document === "undefined" || !img?.naturalWidth) return null;
  try {
    const size = 16;
    const canvas = document.createElement("canvas");
    canvas.width = size;
    canvas.height = size;
    const sctx = canvas.getContext("2d");
    sctx.drawImage(img, 0, 0, size, size);
    const { data } = sctx.getImageData(0, 0, size, size);
    let rSum = 0, gSum = 0, bSum = 0, weightSum = 0;
    let rAll = 0, gAll = 0, bAll = 0, countAll = 0;
    for (let i = 0; i < data.length; i += 4) {
      const a = data[i + 3];
      if (a < 128) continue;
      const r = data[i], g = data[i + 1], b = data[i + 2];
      rAll += r; gAll += g; bAll += b; countAll += 1;
      const max = Math.max(r, g, b);
      const min = Math.min(r, g, b);
      const sat = max === 0 ? 0 : (max - min) / max;
      // Prefer vibrant pixels so avatars on white/black backgrounds pick their real color.
      const weight = sat > 0.12 && max > 35 && min < 235 ? 1 + sat * 3 : 0;
      if (weight > 0) {
        rSum += r * weight; gSum += g * weight; bSum += b * weight; weightSum += weight;
      }
    }
    let hex = null;
    if (weightSum > 0) {
      hex = rgbToHex(Math.round(rSum / weightSum), Math.round(gSum / weightSum), Math.round(bSum / weightSum));
    } else if (countAll > 0) {
      hex = rgbToHex(Math.round(rAll / countAll), Math.round(gAll / countAll), Math.round(bAll / countAll));
    }
    if (hex) avatarColorCache.set(cacheKey, hex);
    return hex;
  } catch {
    return null;
  }
}

export function getAvatarColor(avatarUrl, name, onLoad) {
  if (!avatarUrl) return noAvatarColor(name);
  const img = getCachedAvatar(avatarUrl, onLoad);
  if (img) return sampleAvatarColor(img, avatarUrl) || noAvatarColor(name);
  return noAvatarColor(name);
}

function drawBall(ctx, p, avatarImg, mode, color, teamsEnabled) {
  const scale = BONK_SCALE;
  // Soft drop shadow, 1.5*scaleRatio down-right with 1.05x radius (bonk.io).
  circle(ctx, p.x + 1.5 * scale, p.y + 1.5 * scale, p.r * 1.05);
  ctx.fillStyle = "rgba(0, 0, 0, 0.12)";
  ctx.fill();

  circle(ctx, p.x, p.y, p.r);
  ctx.fillStyle = color;
  ctx.fill();

  if (avatarImg) {
    const diameter = p.r * 2;
    const imgScale = Math.max(diameter / avatarImg.naturalWidth, diameter / avatarImg.naturalHeight);
    const drawW = avatarImg.naturalWidth * imgScale;
    const drawH = avatarImg.naturalHeight * imgScale;
    ctx.save();
    circle(ctx, p.x, p.y, p.r);
    ctx.clip();
    ctx.drawImage(avatarImg, p.x - drawW / 2, p.y - drawH / 2, drawW, drawH);
    ctx.restore();
  }

  if (teamsEnabled && p.team >= 2 && p.team <= 5) {
    circle(ctx, p.x, p.y, p.r);
    ctx.strokeStyle = TEAM_COLORS[p.team] || "#ffffff";
    ctx.lineWidth = 0.15 * p.r;
    ctx.stroke();
  }

  // Heavy outline: bonk.io's white ring fades with remaining heavy energy.
  const heavyVisible = p.heavy && !(p.charge > 0);
  if (heavyVisible) {
    const alpha = Math.max(clamp((p.energy ?? 1000) / 1000, 0, 1), 0.25);
    circle(ctx, p.x, p.y, p.r + 1 * scale);
    ctx.strokeStyle = `rgba(255, 255, 255, ${alpha})`;
    ctx.lineWidth = 2 * scale;
    ctx.stroke();
  }
}

// The simulation clock freezes during countdown and after the match.
function overlayAge(effects, snapshot, now) {
  if (!effects) return 1;
  const key = `${snapshot.round}:${snapshot.phase}:${snapshot.countdownLeft}`;
  if (effects.overlay?.key !== key) effects.overlay = { key, start: now };
  return Math.max(0, now - effects.overlay.start) / 1000;
}

function popScale(age) {
  const remaining = 1 - clamp(age / 0.32, 0, 1);
  return 1 - 0.36 * remaining ** 2 * Math.cos(age * 24);
}

function drawCountdown(ctx, map, count, unit, age) {
  const size = Math.min(map.height / 4.5, Math.max(48 * unit, map.width / 10));
  const pulse = Math.min(1, age / 0.44);
  ctx.translate(map.width / 2, map.height / 2);
  ctx.globalAlpha = 0.7 + 0.3 * Math.min(1, age / 0.1);
  ctx.fillStyle = "rgba(18, 26, 34, 0.62)";
  circle(ctx, 0, 0, size * 0.67);
  ctx.fill();
  ctx.strokeStyle = `rgba(255, 255, 255, ${0.85 * (1 - pulse)})`;
  ctx.lineWidth = size * 0.045;
  circle(ctx, 0, 0, size * (0.67 + 0.4 * pulse * (2 - pulse)));
  ctx.stroke();
  const scale = popScale(age);
  ctx.scale(scale, scale);
  ctx.font = `700 ${size}px ${BONK_NAME_FONT}`;
  ctx.fillStyle = "#fff";
  ctx.textBaseline = "alphabetic";
  const label = String(count);
  const metrics = ctx.measureText(label);
  const ascent = Number.isFinite(metrics.actualBoundingBoxAscent)
    ? metrics.actualBoundingBoxAscent
    : size * 0.72;
  const descent = Number.isFinite(metrics.actualBoundingBoxDescent)
    ? metrics.actualBoundingBoxDescent
    : 0;
  // Center the visible glyph in the circle, not the font's line box.
  ctx.fillText(label, 0, (ascent - descent) / 2);
}

function drawResult(ctx, map, snapshot, selfId, unit, age) {
  const final = snapshot.phase === "ended";
  const team = snapshot.teamScores?.find((item) => item.team === snapshot.winnerTeam);
  const winner = snapshot.players.find((p) => p.id === snapshot.winnerId);
  const self = snapshot.players.find((p) => p.id === selfId);
  const won = team ? self?.team === team.team : self === winner;
  const suffix = final || snapshot.matchOver ? "!" : ` round ${snapshot.round}`;
  let title = final ? "Draw" : `Round ${snapshot.round} draw`;
  if (team) title = `${team.name} team wins${suffix}`;
  else if (winner) title = `${winner.name} ${winner.name === "You" ? "win" : "wins"}${suffix}`;

  const size = final
    ? Math.min(map.height / 11, Math.max(18 * unit, map.width / 24))
    : Math.min(map.height / 14, Math.max(18 * unit, map.width / 30));
  const height = size * (final ? 3 : 1.8);
  const slide = (1 - Math.min(1, age / 0.26)) ** 3;
  const y = final ? map.height / 2 + slide * size : (1.45 - 2.4 * slide) * size;
  ctx.translate(map.width / 2, y);
  ctx.globalAlpha = 1 - slide;
  ctx.fillStyle = "rgba(18, 26, 34, 0.78)";
  ctx.fillRect(-map.width / 2, -height / 2, map.width, height);
  ctx.save();
  const scale = popScale(age);
  ctx.scale(scale, scale);
  ctx.font = `700 ${size}px ${BONK_NAME_FONT}`;
  ctx.fillStyle = "#fff";
  ctx.fillText(title, 0, final ? -size * 0.45 : 0, map.width * 0.91);
  ctx.restore();
  if (final) {
    const reveal = clamp((age - 0.14) / 0.28, 0, 1);
    const personal = self && (team || winner);
    const subtitle = personal ? (won ? "Victory" : "Defeat") : "Match complete";
    ctx.globalAlpha = reveal;
    ctx.fillStyle = personal && won ? BONK_GOLD : "#fff";
    ctx.font = `500 ${size * 0.68}px ${BONK_NAME_FONT}`;
    ctx.fillText(subtitle, 0, size * (0.9 - 0.3 * reveal), map.width * 0.91);
  }
}

// Return whether the overlay needs another frame even on a frozen snapshot.
export function drawScene(ctx, map, snapshot, { selfId, unit = 1, avatarUrls, onAvatarLoad, effects, now = performance.now() } = {}) {
  ctx.save();
  let shakeX = 0;
  let shakeY = 0;
  if (effects && effects.shake.time > 0) {
    shakeX += effects.shake.x;
    shakeY += effects.shake.y;
  }
  if (effects?.impactShake?.active) {
    const impact = bonkShakeOffset(
      effects.impactShake.x,
      effects.impactShake.y,
      effects.impactShake.age
    );
    shakeX += impact.x;
    shakeY += impact.y;
  }
  if (shakeX || shakeY) ctx.translate(shakeX, shakeY);
  const players = snapshot.players.filter((player) => player.alive);
  const scale = BONK_SCALE;
  const teamsEnabled = Boolean(snapshot.teamsEnabled);
  const colorById = new Map(
    snapshot.players.map((p) => [
      p.id,
      teamsEnabled && TEAM_COLORS[p.team]
        ? TEAM_COLORS[p.team]
        : getAvatarColor(avatarUrls?.[p.id], p.name, onAvatarLoad),
    ])
  );
  const capZoneColors = {};
  for (const zone of snapshot.capZones || []) {
    if (zone.ownerId && colorById.has(zone.ownerId)) {
      capZoneColors[zone.i] = colorById.get(zone.ownerId);
    } else if (zone.team && TEAM_COLORS[zone.team]) {
      capZoneColors[zone.i] = TEAM_COLORS[zone.team];
    } else if (teamsEnabled && TEAM_COLORS[zone.o]) {
      capZoneColors[zone.i] = TEAM_COLORS[zone.o];
    }
  }
  drawMap(ctx, map, {
    time: snapshot.t,
    shapeTransforms: snapshot.shapes,
    capZones: snapshot.capZones,
    capZoneColors,
    joints: snapshot.joints,
    vignette: true,
  });
  const self = players.find((p) => p.id === selfId);
  const playing = snapshot.phase === "playing";
  const intermission = snapshot.phase === "intermission";
  const countdown = snapshot.phase === "countdown";
  const live = playing || intermission;
  const r = playerRadius(map);
  if (live && self) {
    const meterUnit = Math.min(unit, map.width / 118, map.height / 44);
    drawMeter(ctx, self, snapshot.mode, meterUnit);
  }

  // Grapple lines are grey translucent lines with a small stroked anchor ring.
  for (const p of players) {
    if (!p.grapple) continue;
    ctx.save();
    ctx.strokeStyle = "rgba(204, 204, 204, 0.5)";
    ctx.lineWidth = 2 * scale;
    ctx.beginPath();
    ctx.moveTo(p.x, p.y);
    ctx.lineTo(p.grapple.x, p.grapple.y);
    ctx.stroke();
    circle(ctx, p.grapple.x, p.grapple.y, 0.2 * p.r);
    ctx.lineWidth = 2 * scale;
    ctx.stroke();
    ctx.restore();
  }

  for (const arrow of snapshot.arrows) {
    drawArrowRect(ctx, arrow, r, colorById.get(arrow.ownerId), unit);
  }

  for (const p of players) {
    const playerColor = colorById.get(p.id);
    if (p.x < 0 || p.x > map.width || p.y < 0 || p.y > map.height) {
      drawOutside(ctx, map, { ...p, color: playerColor }, unit);
      continue;
    }
    if (live) drawSpecialRing(ctx, p, snapshot.mode, map, scale);
    const avatarUrl = avatarUrls?.[p.id];
    const customAvatar = avatarUrl ? getCachedAvatar(avatarUrl, onAvatarLoad) : null;
    const avatarImg = customAvatar || getCachedAvatar(defaultAvatarUrl, onAvatarLoad);
    drawBall(ctx, p, avatarImg, snapshot.mode, playerColor, teamsEnabled);
    if (live && p.charge > 0) {
      drawBowAndAim(ctx, { ...p, color: playerColor }, snapshot.mode, scale);
    }
  }

  drawEffects(ctx, effects);

  for (const p of players) {
    if (p.x < 0 || p.x > map.width || p.y < 0 || p.y > map.height) continue;
    drawName(ctx, p, map, unit);
  }

  ctx.restore();
  if (playing) return false;
  const age = overlayAge(effects, snapshot, now);
  ctx.save();
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  if (countdown) drawCountdown(ctx, map, Math.max(1, snapshot.countdownLeft || 3), unit, age);
  else drawResult(ctx, map, snapshot, selfId, unit, age);
  ctx.restore();
  return age < 0.44;
}
