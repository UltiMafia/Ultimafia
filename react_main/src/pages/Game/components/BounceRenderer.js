import { getShapeTransform } from "shared/bounceMaps";

function pathShape(ctx, shape) {
  if (shape.type === "rect") {
    const w = shape.width;
    const h = shape.height;
    ctx.beginPath();
    ctx.rect(-w / 2, -h / 2, w, h);
  } else if (shape.type === "circle") {
    ctx.beginPath();
    ctx.arc(0, 0, shape.radius, 0, Math.PI * 2);
  } else if (shape.type === "poly") {
    ctx.beginPath();
    shape.points.forEach(([x, y], index) => {
      if (index === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.closePath();
  }
}

function drawHazard(ctx, shape) {
  pathShape(ctx, shape);
  ctx.fillStyle = "#c92a2a";
  ctx.fill();
  ctx.save();
  ctx.clip();
  ctx.strokeStyle = "rgba(255, 212, 59, 0.65)";
  ctx.lineWidth = 8;
  const extent =
    shape.type === "circle"
      ? shape.radius * 2
      : shape.type === "rect"
      ? Math.max(shape.width, shape.height)
      : 400;
  for (let x = -extent; x < extent; x += 26) {
    ctx.beginPath();
    ctx.moveTo(x, -extent);
    ctx.lineTo(x + extent, extent);
    ctx.stroke();
  }
  ctx.restore();
  pathShape(ctx, shape);
  ctx.strokeStyle = "#ff8787";
  ctx.lineWidth = 3;
  ctx.stroke();
}

function drawPlatform(ctx, shape, time, shapeTransforms) {
  let tf = getShapeTransform(shape, time);
  if (shapeTransforms && shapeTransforms[shape.id]) {
    const o = shapeTransforms[shape.id];
    tf = {
      x: o.x,
      y: o.y,
      angle: o.angle || 0,
      scale: o.scale == null ? 1 : o.scale,
      scaleX: o.scaleX == null ? o.scale : o.scaleX,
      scaleY: o.scaleY == null ? o.scale : o.scaleY,
    };
  }
  ctx.save();
  ctx.translate(tf.x, tf.y);
  ctx.rotate(tf.angle || 0);
  const scaleX = tf.scaleX == null ? (tf.scale == null ? 1 : tf.scale) : tf.scaleX;
  const scaleY = tf.scaleY == null ? (tf.scale == null ? 1 : tf.scale) : tf.scaleY;
  if (scaleX !== 1 || scaleY !== 1) ctx.scale(scaleX, scaleY);

  if (shape.death) {
    drawHazard(ctx, shape);
    ctx.restore();
    return;
  }

  // Soft drop shadow underneath the platform.
  ctx.save();
  ctx.translate(0, 5);
  pathShape(ctx, shape);
  ctx.fillStyle = "rgba(0, 0, 0, 0.35)";
  ctx.fill();
  ctx.restore();

  pathShape(ctx, shape);
  ctx.fillStyle = shape.color || "#5c7cfa";
  ctx.fill();

  // Bouncy platforms get a bright inner trim; normal platforms a top light.
  ctx.save();
  ctx.clip();
  if ((shape.bounce || 0) >= 0.75) {
    ctx.strokeStyle = "rgba(255, 255, 255, 0.7)";
    ctx.lineWidth = 5;
    pathShape(ctx, shape);
    ctx.stroke();
  } else {
    ctx.fillStyle = "rgba(255, 255, 255, 0.16)";
    if (shape.type === "rect") {
      ctx.fillRect(
        -shape.width / 2,
        -shape.height / 2,
        shape.width,
        Math.max(3, shape.height * 0.32)
      );
    } else if (shape.type === "circle") {
      ctx.beginPath();
      ctx.arc(-shape.radius * 0.25, -shape.radius * 0.3, shape.radius * 0.55, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.restore();

  pathShape(ctx, shape);
  ctx.strokeStyle = "rgba(0, 0, 0, 0.45)";
  ctx.lineWidth = 3;
  ctx.stroke();

  ctx.restore();
}

export function drawMap(ctx, map, options = {}) {
  const {
    time = 0,
    showSpawns = false,
    selected,
    editor = false,
    grid = true,
    shapeTransforms,
  } = options;
  const canvas = ctx.canvas;
  if (canvas.width !== map.width) canvas.width = map.width;
  if (canvas.height !== map.height) canvas.height = map.height;

  // Background.
  const gradient = ctx.createLinearGradient(0, 0, 0, map.height);
  gradient.addColorStop(0, "#2b4152");
  gradient.addColorStop(1, "#243846");
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, map.width, map.height);

  if (grid) {
    ctx.save();
    ctx.strokeStyle = "rgba(120, 140, 190, 0.08)";
    ctx.lineWidth = 1;
    for (let x = 0; x <= map.width; x += 50) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, map.height);
      ctx.stroke();
    }
    for (let y = 0; y <= map.height; y += 50) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(map.width, y);
      ctx.stroke();
    }
    ctx.restore();
  }

  // Map boundary.
  ctx.strokeStyle = "rgba(130, 150, 210, 0.35)";
  ctx.lineWidth = 4;
  ctx.strokeRect(2, 2, map.width - 4, map.height - 4);

  for (const shape of map.shapes) {
    drawPlatform(ctx, shape, time, shapeTransforms);
  }

  if (showSpawns || editor) {
    (map.spawns || []).forEach((spawn, index) => {
      ctx.save();
      ctx.translate(spawn.x, spawn.y);
      ctx.beginPath();
      ctx.arc(0, 0, 20, 0, Math.PI * 2);
      ctx.fillStyle = "rgba(255, 255, 255, 0.12)";
      ctx.fill();
      ctx.setLineDash([6, 5]);
      ctx.strokeStyle = "rgba(255, 255, 255, 0.7)";
      ctx.lineWidth = 2.5;
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = "#ffffff";
      ctx.font = "bold 16px sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(String(index + 1), 0, 1);
      ctx.restore();
    });
  }

  if (editor && selected) {
    ctx.save();
    if (selected.kind === "spawn") {
      const spawn = map.spawns[selected.index];
      if (spawn) {
        ctx.beginPath();
        ctx.arc(spawn.x, spawn.y, 24, 0, Math.PI * 2);
        ctx.strokeStyle = "#ffd43b";
        ctx.lineWidth = 4;
        ctx.setLineDash([7, 5]);
        ctx.stroke();
      }
    } else {
      const shape = map.shapes.find((s) => s.id === selected.id);
      if (shape) {
        const tf = getShapeTransform(shape, 0);
        ctx.translate(tf.x, tf.y);
        ctx.rotate(tf.angle || 0);
        pathShape(ctx, shape);
        ctx.strokeStyle = "#ffd43b";
        ctx.lineWidth = 5;
        ctx.setLineDash([10, 6]);
        ctx.stroke();
      }
    }
    ctx.restore();
  }
}

export function drawScene(ctx, map, snapshot, options = {}) {
  if (!map) return;
  const { selfId, showSpawns = false } = options;
  drawMap(ctx, map, {
    time: snapshot ? snapshot.t : 0,
    showSpawns,
    grid: false,
    shapeTransforms: snapshot ? snapshot.shapes : null,
  });
  if (!snapshot) return;

  // Grapple ropes.
  for (const player of snapshot.players || []) {
    if (!player.grapple || !player.alive) continue;
    ctx.save();
    ctx.strokeStyle = "rgba(220, 230, 255, 0.85)";
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(player.x, player.y);
    ctx.lineTo(player.grapple.x, player.grapple.y);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(player.grapple.x, player.grapple.y, 7, 0, Math.PI * 2);
    ctx.fillStyle = "#ffd43b";
    ctx.fill();
    ctx.restore();
  }

  // Arrows.
  for (const arrow of snapshot.arrows || []) {
    const speed = Math.hypot(arrow.vx, arrow.vy) || 1;
    const nx = arrow.vx / speed;
    const ny = arrow.vy / speed;
    const tail = 28 + arrow.charge * 22;
    ctx.save();
    ctx.strokeStyle = arrow.death ? "#ff6b6b" : "#ffd43b";
    ctx.lineWidth = arrow.death ? 7 : 5;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(arrow.x - nx * tail, arrow.y - ny * tail);
    ctx.lineTo(arrow.x, arrow.y);
    ctx.stroke();

    ctx.translate(arrow.x, arrow.y);
    ctx.rotate(Math.atan2(ny, nx));
    ctx.beginPath();
    ctx.moveTo(14, 0);
    ctx.lineTo(-6, -9);
    ctx.lineTo(-6, 9);
    ctx.closePath();
    ctx.fillStyle = arrow.death ? "#ff8787" : "#ffe066";
    ctx.fill();
    ctx.restore();
  }

  // Players.
  for (const player of snapshot.players || []) {
    if (!player.alive) continue;
    const isSelf = player.id === selfId;

    ctx.save();
    if (player.grapple) {
      // no additional state
    }

    // Aim line while charging arrows or aiming the grapple.
    if (
      player.special &&
      (snapshot.mode === "Arrows" ||
        snapshot.mode === "Death Arrows" ||
        snapshot.mode === "Grapple")
    ) {
      ctx.save();
      ctx.strokeStyle =
        snapshot.mode === "Grapple"
          ? "rgba(160, 220, 255, 0.5)"
          : snapshot.mode === "Death Arrows"
          ? "rgba(255, 107, 107, 0.7)"
          : "rgba(255, 212, 59, 0.65)";
      ctx.lineWidth = 3;
      ctx.setLineDash([9, 7]);
      ctx.beginPath();
      ctx.moveTo(player.x + (player.aim?.x || 0) * (player.r + 4), player.y + (player.aim?.y || 0) * (player.r + 4));
      ctx.lineTo(player.x + (player.aim?.x || 0) * 160, player.y + (player.aim?.y || 0) * 160);
      ctx.stroke();
      ctx.restore();
    }

    // Ground shadow.
    ctx.beginPath();
    ctx.ellipse(player.x + 3, player.y + player.r * 0.72, player.r * 0.95, player.r * 0.35, 0, 0, Math.PI * 2);
    ctx.fillStyle = "rgba(0, 0, 0, 0.3)";
    ctx.fill();

    ctx.beginPath();
    ctx.arc(player.x, player.y, player.r, 0, Math.PI * 2);
    ctx.fillStyle = player.color;
    ctx.fill();

    if (player.heavy) {
      ctx.lineWidth = 7;
      ctx.strokeStyle = "#212529";
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(player.x, player.y, player.r - 5, 0, Math.PI * 2);
      ctx.fillStyle = "rgba(0, 0, 0, 0.25)";
      ctx.fill();
    } else {
      ctx.lineWidth = 4;
      ctx.strokeStyle = isSelf ? "#ffffff" : "rgba(0, 0, 0, 0.45)";
      ctx.stroke();
    }

    // Highlight.
    ctx.beginPath();
    ctx.arc(player.x - player.r * 0.3, player.y - player.r * 0.35, player.r * 0.32, 0, Math.PI * 2);
    ctx.fillStyle = "rgba(255, 255, 255, 0.45)";
    ctx.fill();

    // Charge ring (arrows / death arrows).
    if (
      (snapshot.mode === "Arrows" || snapshot.mode === "Death Arrows") &&
      player.charge > 0
    ) {
      ctx.beginPath();
      ctx.arc(
        player.x,
        player.y,
        player.r + 9,
        -Math.PI / 2,
        -Math.PI / 2 + Math.PI * 2 * Math.min(1, player.charge)
      );
      ctx.strokeStyle = snapshot.mode === "Death Arrows" ? "#ff6b6b" : "#ffd43b";
      ctx.lineWidth = 5;
      ctx.lineCap = "round";
      ctx.stroke();
    }

    // Name tag.
    ctx.font = "bold 18px sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "bottom";
    ctx.lineWidth = 4;
    ctx.strokeStyle = "rgba(0, 0, 0, 0.8)";
    ctx.strokeText(player.name, player.x, player.y - player.r - 8);
    ctx.fillStyle = isSelf ? "#ffe066" : "#ffffff";
    ctx.fillText(player.name, player.x, player.y - player.r - 8);
    ctx.restore();
  }

  // Eliminated players are shown faintly as knocked-out markers.
  for (const player of snapshot.players || []) {
    if (player.alive) continue;
    ctx.save();
    ctx.globalAlpha = 0.35;
    ctx.beginPath();
    ctx.arc(player.x, player.y, player.r, 0, Math.PI * 2);
    ctx.fillStyle = "#495057";
    ctx.fill();
    ctx.strokeStyle = "#adb5bd";
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(player.x - player.r * 0.5, player.y - player.r * 0.5);
    ctx.lineTo(player.x + player.r * 0.5, player.y + player.r * 0.5);
    ctx.moveTo(player.x + player.r * 0.5, player.y - player.r * 0.5);
    ctx.lineTo(player.x - player.r * 0.5, player.y + player.r * 0.5);
    ctx.stroke();
    ctx.restore();
  }

  // Phase banner.
  if (snapshot.phase === "intermission" || snapshot.phase === "ended") {
    ctx.save();
    ctx.fillStyle = "rgba(5, 8, 18, 0.72)";
    ctx.fillRect(0, map.height / 2 - 96, map.width, 192);
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillStyle = "#ffffff";

    const winner = (snapshot.players || []).find(
      (p) => p.id === snapshot.winnerId
    );
    let title;
    let subtitle;
    if (snapshot.phase === "ended") {
      const leaders = (snapshot.players || []).filter(
        (p) => p.roundWins === snapshot.roundsToWin
      );
      title = "Match Over";
      subtitle = leaders.length
        ? `${leaders.map((p) => p.name).join(" & ")} win${leaders.length === 1 ? "s" : ""}!`
        : "No winner";
    } else if (snapshot.matchOver) {
      title = winner ? `${winner.name} wins!` : `Round ${snapshot.round} draw`;
      subtitle = "Match point";
    } else {
      title = winner ? `${winner.name} wins round ${snapshot.round}` : `Round ${snapshot.round} draw`;
      subtitle = `Next round in ${Math.ceil(snapshot.intermissionTimeLeft || 0)}`;
    }

    ctx.font = "bold 56px sans-serif";
    ctx.fillText(title, map.width / 2, map.height / 2 - 26);
    ctx.font = "bold 30px sans-serif";
    ctx.fillStyle = "#ffd43b";
    ctx.fillText(subtitle, map.width / 2, map.height / 2 + 42);
    ctx.restore();
  }
}
