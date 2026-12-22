import { getShapeTransform, playerRadius } from "shared/bounceMaps";
import { editorHandles } from "./bounceEditor";

const TAU = 2 * Math.PI;
const BONK_INK = "#111111";
const BONK_DEATH_RED = "#d92626";
const BONK_DEATH_OUTLINE = "#5c0d0d";
const BONK_GOLD = "#ffd43b";
const MAX_EXTRAPOLATION = 0.05;
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const lerp = (a, b, t) => a + (b - a) * t;
const lerpAngle = (a, b, t) => a + Math.atan2(Math.sin(b - a), Math.cos(b - a)) * t;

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
  return { ...next, shapes, players, arrows };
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
  ctx.strokeStyle = BONK_INK;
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
      ctx.strokeStyle = BONK_INK;
      ctx.stroke();
    }
  }
  ctx.restore();
}

// Maps, library thumbnails, lobby previews and live games share the paint
// order. Only the editor adds selection, grid and lethal-surface markings.
export function drawMap(ctx, map, options = {}) {
  const { time = 0, showSpawns, selected, editor, grid, shapeTransforms } = options;
  const { canvas } = ctx;
  if (canvas.width !== map.width) canvas.width = map.width;
  if (canvas.height !== map.height) canvas.height = map.height;
  const unit = options.unit || 1;
  ctx.fillStyle = map.background;
  ctx.fillRect(0, 0, map.width, map.height);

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
    ctx.strokeStyle = "rgba(17, 17, 17, 0.12)";
    ctx.lineWidth = unit;
    ctx.stroke();
  }

  for (const shape of map.shapes) {
    ctx.save();
    positionShape(ctx, shapeTransforms?.[shape.id] || getShapeTransform(shape, time));
    shapePath(ctx, shape);
    ctx.fillStyle = shape.color;
    ctx.fill();
    if (editor && (shape.death || shape.decorative)) {
      ctx.setLineDash([5 * unit, 3 * unit]);
      ctx.strokeStyle = shape.death ? BONK_DEATH_RED : "#fff";
      ctx.lineWidth = unit * 2;
      ctx.stroke();
    }
    ctx.restore();
  }

  if (showSpawns || editor) {
    ctx.save();
    const r = playerRadius(map);
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.font = `bold ${r * 1.15}px sans-serif`;
    for (const [i, spawn] of map.spawns.entries()) {
      circle(ctx, spawn.x, spawn.y, r);
      ctx.fillStyle = "rgba(255,255,255,0.82)";
      ctx.fill();
      ctx.strokeStyle = BONK_INK;
      ctx.lineWidth = Math.max(1.5, r / 8);
      ctx.stroke();
      ctx.fillStyle = BONK_INK;
      ctx.fillText(String(i + 1), spawn.x, spawn.y + 1);
    }
    ctx.restore();
  }
  if (editor && selected) drawSelection(ctx, map, selected, unit);
}

// Match bonk.io's native Box2D arrow fixture (ARROW_HALF_WIDTH = 0.5,
// ARROW_HALF_HEIGHT = 0.25 metres, where 1 metre = playerRadius).
function drawArrowRect(ctx, arrow, r, ownerColor, unit) {
  const width = r;
  const height = r * 0.5;
  ctx.save();
  ctx.translate(arrow.x, arrow.y);
  ctx.rotate(arrow.angle);
  ctx.fillStyle = arrow.death ? BONK_DEATH_RED : (ownerColor || "#262626");
  ctx.strokeStyle = arrow.death ? BONK_DEATH_OUTLINE : BONK_INK;
  ctx.lineWidth = Math.max(1.2, Math.min(unit * 1.4, r * 0.1));
  ctx.beginPath();
  ctx.rect(-width / 2, -height / 2, width, height);
  ctx.fill();
  ctx.stroke();
  ctx.restore();
}

function drawAimLine(ctx, p, death, unit) {
  const start = p.r + Math.max(2, p.r * 0.12);
  const length = (1.15 + 2.4 * p.charge) * p.r;
  const endX = p.x + p.aim.x * (start + length);
  const endY = p.y + p.aim.y * (start + length);
  const startX = p.x + p.aim.x * start;
  const startY = p.y + p.aim.y * start;
  const lineWidth = Math.max(2.2, p.r * 0.14);

  ctx.save();
  ctx.lineCap = "round";
  // Subtle light casing keeps the aim line readable over both sky and dark maps.
  ctx.beginPath();
  ctx.moveTo(startX, startY);
  ctx.lineTo(endX, endY);
  ctx.lineWidth = lineWidth + Math.max(1.6, unit * 1.4);
  ctx.strokeStyle = "rgba(255, 255, 255, 0.72)";
  ctx.stroke();

  ctx.beginPath();
  ctx.moveTo(startX, startY);
  ctx.lineTo(endX, endY);
  ctx.lineWidth = lineWidth;
  ctx.strokeStyle = death ? BONK_DEATH_RED : BONK_INK;
  ctx.stroke();

  // Small rectangular sight marker at the tip echoing bonk.io's arrow shape.
  ctx.translate(endX, endY);
  ctx.rotate(Math.atan2(p.aim.y, p.aim.x));
  const tipW = Math.max(5, p.r * 0.36);
  const tipH = Math.max(2.8, p.r * 0.18);
  ctx.fillStyle = death ? BONK_DEATH_RED : (p.color || BONK_INK);
  ctx.strokeStyle = death ? BONK_DEATH_OUTLINE : BONK_INK;
  ctx.lineWidth = Math.max(1, unit * 0.9);
  ctx.beginPath();
  ctx.rect(-tipW / 2, -tipH / 2, tipW, tipH);
  ctx.fill();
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
  ctx.strokeStyle = BONK_INK;
  ctx.lineWidth = Math.max(1.2, unit);
  ctx.stroke();
  ctx.restore();
}

function drawName(ctx, player, map, occupied, unit, self) {
  const fontSize = Math.max(16, 10.5 * unit);
  ctx.font = `${self ? "bold " : ""}${fontSize}px sans-serif`;
  const w = Math.min(ctx.measureText(player.name).width + 6 * unit, map.width - 8 * unit);
  const x = clamp(player.x, w / 2 + unit, map.width - w / 2 - unit);
  const h = fontSize * 1.25;
  const above = player.y - player.r - h * 0.8;
  const below = player.y + player.r + h * 0.8;
  // Avoid covering another disc, a drawn aim line or an earlier label.
  const clear = (y) => y >= h / 2 && y <= map.height - h / 2 &&
    occupied.every((other) => Math.abs(y - other.y) >= (h + other.h) / 2 - 0.01 ||
      Math.abs(x - other.x) >= (w + other.w) / 2);
  let y;
  for (let row = 0; row < 8; row++) {
    y = [above - row * h, below + row * h].find(clear);
    if (y !== undefined) break;
  }
  if (y === undefined) return;
  occupied.push({ x, y, w, h });
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.lineWidth = 2.4 * unit;
  ctx.lineJoin = "round";
  ctx.strokeStyle = "rgba(255,255,255,0.88)";
  ctx.strokeText(player.name, x, y, w);
  ctx.fillStyle = BONK_INK;
  ctx.fillText(player.name, x, y, w);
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
  ctx.font = "bold 11px sans-serif";
  ctx.fillStyle = "rgba(17, 17, 17, 0.82)";
  ctx.beginPath();
  if (ctx.roundRect) ctx.roundRect(6, 6, 102, 30, 4);
  else ctx.rect(6, 6, 102, 30);
  ctx.fill();
  ctx.fillStyle = "#fff";
  ctx.textBaseline = "top";
  ctx.textAlign = "left";
  ctx.fillText(label, 13, 11, 88);
  ctx.fillStyle = "#3f3f46";
  ctx.fillRect(13, 26, 88, 4);
  ctx.fillStyle = player.cooldown > 0 ? BONK_GOLD : "#69db7c";
  ctx.fillRect(13, 26, value * 88, 4);
  ctx.restore();
}

function drawBall(ctx, p, avatarImg) {
  const isHeavy = p.heavy && !p.charge;
  const outerBorder = isHeavy ? p.r * 0.34 : Math.max(1.6, p.r * 0.1);
  const colorRim = Math.max(2, p.r * 0.12);

  // Base fill uses the player's color so missing/transparent avatars stay distinct.
  circle(ctx, p.x, p.y, p.r - outerBorder / 2);
  ctx.fillStyle = p.color;
  ctx.fill();

  if (avatarImg) {
    const innerR = Math.max(2, p.r - outerBorder - (isHeavy ? 0 : colorRim * 0.45));
    const diameter = innerR * 2;
    const scale = Math.max(diameter / avatarImg.naturalWidth, diameter / avatarImg.naturalHeight);
    const drawW = avatarImg.naturalWidth * scale;
    const drawH = avatarImg.naturalHeight * scale;
    ctx.save();
    circle(ctx, p.x, p.y, innerR);
    ctx.clip();
    ctx.drawImage(avatarImg, p.x - drawW / 2, p.y - drawH / 2, drawW, drawH);
    ctx.restore();

    if (!isHeavy) {
      // Subtle colored rim keeps player identity clear around the avatar.
      circle(ctx, p.x, p.y, innerR + colorRim * 0.25);
      ctx.lineWidth = colorRim;
      ctx.strokeStyle = p.color;
      ctx.stroke();
    }
  }

  // Crisp bonk.io outer outline (thick dark ring when Heavy).
  circle(ctx, p.x, p.y, p.r - outerBorder / 2);
  ctx.lineWidth = outerBorder;
  ctx.strokeStyle = BONK_INK;
  ctx.stroke();

  if (p.charge > 0 || p.energy < 1000) {
    ctx.beginPath();
    ctx.arc(p.x, p.y, p.r + 2.5, -Math.PI / 2, -Math.PI / 2 + TAU * (p.charge || p.energy / 1000));
    ctx.lineWidth = 3;
    ctx.strokeStyle = p.charge ? BONK_GOLD : "#fff";
    ctx.stroke();
  }
}

export function drawScene(ctx, map, snapshot, { selfId, unit = 1, avatarUrls, onAvatarLoad } = {}) {
  drawMap(ctx, map, { time: snapshot.t, shapeTransforms: snapshot.shapes });
  const players = snapshot.players.filter((player) => player.alive);
  const colorById = new Map(snapshot.players.map((p) => [p.id, p.color]));
  const self = players.find((p) => p.id === selfId);
  const playing = snapshot.phase === "playing";
  const occupied = [];
  const names = [];
  const r = playerRadius(map);
  ctx.save();
  if (playing && self) {
    const meterUnit = Math.min(unit, map.width / 114, map.height / 42);
    drawMeter(ctx, self, snapshot.mode, meterUnit);
    occupied.push({ x: 57 * meterUnit, y: 21 * meterUnit, w: 102 * meterUnit, h: 30 * meterUnit });
  }
  for (const p of players) {
    if (!p.grapple) continue;
    ctx.lineWidth = Math.max(3, unit);
    ctx.strokeStyle = BONK_INK;
    ctx.beginPath();
    ctx.moveTo(p.x, p.y);
    ctx.lineTo(p.grapple.x, p.grapple.y);
    ctx.stroke();
    circle(ctx, p.grapple.x, p.grapple.y, Math.max(4, unit * 2.5));
    ctx.fillStyle = BONK_INK;
    ctx.fill();
  }

  for (const arrow of snapshot.arrows) {
    drawArrowRect(ctx, arrow, r, colorById.get(arrow.ownerId), unit);
  }
  for (const p of players) {
    if (p.x < 0 || p.x > map.width || p.y < 0 || p.y > map.height) {
      drawOutside(ctx, map, p, unit);
      continue;
    }
    if (playing && p.charge > 0) {
      drawAimLine(ctx, p, snapshot.mode === "Death Arrows", unit);
      const length = (1.2 + 2.4 * p.charge) * p.r;
      occupied.push({
        x: p.x + p.aim.x * (p.r + length / 2), y: p.y + p.aim.y * (p.r + length / 2),
        w: (Math.abs(p.aim.x) + 0.35) * length, h: (Math.abs(p.aim.y) + 0.35) * length,
      });
    }
    const avatarUrl = avatarUrls?.[p.id];
    const avatarImg = avatarUrl ? getCachedAvatar(avatarUrl, onAvatarLoad) : null;
    drawBall(ctx, p, avatarImg);
    occupied.push({ x: p.x, y: p.y, w: 2 * p.r, h: 2 * p.r });
    if (p === self) names.unshift(p);
    else names.push(p);
  }

  if (playing) {
    for (const p of names) drawName(ctx, p, map, occupied, unit, p === self);
  } else {
    const winner = players.find((p) => p.id === snapshot.winnerId);
    const ended = snapshot.phase === "ended" || snapshot.matchOver;
    const title = winner ? `${winner.name} wins${ended ? "!" : ` round ${snapshot.round}`}` :
      `Round ${snapshot.round} draw`;
    const subtitle = ended ? "Match complete" : `Next round in ${Math.ceil(snapshot.intermissionTimeLeft)}`;
    const center = map.height / 2;
    const size = Math.min(map.height / 11, Math.max(18 * unit, map.width / 24));
    ctx.fillStyle = "rgba(17, 17, 17, 0.84)";
    ctx.fillRect(0, center - 1.5 * size, map.width, 3 * size);
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillStyle = "#fff";
    ctx.font = `bold ${size}px sans-serif`;
    ctx.fillText(title, map.width / 2, center - size / 2, map.width * 0.94);
    ctx.font = `${size * 0.65}px sans-serif`;
    ctx.fillText(subtitle, map.width / 2, center + size * 0.6, map.width * 0.94);
  }
  ctx.restore();
}
