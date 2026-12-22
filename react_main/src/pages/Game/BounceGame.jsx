import React, { useCallback, useContext, useEffect, useRef, useState } from "react";
import { Button, Stack, Typography } from "@mui/material";

import {
  useSocketListeners,
  ThreePanelLayout,
  TopBar,
  TextMeetingLayout,
  PlayerList,
  SettingsMenu,
  MobileLayout,
  GameTypeContext,
  ActionList,
} from "./Game";
import { GameContext } from "../../Contexts";
import { useIsPhoneDevice } from "hooks/useIsPhoneDevice";
import {
  BOUNCE_MODE_INFO,
  DEFAULT_MAPS,
  encodeMapCode,
} from "shared/bounceMaps";
import { drawScene, drawMap } from "./components/BounceRenderer";
import BounceMapEditor from "./components/BounceMapEditor";

import "css/game.css";
import "css/gameBounce.css";

const KEY_BINDINGS = {
  ArrowUp: "up",
  KeyW: "up",
  ArrowDown: "down",
  KeyS: "down",
  ArrowLeft: "left",
  KeyA: "left",
  ArrowRight: "right",
  KeyD: "right",
  KeyX: "heavy",
  Space: "heavy",
  KeyZ: "special",
};

const INTERP_DELAY = 0.045;
const MAX_EXTRAPOLATION = 0.05;

function isTypingTarget(target) {
  if (!target) return false;
  const tag = target.tagName;
  return (
    tag === "INPUT" ||
    tag === "TEXTAREA" ||
    tag === "SELECT" ||
    target.isContentEditable === true
  );
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function lerpAngle(a, b, t) {
  let diff = b - a;
  while (diff > Math.PI) diff -= Math.PI * 2;
  while (diff < -Math.PI) diff += Math.PI * 2;
  return a + diff * t;
}

function interpolateSnapshots(prev, next, alpha, renderT) {
  const out = {
    ...next,
    t: renderT,
    shapes: {},
    players: [],
    arrows: [],
  };
  const dt = renderT - next.t;
  const extrapolate = dt > 0 ? Math.min(MAX_EXTRAPOLATION, dt) : 0;

  const shapeIds = new Set([
    ...Object.keys(prev.shapes || {}),
    ...Object.keys(next.shapes || {}),
  ]);
  for (const id of shapeIds) {
    const a = prev.shapes?.[id];
    const b = next.shapes?.[id];
    if (a && b) {
      out.shapes[id] = {
        x: lerp(a.x, b.x, alpha),
        y: lerp(a.y, b.y, alpha),
        angle: lerpAngle(a.angle || 0, b.angle || 0, alpha),
        scale: lerp(a.scale ?? 1, b.scale ?? 1, alpha),
        scaleX: lerp(a.scaleX ?? a.scale ?? 1, b.scaleX ?? b.scale ?? 1, alpha),
        scaleY: lerp(a.scaleY ?? a.scale ?? 1, b.scaleY ?? b.scale ?? 1, alpha),
      };
    } else {
      out.shapes[id] = b || a;
    }
  }

  const prevPlayers = new Map((prev.players || []).map((p) => [p.id, p]));
  for (const p of next.players || []) {
    const a = prevPlayers.get(p.id) || p;
    const x = lerp(a.x, p.x, alpha) + (p.alive ? p.vx * extrapolate : 0);
    const y = lerp(a.y, p.y, alpha) + (p.alive ? p.vy * extrapolate : 0);
    const grapple =
      a.grapple && p.grapple
        ? {
            x: lerp(a.grapple.x, p.grapple.x, alpha),
            y: lerp(a.grapple.y, p.grapple.y, alpha),
            ropeLen: lerp(a.grapple.ropeLen, p.grapple.ropeLen, alpha),
          }
        : p.grapple || a.grapple || null;
    out.players.push({
      ...p,
      x,
      y,
      vx: lerp(a.vx || 0, p.vx || 0, alpha),
      vy: lerp(a.vy || 0, p.vy || 0, alpha),
      charge: lerp(a.charge || 0, p.charge || 0, alpha),
      grapple,
      heavy: p.heavy,
      special: p.special,
      aim: p.aim || a.aim,
    });
  }

  const prevArrows = new Map((prev.arrows || []).map((a) => [a.id, a]));
  for (const arrow of next.arrows || []) {
    const a = prevArrows.get(arrow.id);
    if (a) {
      out.arrows.push({
        ...arrow,
        x: lerp(a.x, arrow.x, alpha) + arrow.vx * extrapolate,
        y: lerp(a.y, arrow.y, alpha) + arrow.vy * extrapolate,
    });
    } else {
      out.arrows.push({ ...arrow });
    }
  }

  return out;
}

function BounceHoldButton({ action, label, className, onHold }) {
  return (
    <button
      type="button"
      className={`bounce-touch-btn ${className || ""}`}
      onPointerDown={(event) => {
        event.preventDefault();
        onHold(action, true);
      }}
      onPointerUp={(event) => {
        event.preventDefault();
        onHold(action, false);
      }}
      onPointerLeave={() => onHold(action, false)}
      onPointerCancel={() => onHold(action, false)}
    >
      {label}
    </button>
  );
}

export default function BounceGame() {
  const game = useContext(GameContext);
  const isPhoneDevice = useIsPhoneDevice();
  const socket = game.socket;

  const [init, setInit] = useState(null);
  const [editorOpen, setEditorOpen] = useState(false);

  useSocketListeners(
    (socket) => {
      socket.on("bounceInit", (payload) => {
        if (payload && payload.map) setInit(payload);
      });
    },
    socket
  );

  const history = game.history;
  const updateStateViewing = game.updateStateViewing;
  const currentStateInfo = history?.states?.[history.currentState];
  const extraInfo = currentStateInfo?.extraInfo || {};
  const finished = Boolean(game.finished);
  const inMatch = history.currentState >= 0 && !finished;
  const isHost =
    game.isParticipant && game.players?.[game.self]?.userId === game.hostId;

  useEffect(() => {
    updateStateViewing({ type: "current" });
  }, [history.currentState]);

  useEffect(() => {
    if (game.review) updateStateViewing({ type: "current" });
  }, []);

  const map = init?.map || DEFAULT_MAPS[0];
  const mode = init?.mode || extraInfo.mode || "Classic";
  const roundsToWin = init?.roundsToWin || extraInfo.roundsToWin || 3;
  const roundTime = init?.roundTime ?? extraInfo.roundTime ?? 0;

  const openEditor = () => setEditorOpen(true);
  const closeEditor = () => setEditorOpen(false);

  function useMapInLobby(nextMap) {
    if (!isHost || inMatch || finished) return;
    socket.send("bounceSetMap", { mapCode: encodeMapCode(nextMap) });
    setEditorOpen(false);
  }

  const centerContent = (
    <div className="bounce-stage">
      {editorOpen ? (
        <BounceMapEditor
          initialMap={map}
          canUseInLobby={isHost && !inMatch && !finished}
          onUseInLobby={useMapInLobby}
          onClose={closeEditor}
        />
      ) : (
        <BounceLiveCenter
          game={game}
          map={map}
          mode={mode}
          roundsToWin={roundsToWin}
          roundTime={roundTime}
          finished={finished}
          inMatch={inMatch}
          canEdit={!inMatch && !finished && !game.review}
          onOpenEditor={openEditor}
          isPhoneDevice={isPhoneDevice}
        />
      )}
    </div>
  );

  const leftContent = (
    <>
      <PlayerList />
      <ActionList
        meetingFilter={(m) => m.name === "Vote Kick"}
        hideIfEmpty
        scrollable={false}
      />
      <SettingsMenu />
    </>
  );

  return (
    <GameTypeContext.Provider value={{ singleState: true }}>
      <TopBar />
      <ThreePanelLayout
        className="bounce-layout"
        leftPanelContent={leftContent}
        centerPanelContent={centerContent}
        rightPanelContent={<TextMeetingLayout />}
      />
      <MobileLayout
        chatTab
        hideInfoTab
        outerLeftNavigationProps={{
          label: "Info",
          value: "players",
          icon: <i className="fas fa-info" />,
        }}
        outerLeftContent={leftContent}
        innerRightContent={centerContent}
        innerRightNavigationProps={{
          label: "Arena",
          value: "actions",
          icon: <i className="fas fa-circle" />,
        }}
      />
    </GameTypeContext.Provider>
  );
}

function BounceLiveCenter({
  game,
  map,
  mode,
  roundsToWin,
  roundTime,
  finished,
  inMatch,
  canEdit,
  onOpenEditor,
  isPhoneDevice,
}) {
  const snapshotsRef = useRef([]);
  const [uiSnapshot, setUiSnapshot] = useState(null);
  const uiKeyRef = useRef("");
  const socket = game.socket;

  const pushSnapshot = useCallback((payload) => {
    if (!payload || typeof payload !== "object") return;
    const now = performance.now() / 1000;
    const entry = {
      t: Number(payload.t) || 0,
      arrival: now,
      data: payload,
    };
    const history = snapshotsRef.current;
    history.push(entry);
    if (history.length > 180) history.splice(0, history.length - 120);

    const ui = {
      phase: payload.phase,
      round: payload.round,
      roundsToWin: payload.roundsToWin,
      matchOver: payload.matchOver,
      roundTimeLeft:
        payload.roundTimeLeft != null ? Math.ceil(payload.roundTimeLeft) : null,
      intermissionTimeLeft:
        payload.phase === "intermission"
          ? Math.ceil(payload.intermissionTimeLeft || 0)
          : 0,
      winnerId: payload.winnerId,
      players: (payload.players || []).map((p) => ({
        id: p.id,
        name: p.name,
        color: p.color,
        roundWins: p.roundWins,
        alive: p.alive,
      })),
    };
    const key = JSON.stringify(ui);
    if (key !== uiKeyRef.current) {
      uiKeyRef.current = key;
      setUiSnapshot(ui);
    }
  }, []);

  useSocketListeners(
    (socket) => {
      socket.on("bounceState", pushSnapshot);
    },
    socket
  );

  const modeInfo = BOUNCE_MODE_INFO[mode] || BOUNCE_MODE_INFO.Classic;
  const canControl = game.isParticipant && inMatch && !game.review;

  return (
    <>
      <BounceHeader
        map={map}
        mode={mode}
        roundsToWin={roundsToWin}
        roundTime={roundTime}
        snapshot={uiSnapshot}
        finished={finished}
        inMatch={inMatch}
        canEdit={canEdit}
        onOpenEditor={onOpenEditor}
      />
      <div className="bounce-canvas-wrap">
        <BounceCanvasStage
          map={map}
          snapshotsRef={snapshotsRef}
          mode={mode}
          selfId={game.self}
          canControl={canControl}
          socket={socket}
          showSpawns={!inMatch}
          modeInfo={modeInfo}
          isPhoneDevice={isPhoneDevice && canControl}
        />
        {!inMatch && !game.review && (
          <div className="bounce-pregame-overlay">
            <Typography variant="h5">
              {finished ? "Match complete" : "Waiting to start"}
            </Typography>
            <Typography variant="body2">{modeInfo.description}</Typography>
            <Typography variant="body2" color="text.secondary">
              Map: {map.name} by {map.author}
            </Typography>
          </div>
        )}
      </div>
      {inMatch && canControl && (
        <Typography variant="caption" className="bounce-controls-hint">
          {isPhoneDevice
            ? "Use the on-screen controls; drag on the arena to aim. Z / special charges arrows or fires the grapple."
            : "Move: Arrow keys / WASD · Heavy: X or Space · Special: hold Z or left-click (aim with mouse) · Click chat to talk, Esc returns to the arena."}
        </Typography>
      )}
      <Typography variant="caption" className="bounce-credits">
        Inspired by bonk.io by Chaz. Physics runs bonk.io's native Box2DWeb
        solver and 30 Hz constants (github.com/bonk-io/bonk1-box2d, Box2DFlash
        by Boris the Brave). Bundled maps use decoded original bonk.io maps by
        Crabiki, Official, JonesReal, Fantao and Chaz.
      </Typography>
    </>
  );
}

function BounceHeader({
  map,
  mode,
  roundsToWin,
  roundTime,
  snapshot,
  finished,
  inMatch,
  canEdit,
  onOpenEditor,
}) {
  const players = snapshot?.players || [];
  const scoreOrder = [...players].sort(
    (a, b) => b.roundWins - a.roundWins || a.name.localeCompare(b.name)
  );
  const timeLeft =
    snapshot && snapshot.roundTimeLeft != null && inMatch
      ? snapshot.roundTimeLeft
      : null;

  return (
    <div className="bounce-header">
      <div className="bounce-header-top">
        <div>
          <Typography variant="h6" component="div">
            Bounce · {mode}
          </Typography>
          <Typography variant="caption" color="text.secondary">
            {map.name} by {map.author}
            {roundTime ? ` · ${roundTime}s rounds` : " · no round timer"}
            {` · first to ${roundsToWin}`}
          </Typography>
        </div>
        <Stack direction="row" spacing={1} alignItems="center">
          {inMatch && snapshot && (
            <div className="bounce-round-pill">
              Round {snapshot.round}
              {timeLeft != null ? ` · ${timeLeft}s` : ""}
            </div>
          )}
          {canEdit && (
            <Button size="small" variant="outlined" onClick={onOpenEditor}>
              Map editor
            </Button>
          )}
        </Stack>
      </div>
      {players.length > 0 && (
        <div className="bounce-scoreboard">
          {scoreOrder.map((player) => (
            <div
              key={player.id}
              className={`bounce-score-chip${player.alive ? "" : " bounce-score-chip-out"}`}
            >
              <span
                className="bounce-score-dot"
                style={{ backgroundColor: player.color }}
              />
              <span className="bounce-score-name">{player.name}</span>
              <span className="bounce-score-wins">
                {player.roundWins}
                {finished || snapshot?.phase === "ended" ? " ★" : ""}
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function BounceCanvasStage({
  map,
  snapshotsRef,
  mode,
  selfId,
  canControl,
  socket,
  showSpawns,
  modeInfo,
  isPhoneDevice,
}) {
  const canvasRef = useRef(null);

  const inputRef = useRef({
    up: false,
    down: false,
    left: false,
    right: false,
    heavy: false,
    special: false,
    aimX: 1,
    aimY: 0,
  });
  const lastSentRef = useRef("");
  const lastAimSentRef = useRef(0);
  const pointerDownRef = useRef(false);
  const chatIntentRef = useRef(false);
  const smoothOffsetRef = useRef(null);

  const sendInput = useCallback(
    (force = false) => {
      if (!canControl || !socket) return;
      const payload = { ...inputRef.current };
      const key = `${payload.up}|${payload.down}|${payload.left}|${payload.right}|${payload.heavy}|${payload.special}|${payload.aimX.toFixed(2)}|${payload.aimY.toFixed(2)}`;
      if (!force && key === lastSentRef.current) return;
      lastSentRef.current = key;
      socket.send("bounceInput", payload);
    },
    [canControl, socket]
  );

  // Smooth 60 FPS render loop with snapshot interpolation.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    let raf = 0;
    let disposed = false;

    const render = () => {
      if (disposed) return;
      raf = requestAnimationFrame(render);
      const ctx = canvas.getContext("2d");
      const history = snapshotsRef.current;
      if (!history || history.length === 0) {
        drawMap(ctx, map, { time: 0, showSpawns: true, grid: true });
        return;
      }

      const latest = history[history.length - 1];
      const now = performance.now() / 1000;
      const offset = latest.t - latest.arrival;
      if (smoothOffsetRef.current == null) {
        smoothOffsetRef.current = offset;
      } else {
        const diff = offset - smoothOffsetRef.current;
        if (Math.abs(diff) > 0.25) smoothOffsetRef.current = offset;
        else smoothOffsetRef.current += diff * 0.08;
      }
      const renderT = now + smoothOffsetRef.current - INTERP_DELAY;

      let prev = history[0];
      let next = history[history.length - 1];
      if (renderT <= prev.t) {
        next = prev;
      } else if (renderT < next.t) {
        for (let i = history.length - 1; i > 0; i--) {
          if (history[i - 1].t <= renderT) {
            prev = history[i - 1];
            next = history[i];
            break;
          }
        }
      } else {
        prev =
          history.length > 1 ? history[history.length - 2] : history[0];
      }

      const span = next.t - prev.t;
      const alpha = span > 0 ? Math.max(0, Math.min(1, (renderT - prev.t) / span)) : 0;
      const scene = interpolateSnapshots(prev.data, next.data, alpha, renderT);
      drawScene(ctx, map, scene, { selfId, showSpawns });
    };

    raf = requestAnimationFrame(render);
    return () => {
      disposed = true;
      cancelAnimationFrame(raf);
    };
  }, [map, selfId, showSpawns, snapshotsRef]);

  // Pull the latest authoritative snapshot for aiming / self position.
  const getLatest = useCallback(() => {
    const history = snapshotsRef.current;
    if (!history || history.length === 0) return null;
    return history[history.length - 1].data;
  }, [snapshotsRef]);

  useEffect(() => {
    if (!canControl) return;

    function onDocumentPointerDown(event) {
      const isChat =
        event.target &&
        event.target.closest &&
        !!event.target.closest(".speech-input-wrapper");
      chatIntentRef.current = isChat;
      if (!isChat) {
        const speech = document.getElementById("speechInput");
        if (speech && document.activeElement === speech) speech.blur();
      }
    }

    document.addEventListener("pointerdown", onDocumentPointerDown, true);
    return () =>
      document.removeEventListener("pointerdown", onDocumentPointerDown, true);
  }, [canControl]);

  // Ensure the chat box never steals WASD when a match begins.
  useEffect(() => {
    if (!canControl) return;
    chatIntentRef.current = false;
    const speech = document.getElementById("speechInput");
    if (speech && document.activeElement === speech) speech.blur();
  }, [canControl]);

  useEffect(() => {
    if (!canControl) return;

    function onKeyDown(event) {
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      const target = event.target;
      const speech = document.getElementById("speechInput");
      const isSpeechTarget =
        target === speech ||
        (target && target.id === "speechInput") ||
        (target &&
          target.closest &&
          !!target.closest(".speech-input-wrapper"));

      if (isSpeechTarget && chatIntentRef.current) {
        if (event.code === "Escape") {
          event.preventDefault();
          speech?.blur();
          chatIntentRef.current = false;
        }
        return;
      }
      if (isTypingTarget(target) && !isSpeechTarget) return;

      const action = KEY_BINDINGS[event.code] || KEY_BINDINGS[event.key];
      if (!action) return;
      event.preventDefault();
      if (isSpeechTarget && speech) {
        // Focus ended up in chat without the user clicking it (page autofocus
        // or lobby focus carry-over): return keyboard control to the arena.
        speech.blur();
      }
      if (inputRef.current[action]) return;
      inputRef.current[action] = true;
      sendInput(true);
    }

    function onKeyUp(event) {
      const action = KEY_BINDINGS[event.code] || KEY_BINDINGS[event.key];
      if (!action) return;
      if (!inputRef.current[action]) return;
      event.preventDefault();
      inputRef.current[action] = false;
      sendInput(true);
    }

    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("keyup", onKeyUp, true);
    return () => {
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("keyup", onKeyUp, true);
    };
  }, [canControl, sendInput]);

  useEffect(() => {
    if (!canControl) return;

    function onPointerMove(event) {
      if (!pointerDownRef.current && event.pointerType === "touch") return;
      const canvas = canvasRef.current;
      const snap = getLatest();
      if (!canvas || !snap) return;
      const self = snap.players?.find((player) => player.id === selfId);
      if (!self) return;
      const rect = canvas.getBoundingClientRect();
      const x = ((event.clientX - rect.left) / rect.width) * map.width;
      const y = ((event.clientY - rect.top) / rect.height) * map.height;
      const dx = x - self.x;
      const dy = y - self.y;
      const len = Math.hypot(dx, dy);
      if (len > 4) {
        inputRef.current.aimX = dx / len;
        inputRef.current.aimY = dy / len;
        const now = Date.now();
        if (now - lastAimSentRef.current > 20) {
          lastAimSentRef.current = now;
          sendInput(true);
        }
      }
    }

    function onPointerUp() {
      if (!inputRef.current.special) {
        pointerDownRef.current = false;
        return;
      }
      pointerDownRef.current = false;
      inputRef.current.special = false;
      sendInput(true);
    }

    window.addEventListener("pointermove", onPointerMove, { passive: true });
    window.addEventListener("pointerup", onPointerUp);
    window.addEventListener("pointercancel", onPointerUp);
    return () => {
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
      window.removeEventListener("pointercancel", onPointerUp);
    };
  }, [canControl, selfId, map.width, map.height, sendInput, getLatest]);

  useEffect(() => {
    if (canControl) return;
    inputRef.current.up = false;
    inputRef.current.down = false;
    inputRef.current.left = false;
    inputRef.current.right = false;
    inputRef.current.heavy = false;
    inputRef.current.special = false;
  }, [canControl]);

  function onCanvasPointerDown(event) {
    if (!canControl) return;
    if (event.button !== undefined && event.button !== 0) return;
    event.preventDefault();
    const speech = document.getElementById("speechInput");
    if (speech && document.activeElement === speech) speech.blur();
    chatIntentRef.current = false;
    pointerDownRef.current = true;
    const snap = getLatest();
    if (snap) {
      const self = snap.players?.find((player) => player.id === selfId);
      if (self) {
        const rect = event.currentTarget.getBoundingClientRect();
        const x = ((event.clientX - rect.left) / rect.width) * map.width;
        const y = ((event.clientY - rect.top) / rect.height) * map.height;
        const dx = x - self.x;
        const dy = y - self.y;
        const len = Math.hypot(dx, dy);
        if (len > 4) {
          inputRef.current.aimX = dx / len;
          inputRef.current.aimY = dy / len;
        }
      }
    }
    if (mode === "Arrows" || mode === "Death Arrows" || mode === "Grapple") {
      inputRef.current.special = true;
    }
    sendInput(true);
  }

  function setHold(action, pressed) {
    if (!canControl) return;
    inputRef.current[action] = pressed;
    sendInput(true);
  }

  return (
    <div className="bounce-canvas-frame">
      <canvas
        ref={canvasRef}
        className="bounce-canvas"
        tabIndex={-1}
        onPointerDown={onCanvasPointerDown}
      />
      {isPhoneDevice && (
        <div className="bounce-touch-controls">
          <div className="bounce-touch-dpad">
            <BounceHoldButton
              action="up"
              label="▲"
              className="bounce-touch-up"
              onHold={setHold}
            />
            <BounceHoldButton
              action="left"
              label="◀"
              className="bounce-touch-left"
              onHold={setHold}
            />
            <BounceHoldButton
              action="down"
              label="▼"
              className="bounce-touch-down"
              onHold={setHold}
            />
            <BounceHoldButton
              action="right"
              label="▶"
              className="bounce-touch-right"
              onHold={setHold}
            />
          </div>
          <div className="bounce-touch-actions">
            <BounceHoldButton
              action="heavy"
              label="Heavy"
              onHold={setHold}
            />
            {(mode === "Arrows" ||
              mode === "Death Arrows" ||
              mode === "Grapple") && (
              <BounceHoldButton action="special" label="Z" onHold={setHold} />
            )}
          </div>
        </div>
      )}
      {canControl && (
        <div className="bounce-waiting bounce-waiting-hidden">
          {modeInfo.description}
        </div>
      )}
    </div>
  );
}
