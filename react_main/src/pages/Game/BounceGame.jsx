import React, { useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { Alert, Button, Stack, Typography } from "@mui/material";

import {
  useSocketListeners, ThreePanelLayout, TopBar, TextMeetingLayout, PlayerList,
  SettingsMenu, MobileLayout, GameTypeContext, ActionList,
} from "./Game";
import { GameContext, SiteInfoContext } from "../../Contexts";
import { useIsPhoneDevice } from "hooks/useIsPhoneDevice";
import { useAvatarUrlMap } from "utils/avatarUrl";
import { DEFAULT_MAPS, encodeMapCode, resolveMap } from "shared/bounceMaps";
import { drawScene, drawMap, interpolateSnapshots } from "./components/BounceRenderer";
import BounceControls, { BounceInstructions } from "./components/BounceControls";
import BounceMapEditor from "./components/BounceMapEditor";
import BounceMapBrowser from "components/BounceMapBrowser";
import "css/game.css";
import "css/gameBounce.css";

const INTERP_DELAY = 0.045;

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function BounceCanvas({ map, frames, selfId, active, live, finalSnapshot, avatarUrls }) {
  const canvasRef = useRef(null);
  useEffect(() => {
    if (!active) return;
    const ctx = canvasRef.current.getContext("2d");
    let unit = 1;
    let raf;
    let offset;
    let lastFrame;
    const onAvatarLoad = () => {
      lastFrame = null;
      if (!live) render();
    };
    const resize = new ResizeObserver(() => {
      const { clientWidth, clientHeight } = ctx.canvas;
      if (!clientWidth || !clientHeight) return;
      unit = Math.max(map.width / clientWidth, map.height / clientHeight);
      lastFrame = null;
      if (!live) render();
    });
    resize.observe(ctx.canvas);
    function render() {
      if (live) raf = requestAnimationFrame(render);
      if (finalSnapshot) {
        drawScene(ctx, map, finalSnapshot, { selfId, unit, avatarUrls, onAvatarLoad });
        return;
      }
      const history = frames.current;
      const latest = history.at(-1);
      if (!latest) {
        drawMap(ctx, map, { showSpawns: true });
        return;
      }
      // The simulation clock stops during intermission. Never extrapolate
      // from a frozen disc or interpolate across two different rounds.
      if (latest.data.phase !== "playing" || history.length === 1 || !live) {
        if (latest !== lastFrame) drawScene(ctx, map, latest.data, { selfId, unit, avatarUrls, onAvatarLoad });
        lastFrame = latest;
        offset = undefined;
        return;
      }
      const target = latest.data.t - latest.arrival;
      if (offset == null || Math.abs(target - offset) > 0.25) offset = target;
      else offset = lerp(offset, target, 0.08);
      const renderT = performance.now() / 1000 + offset - INTERP_DELAY;
      let i = history.length - 1;
      while (i > 1 && history[i - 1].data.t > renderT) i--;
      const prev = history[i - 1].data;
      const next = history[i].data;
      const alpha = Math.max(0, Math.min(1, (renderT - prev.t) / (next.t - prev.t)));
      drawScene(ctx, map, interpolateSnapshots(prev, next, alpha, renderT), { selfId, unit, avatarUrls, onAvatarLoad });
    }
    render();
    return () => {
      cancelAnimationFrame(raf);
      resize.disconnect();
    };
  }, [active, map, frames, selfId, live, finalSnapshot, avatarUrls]);

  return <canvas ref={canvasRef} aria-label={`${map.name} arena`} className="bounce-canvas" tabIndex={-1} />;
}

export default function BounceGame() {
  const game = useContext(GameContext);
  const siteInfo = useContext(SiteInfoContext);
  const isPhone = useIsPhoneDevice();
  const { socket, history, finished, review, isParticipant, self, selectedPanel, setSelectedPanel } = game;
  const anonymousGame = Boolean(game.options?.anonymousGame);
  const userIdsForAvatars = useMemo(() => {
    if (anonymousGame || !game.players) return [];
    return Object.values(game.players)
      .filter((player) => player && typeof player === "object" && player.avatar && typeof player.avatar !== "string" && player.userId)
      .map((player) => player.userId);
  }, [anonymousGame, game.players]);
  const userAvatarMap = useAvatarUrlMap(userIdsForAvatars, { cacheVal: siteInfo?.cacheVal });
  const avatarUrls = useMemo(() => {
    const result = {};
    if (!game.players) return result;
    for (const [playerId, player] of Object.entries(game.players)) {
      if (!player || typeof player !== "object") continue;
      if (typeof player.avatar === "string") {
        if (player.avatar.includes("decks")) {
          result[playerId] = `/uploads${player.avatar}${siteInfo?.cacheVal != null ? `?t=${siteInfo.cacheVal}` : ""}`;
        } else if (!anonymousGame && player.avatar.startsWith("/images/")) {
          result[playerId] = player.avatar;
        }
      } else if (!anonymousGame && player.avatar && player.userId && userAvatarMap[player.userId]) {
        result[playerId] = userAvatarMap[player.userId];
      }
    }
    return result;
  }, [anonymousGame, game.players, siteInfo?.cacheVal, userAvatarMap]);
  const inMatch = history.currentState >= 0 && !finished && !review;
  const active = game.active && (!isPhone || selectedPanel === "actions");
  const canEdit = history.currentState === -1 && !finished && !review;
  const isHost = isParticipant && game.players?.[self]?.userId === game.hostId;
  const [init, setInit] = useState(null);
  const [panel, setPanel] = useState("arena");
  const [mapError, setMapError] = useState("");
  const [pendingMap, setPendingMap] = useState(null);
  const applying = !!pendingMap;
  const [snapshot, setSnapshot] = useState(null);
  const [initializedSocket, setInitializedSocket] = useState(null);
  const connected = initializedSocket === socket.id && socket.readyState === 1;
  const frames = useRef([]);
  const scoreKey = useRef("");
  const [refresh, setRefresh] = useState(0);

  useSocketListeners((transport) => {
    transport.on("disconnected", () => {
      setInitializedSocket(null);
      setPendingMap(null);
    });
    transport.on("bounceInit", (payload) => {
      if (!payload?.map) return;
      frames.current = [];
      setInitializedSocket(socket.id);
      setInit(payload);
      setMapError("");
    });
    transport.on("bounceMapError", (message) => {
      setPendingMap(null);
      setMapError(message);
      setRefresh((v) => v + 1);
    });
    transport.on("bounceState", (data) => {
      if (!Array.isArray(data?.players)) return;
      const last = frames.current.at(-1)?.data;
      if (!last || last.round !== data.round || last.phase !== data.phase || last.t >= data.t) {
        frames.current = [];
      }
      frames.current.push({ data, arrival: performance.now() / 1000 });
      if (frames.current.length > 12) frames.current.shift();
      // Keep all physics samples off the React render path.
      const score = {
        phase: data.phase, round: data.round, winnerId: data.winnerId, matchOver: data.matchOver,
        timeLeft: data.roundTimeLeft == null ? null : Math.ceil(data.roundTimeLeft),
        players: data.players.map(({ id, name, color, roundWins, alive }) =>
          ({ id, name, color, roundWins, alive })),
      };
      const key = JSON.stringify(score);
      if (key !== scoreKey.current) {
        scoreKey.current = key;
        setSnapshot(score);
      }
    });
  }, socket);

  useEffect(() => {
    if (!canEdit || !isHost) {
      setPendingMap(null);
      if (panel === "maps") setPanel("arena");
      return;
    }
    if (!pendingMap || init === pendingMap.previous) return;
    setPendingMap(null);
    // A sync can have the exact same geometry without accepting this edit.
    const { selection, onApplied } = pendingMap;
    const accepted = init.appliedBy === self && (selection.mapId
      ? init.mapId === selection.mapId
      : init.mapId === "custom" && encodeMapCode(init.map) === selection.mapCode);
    if (accepted) {
      onApplied?.();
      setPanel("arena");
    } else {
      setMapError("The lobby changed before your map was applied.");
    }
  }, [canEdit, isHost, panel, init, pendingMap, self]);

  useEffect(() => {
    game.updateStateViewing({ type: "current" });
  }, [history.currentState]);

  useEffect(() => {
    if (!inMatch) return;
    setPanel("arena");
    setMapError("");
    if (isPhone) setSelectedPanel("actions");
    if (game.active && document.activeElement?.id === "speechInput") {
      document.activeElement.blur();
    }
  }, [inMatch, isPhone, setSelectedPanel]);

  const onInput = useCallback((input) => {
    if (socket.readyState === 1) socket.send("bounceInput", input);
  }, [socket]);

  const extra = history.states?.[history.currentState]?.extraInfo || {};
  const settings = game.options?.gameTypeOptions;
  const recordedMap = useMemo(() => {
    if (!review) return null;
    const source = settings?.mapCode || settings?.mapId;
    if (source) return resolveMap(source).map;
    return DEFAULT_MAPS.find((item) => item.name === extra.mapName);
  }, [review, settings, extra.mapName]);
  const map = review ? recordedMap : init?.map || DEFAULT_MAPS[0];
  const mode = init?.mode || extra.mode || settings?.mode || "Classic";
  const roundsToWin = init?.roundsToWin || extra.roundsToWin || settings?.roundsToWin || 3;
  const roundTime = init?.roundTime ?? extra.roundTime ?? settings?.roundTime ?? 0;
  const canControl = active && connected && isParticipant && inMatch &&
    !snapshot?.matchOver && snapshot?.phase !== "ended";
  const players = [...(extra.finalSnapshot?.players || snapshot?.players || [])].sort(
    (a, b) => b.roundWins - a.roundWins || a.name.localeCompare(b.name)
  );

  function closePanel() {
    setPanel("arena");
    setMapError("");
  }

  function applyMap(selection, onApplied) {
    if (!active || !isHost || !canEdit || applying) return;
    if (!connected) {
      setMapError("Reconnect to the lobby before changing the map.");
      return;
    }
    setMapError("");
    setPendingMap({ previous: init, selection, onApplied });
    socket.send("bounceSetMap", selection);
  }

  const centerContent = (
    <div className="bounce-stage">
      {canEdit && mapError && <Alert severity="error">{mapError}</Alert>}
      {canEdit && panel === "editor" ? (
        <BounceMapEditor initialMap={map} initialMode={mode} active={active} canUseInLobby={isHost}
          onUseInLobby={(map, clearDraft) => applyMap({ mapCode: encodeMapCode(map) }, clearDraft)}
          onClose={closePanel} applying={applying}
          draftKey={`lobby-${game.gameId}`} />
      ) : canEdit && panel === "maps" && isHost ? (
        <>
          <Stack direction="row" justifyContent="space-between" alignItems="center">
            <Typography variant="h5">Choose map</Typography>
            <Button onClick={closePanel} disabled={applying}>Cancel</Button>
          </Stack>
          <BounceMapBrowser active={active} refresh={refresh}
            onSelect={({ id, revision }) => applyMap({ mapId: id, revision })}
            actionLabel="Use in lobby" disabled={applying} />
        </>
      ) : (
        <>
          <div className="bounce-header">
            <div className="bounce-header-top">
              <div>
                <Typography variant="subtitle2" component="div">Bounce · {mode}</Typography>
                <Typography variant="caption" color="text.secondary">
                  {map?.name || extra.mapName || "Unknown map"}
                  {(map?.author || extra.mapAuthor) && ` by ${map?.author || extra.mapAuthor}`}
                  {roundTime ? ` · ${roundTime}s rounds` : ""} · first to {roundsToWin}
                </Typography>
              </div>
              {inMatch && snapshot && (
                <Typography variant="body2">
                  Round {snapshot.round}{snapshot.timeLeft != null && ` · ${snapshot.timeLeft}s`}
                </Typography>
              )}
              {canEdit && (
                <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap">
                  {isHost && <Button size="small" variant="contained" onClick={() => setPanel("maps")}>Choose map</Button>}
                  <Button size="small" variant="outlined" onClick={() => setPanel("editor")}>Map editor</Button>
                </Stack>
              )}
            </div>
            {!!players.length && (
              <div className="bounce-scoreboard">
                {players.map((p) => (
                  <div key={p.id} className={`bounce-score-chip${p.alive ? "" : " bounce-score-chip-out"}`}>
                    <span className="bounce-score-dot" style={{ backgroundColor: p.color }} />
                    <span className="bounce-score-name">{p.name}</span>
                    <strong>{p.roundWins}{p.roundWins >= roundsToWin && " ★"}</strong>
                  </div>
                ))}
              </div>
            )}
          </div>
          <div className="bounce-playfield">
            {map ? (
              <div className="bounce-canvas-wrap">
                <BounceCanvas map={map} frames={frames} active={active} live={inMatch && connected}
                  selfId={self} finalSnapshot={extra.finalSnapshot} avatarUrls={avatarUrls} />
              </div>
            ) : <Alert severity="info">The arena layout was not saved with this game.</Alert>}
            {(canEdit || canControl) && (
              <BounceInstructions mode={mode} touch={isPhone} chat={inMatch} />
            )}
            <BounceControls active={canControl} mode={mode} touch={isPhone} onInput={onInput} />
          </div>
          {!connected && init && !review && !finished && <Alert severity="warning">Reconnecting…</Alert>}
          {canEdit && (
            <Typography variant="caption" color="text.secondary" className="bounce-credits">
              Waiting to start · Inspired by bonk.io by Chaz. Box2DWeb physics at 30 Hz.
              Bundled maps by Crabiki, Official, JonesReal, Fantao and Chaz.
            </Typography>
          )}
        </>
      )}
    </div>
  );

  const leftContent = (
    <>
      <PlayerList renderMarker={(player) => {
        const disc = players.find((p) => p.id === player.id);
        return disc ? (
          <span className="bounce-score-dot bounce-roster-dot"
            style={{ backgroundColor: disc.color }} title={`${disc.roundWins} rounds won`} />
        ) : null;
      }} />
      <ActionList meetingFilter={(m) => m.name === "Vote Kick"} hideIfEmpty scrollable={false} />
      <SettingsMenu />
    </>
  );

  return (
    <GameTypeContext.Provider value={{ singleState: true }}>
      <TopBar />
      <ThreePanelLayout className="bounce-layout" leftPanelContent={leftContent}
        centerPanelContent={centerContent} rightPanelContent={<TextMeetingLayout />} />
      <MobileLayout
        chatTab hideInfoTab
        outerLeftNavigationProps={{ label: "Info", value: "players", icon: <i className="fas fa-info" /> }}
        outerLeftContent={leftContent}
        innerRightContent={centerContent}
        innerRightNavigationProps={{ label: "Arena", value: "actions", icon: <i className="fas fa-circle" /> }}
      />
    </GameTypeContext.Provider>
  );
}
