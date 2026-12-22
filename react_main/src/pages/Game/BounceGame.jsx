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

  useEffect(() => {
    updateStateViewing({ type: "current" });
  }, [history.currentState]);

  useEffect(() => {
    if (game.review) updateStateViewing({ type: "current" });
  }, []);
  const extraInfo = currentStateInfo?.extraInfo || {};
  const finished = Boolean(game.finished);
  const inMatch = history.currentState >= 0 && !finished;
  const isHost =
    game.isParticipant &&
    game.players?.[game.self]?.userId === game.hostId;

  const map = init?.map || DEFAULT_MAPS[0];
  const mode = init?.mode || extraInfo.mode || "Classic";
  const roundsToWin = init?.roundsToWin || extraInfo.roundsToWin || 3;
  const roundTime = init?.roundTime || extraInfo.roundTime || 120;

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
          isHost={isHost}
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
  isHost,
  canEdit,
  onOpenEditor,
  isPhoneDevice,
}) {
  const [snapshot, setSnapshot] = useState(null);
  const socket = game.socket;

  useSocketListeners(
    (socket) => {
      socket.on("bounceState", (payload) => {
        if (payload) setSnapshot(payload);
      });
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
        snapshot={snapshot}
        finished={finished}
        inMatch={inMatch}
        isHost={isHost}
        canEdit={canEdit}
        onOpenEditor={onOpenEditor}
      />
      <div className="bounce-canvas-wrap">
        <BounceCanvasStage
          map={map}
          snapshot={snapshot}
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
            : "Move: Arrow keys / WASD · Heavy: X or Space · Special: hold Z or left-click (aim with mouse) · In Classic only movement and heavy apply."}
        </Typography>
      )}
      <Typography variant="caption" className="bounce-credits">
        Inspired by bonk.io by Chaz. Physics based on bonk.io's Box2DWeb build
        (github.com/bonk-io/bonk1-box2d, Box2DFlash by Boris the Brave).
        Bundled maps adapted from layouts by Chaz, JonesReal and Fantao.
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
  isHost,
  canEdit,
  onOpenEditor,
}) {
  const players = snapshot?.players || [];
  const scoreOrder = [...players].sort(
    (a, b) => b.roundWins - a.roundWins || a.name.localeCompare(b.name)
  );
  const timeLeft =
    snapshot && snapshot.roundTimeLeft != null && inMatch
      ? Math.ceil(snapshot.roundTimeLeft)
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
  snapshot,
  mode,
  selfId,
  canControl,
  socket,
  showSpawns,
  modeInfo,
  isPhoneDevice,
}) {
  const canvasRef = useRef(null);
  const snapshotRef = useRef(snapshot);
  snapshotRef.current = snapshot;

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

  // Draw the scene whenever a snapshot or map arrives.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (snapshot) drawScene(ctx, map, snapshot, { selfId, showSpawns });
    else drawMap(ctx, map, { time: 0, showSpawns: true, grid: true });
  }, [map, snapshot, selfId, showSpawns]);

  // Aim at the pointer relative to our ball.
  useEffect(() => {
    if (!canControl) return;
    function onPointerMove(event) {
      if (!pointerDownRef.current && event.pointerType === "touch") return;
      const canvas = canvasRef.current;
      const snap = snapshotRef.current;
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
        if (now - lastAimSentRef.current > 33) {
          lastAimSentRef.current = now;
          sendInput();
        }
      }
    }
    window.addEventListener("pointermove", onPointerMove, { passive: true });
    return () => window.removeEventListener("pointermove", onPointerMove);
  }, [canControl, selfId, map.width, map.height, sendInput]);

  useEffect(() => {
    if (!canControl) return;

    function onKeyDown(event) {
      if (isTypingTarget(event.target)) return;
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      const action = KEY_BINDINGS[event.code] || KEY_BINDINGS[event.key];
      if (!action) return;
      event.preventDefault();
      if (inputRef.current[action]) return;
      inputRef.current[action] = true;
      sendInput(true);
    }

    function onKeyUp(event) {
      if (isTypingTarget(event.target)) return;
      const action = KEY_BINDINGS[event.code] || KEY_BINDINGS[event.key];
      if (!action) return;
      event.preventDefault();
      if (!inputRef.current[action]) return;
      inputRef.current[action] = false;
      sendInput(true);
    }

    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
    };
  }, [canControl, sendInput]);

  // Release special if the canvas/pointer-up happens outside the arena.
  useEffect(() => {
    if (!canControl) return;
    function onPointerUp() {
      if (!inputRef.current.special) return;
      pointerDownRef.current = false;
      inputRef.current.special = false;
      sendInput(true);
    }
    window.addEventListener("pointerup", onPointerUp);
    window.addEventListener("pointercancel", onPointerUp);
    return () => {
      window.removeEventListener("pointerup", onPointerUp);
      window.removeEventListener("pointercancel", onPointerUp);
    };
  }, [canControl, sendInput]);

  // Reset client-side input when control is lost or mode resets.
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
    pointerDownRef.current = true;
    const canvas = canvasRef.current;
    const snap = snapshotRef.current;
    if (canvas && snap) {
      const self = snap.players?.find((player) => player.id === selfId);
      if (self) {
        const rect = canvas.getBoundingClientRect();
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
      {canControl && !snapshot && (
        <div className="bounce-waiting">{modeInfo.description}</div>
      )}
    </div>
  );
}
