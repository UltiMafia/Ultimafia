import React, { useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { Alert, Button, Dialog, DialogContent, DialogTitle, Stack, Typography } from "@mui/material";

import {
  useSocketListeners, ThreePanelLayout, TopBar, TextMeetingLayout, PlayerList,
  SettingsMenu, MobileLayout, GameTypeContext, ActionList,
} from "./Game";
import { GameContext, SiteInfoContext } from "../../Contexts";
import { useIsPhoneDevice } from "hooks/useIsPhoneDevice";
import { useAvatarUrlMap } from "utils/avatarUrl";
import { DEFAULT_MAPS, TEAM_COLORS, encodeMapCode, normalizeTeams, resolveMap } from "shared/bounceMaps";
import {
  drawScene, drawMap, interpolateSnapshots, getAvatarColor,
  createEffects, clearEffects, hasActiveEffects,
  spawnDeathEffect, spawnImpactShake, spawnShotEffect, stepEffects,
} from "./components/BounceRenderer";
import BounceControls, { BounceInstructions } from "./components/BounceControls";
import { BounceAimPredictor, applyPredictedSelf } from "./components/bounceAimPredict";
import BounceMapEditor from "./components/BounceMapEditor";
import BounceMapBrowser from "components/BounceMapBrowser";
import "css/game.css";
import "css/gameBounce.css";

const INTERP_DELAY = 0.045;

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function BounceCanvas({ map, frames, selfId, active, live, finalSnapshot, avatarUrls, effectsRef, aimPredictorRef, onSyncAim }) {
  const canvasRef = useRef(null);
  useEffect(() => {
    if (!active) return;
    const ctx = canvasRef.current.getContext("2d");
    let unit = 1;
    let raf;
    let offset;
    let lastFrame;
    let lastNow;
    let overlayAnimating = false;
    let disposed = false;
    const onAvatarLoad = () => {
      lastFrame = null;
      if (!live) render(performance.now());
    };
    const resize = new ResizeObserver(() => {
      const { clientWidth, clientHeight } = ctx.canvas;
      if (!clientWidth || !clientHeight) return;
      unit = Math.max(map.width / clientWidth, map.height / clientHeight);
      lastFrame = null;
      if (!live) render(performance.now());
    });
    resize.observe(ctx.canvas);
    function render(now = performance.now()) {
      if (disposed) return;
      if (!live) cancelAnimationFrame(raf);
      const dt = lastNow === undefined ? 0 : (now - lastNow) / 1000;
      lastNow = now;
      if (live) raf = requestAnimationFrame(render);
      const effects = effectsRef?.current;
      if (effects && hasActiveEffects(effects)) stepEffects(effects, dt);
      if (finalSnapshot) {
        overlayAnimating = drawScene(ctx, map, finalSnapshot, { selfId, unit, avatarUrls, onAvatarLoad, effects, now });
        if (!live && overlayAnimating) raf = requestAnimationFrame(render);
        return;
      }
      const history = frames.current;
      const latest = history.at(-1);
      if (!latest) {
        drawMap(ctx, map, { showSpawns: true, vignette: true });
        return;
      }
      const liveMove = latest.data.phase === "playing" || latest.data.phase === "intermission";
      // During countdown, positions are frozen while Heavy toggles live. Render
      // the latest snapshot immediately without interpolation lag.
      if (!liveMove || history.length === 1 || !live) {
        const animating = effects && hasActiveEffects(effects);
        if (latest !== lastFrame || animating || overlayAnimating) {
          overlayAnimating = drawScene(ctx, map, latest.data, { selfId, unit, avatarUrls, onAvatarLoad, effects, now });
          if (!live && overlayAnimating) raf = requestAnimationFrame(render);
        }
        lastFrame = latest;
        offset = undefined;
        return;
      }
      const target = latest.data.t - latest.arrival;
      if (offset == null || Math.abs(target - offset) > 0.25) offset = target;
      else offset = lerp(offset, target, 0.08);
      const renderNow = performance.now() / 1000;
      const renderT = renderNow + offset - INTERP_DELAY;
      let i = history.length - 1;
      while (i > 1 && history[i - 1].data.t > renderT) i--;
      const prev = history[i - 1].data;
      const next = history[i].data;
      const alpha = Math.max(0, Math.min(1, (renderT - prev.t) / (next.t - prev.t)));
      const scene = interpolateSnapshots(prev, next, alpha, renderT);
      const predicted = aimPredictorRef?.current?.sample(renderNow);
      if (predicted && aimPredictorRef.current.shouldSyncAim(renderNow)) {
        aimPredictorRef.current.markAimSent(renderNow);
        onSyncAim?.(predicted.angleDeg);
      }
      overlayAnimating = drawScene(ctx, map, applyPredictedSelf(scene, selfId, predicted), {
        selfId, unit, avatarUrls, onAvatarLoad, effects, now,
      });
    }
    render(performance.now());
    return () => {
      disposed = true;
      cancelAnimationFrame(raf);
      resize.disconnect();
    };
  }, [active, map, frames, selfId, live, finalSnapshot, avatarUrls, effectsRef, aimPredictorRef, onSyncAim]);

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
  const [avatarTick, setAvatarTick] = useState(0);
  const bumpAvatarTick = useCallback(() => setAvatarTick((v) => v + 1), []);
  const avatarUrlsRef = useRef(avatarUrls);
  avatarUrlsRef.current = avatarUrls;
  const inMatch = history.currentState >= 0 && !finished && !review;
  const active = game.active && (!isPhone || selectedPanel === "actions");
  const canEdit = history.currentState === -1 && !finished && !review;
  const isHost = isParticipant && game.players?.[self]?.userId === game.hostId;
  const [init, setInit] = useState(null);
  const [panel, setPanel] = useState("arena");
  const [expanded, setExpanded] = useState(false);
  const [controlsOpen, setControlsOpen] = useState(false);
  const [mapError, setMapError] = useState("");
  const [pendingMap, setPendingMap] = useState(null);
  const applying = !!pendingMap;
  const [snapshot, setSnapshot] = useState(null);
  const [initializedSocket, setInitializedSocket] = useState(null);
  const connected = initializedSocket === socket.id && socket.readyState === 1;
  const frames = useRef([]);
  const effectsRef = useRef(createEffects());
  const aimPredictorRef = useRef(new BounceAimPredictor());
  const selfRef = useRef(self);
  selfRef.current = self;
  const activeMapRef = useRef(null);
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
      clearEffects(effectsRef.current);
      aimPredictorRef.current.reset();
      activeMapRef.current = payload.map;
      setInitializedSocket(socket.id);
      setInit(payload);
      setMapError("");
    });
    transport.on("bounceEvent", (event) => {
      const currentMap = activeMapRef.current;
      if (!event || !currentMap) return;
      const last = frames.current.at(-1)?.data;
      const target = last?.players?.find((p) => p.id === event.playerId);
      if (event.type === "eliminated") {
        const pColor = getAvatarColor(avatarUrlsRef.current?.[event.playerId], target?.name || event.name, bumpAvatarTick);
        spawnDeathEffect(effectsRef.current, {
          ...event,
          x: Number.isFinite(event.x) ? event.x : target?.x,
          y: Number.isFinite(event.y) ? event.y : target?.y,
          color: pColor,
        }, currentMap);
      }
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
        if (!last || last.round !== data.round) clearEffects(effectsRef.current);
        frames.current = [];
      } else if (activeMapRef.current && (data.phase === "playing" || data.phase === "intermission")) {
        const prevArrows = new Set((last.arrows || []).map((a) => a.id));
        const hasNewArrow = (data.arrows || []).some((a) => !prevArrows.has(a.id));
        if (hasNewArrow) {
          for (const p of data.players) {
            const prevP = last.players.find((item) => item.id === p.id);
            if (prevP && prevP.charge > 0 && p.charge === 0 && p.alive) {
              const pColor = getAvatarColor(avatarUrlsRef.current?.[p.id], p.name, bumpAvatarTick);
              spawnShotEffect(
                effectsRef.current, p.x, p.y,
                Math.atan2(prevP.aim.y, prevP.aim.x), pColor, p.r
              );
            }
          }
        }
      }
      // bonk.io restarts the camera shake tween for every non-zero state
      // impulse, including the tiny support impulse while resting on ground.
      spawnImpactShake(effectsRef.current, data.shake);
      const arrival = performance.now() / 1000;
      frames.current.push({ data, arrival });
      if (frames.current.length > 12) frames.current.shift();
      aimPredictorRef.current.reconcile(data, selfRef.current, arrival);
      // Keep all physics samples off the React render path.
      const score = {
        phase: data.phase, round: data.round, winnerId: data.winnerId,
        winnerTeam: data.winnerTeam, matchOver: data.matchOver,
        teamsEnabled: Boolean(data.teamsEnabled), teamScores: data.teamScores || [],
        timeLeft: data.roundTimeLeft == null ? null : Math.ceil(data.roundTimeLeft),
        players: data.players.map(({ id, name, color, team, roundWins, alive }) =>
          ({ id, name, color, team, roundWins, alive })),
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

  // Give the live arena focus when the match opens so keyboard controls work
  // immediately without a click. Do not pull focus out of an active field.
  useEffect(() => {
    if (!active || !connected || !inMatch) return;
    const current = document.activeElement;
    if (current && current !== document.body && current !== document.documentElement) return;
    document.querySelector(".bounce-canvas")?.focus?.({ preventScroll: true });
  }, [active, connected, inMatch]);

  const onSyncAim = useCallback((angleDeg) => {
    if (socket.readyState === 1) socket.send("bounceAim", Math.round(angleDeg * 100) / 100);
  }, [socket]);

  const onInput = useCallback((input) => {
    const now = performance.now() / 1000;
    const { fireAngle, sendAim } = aimPredictorRef.current.setInput(input, now);
    if (socket.readyState === 1) {
      if (sendAim) {
        const angle = fireAngle ?? aimPredictorRef.current.angleDeg;
        aimPredictorRef.current.markAimSent(now);
        socket.send("bounceAim", Math.round(angle * 100) / 100);
      }
      socket.send("bounceInput", input);
    }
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
  const teams = normalizeTeams(init?.teams ?? extra.teams ?? settings?.teams);
  const roundsToWin = init?.roundsToWin || extra.roundsToWin || settings?.roundsToWin || 3;
  const roundTime = init?.roundTime ?? extra.roundTime ?? settings?.roundTime ?? 0;
  const canControl = active && connected && isParticipant && inMatch &&
    !snapshot?.matchOver && snapshot?.phase !== "ended";
  const players = [...(extra.finalSnapshot?.players || snapshot?.players || [])].sort(
    (a, b) => b.roundWins - a.roundWins || a.name.localeCompare(b.name)
  );
  const finalSnapshot = extra.finalSnapshot;
  const teamsEnabled = Boolean(
    finalSnapshot?.teamsEnabled ?? snapshot?.teamsEnabled ?? (teams >= 2)
  );
  const teamScores = finalSnapshot?.teamScores || snapshot?.teamScores || [];
  // avatarTick forces recomputation when an uploaded avatar finishes loading so
  // roster/scoreboard dots pick up the sampled avatar color immediately.
  const dotColor = (player) => {
    void avatarTick;
    if (teamsEnabled && TEAM_COLORS[player.team]) return TEAM_COLORS[player.team];
    return getAvatarColor(avatarUrls[player.id], player.name, bumpAvatarTick);
  };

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
        <BounceMapEditor initialMap={map} initialMode={mode} initialTeams={teams} active={active} canUseInLobby={isHost}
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
              <div className="bounce-title-line">
                <Typography variant="subtitle2" component="span">Bounce · {mode}</Typography>
                <Typography variant="caption" color="text.secondary" component="span">
                  {map?.name || extra.mapName || "Unknown map"}
                  {(map?.author || extra.mapAuthor) && ` by ${map?.author || extra.mapAuthor}`}
                  {roundTime ? ` · ${roundTime}s rounds` : ""} · first to {roundsToWin}
                </Typography>
              </div>
              <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap" alignItems="center" justifyContent="flex-end">
                {inMatch && snapshot && (
                  <Typography variant="body2">
                    Round {snapshot.round}{snapshot.timeLeft != null && ` · ${snapshot.timeLeft}s`}
                  </Typography>
                )}
                {!isPhone && (
                  <Button size="small" variant="outlined" onClick={() => setControlsOpen(true)}>
                    Controls
                  </Button>
                )}
                {!isPhone && (
                  <Button size="small" variant="outlined" onClick={() => setExpanded((value) => !value)}>
                    {expanded ? "Show panels" : "Expand arena"}
                  </Button>
                )}
                {canEdit && (
                  <>
                    {isHost && <Button size="small" variant="contained" onClick={() => setPanel("maps")}>Choose map</Button>}
                    <Button size="small" variant="outlined" onClick={() => setPanel("editor")}>Map editor</Button>
                  </>
                )}
              </Stack>
            </div>
            {!!players.length && (teamsEnabled && teamScores.length ? (
              <div className="bounce-scoreboard bounce-team-scoreboard">
                {teamScores.map((team) => {
                  const members = players.filter((p) => p.team === team.team);
                  return (
                    <div key={team.team} className="bounce-team-chip"
                      style={{ borderColor: team.color, color: team.color }}>
                      <span className="bounce-score-dot" style={{ backgroundColor: team.color }} />
                      <strong>{team.name}</strong>
                      <span className="bounce-team-score">{team.score}{team.score >= roundsToWin && " ★"}</span>
                      <span className="bounce-team-members">
                        {members.map((p) => (
                          <span key={p.id} className={p.alive ? "" : "bounce-score-chip-out"}>{p.name}</span>
                        ))}
                      </span>
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="bounce-scoreboard">
                {players.map((p) => (
                  <div key={p.id} className={`bounce-score-chip${p.alive ? "" : " bounce-score-chip-out"}`}>
                    <span className="bounce-score-dot" style={{ backgroundColor: dotColor(p) }} />
                    <span className="bounce-score-name">{p.name}</span>
                    <strong>{p.roundWins}{p.roundWins >= roundsToWin && " ★"}</strong>
                  </div>
                ))}
              </div>
            ))}
          </div>
          <div className="bounce-playfield">
            {map ? (
              <div className="bounce-canvas-wrap">
                <BounceCanvas map={map} frames={frames} active={active} live={inMatch && connected}
                  selfId={self} finalSnapshot={extra.finalSnapshot} avatarUrls={avatarUrls}
                  effectsRef={effectsRef} aimPredictorRef={aimPredictorRef} onSyncAim={onSyncAim} />
              </div>
            ) : <Alert severity="info">The arena layout was not saved with this game.</Alert>}
            {isPhone && (canEdit || canControl) && (
              <BounceInstructions mode={mode} touch chat={inMatch} />
            )}
            <BounceControls active={canControl} mode={mode} touch={isPhone} onInput={onInput} />
          </div>
          {!connected && init && !review && !finished && <Alert severity="warning">Reconnecting…</Alert>}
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
            style={{ backgroundColor: dotColor(disc) }}
            title={teamsEnabled && TEAM_COLORS[disc.team]
              ? `${teamScores.find((item) => item.team === disc.team)?.name || "Team"} team`
              : `${disc.roundWins} rounds won`} />
        ) : null;
      }} />
      <ActionList meetingFilter={(m) => m.name === "Vote Kick"} hideIfEmpty scrollable={false} />
      <SettingsMenu />
    </>
  );

  return (
    <GameTypeContext.Provider value={{ singleState: true }}>
      <TopBar />
      <ThreePanelLayout className={`bounce-layout${expanded && panel === "arena" ? " bounce-layout-expanded" : ""}`} leftPanelContent={leftContent}
        centerPanelContent={centerContent} rightPanelContent={<TextMeetingLayout />} />
      <MobileLayout
        chatTab hideInfoTab
        outerLeftNavigationProps={{ label: "Info", value: "players", icon: <i className="fas fa-info" /> }}
        outerLeftContent={leftContent}
        innerRightContent={centerContent}
        innerRightNavigationProps={{ label: "Arena", value: "actions", icon: <i className="fas fa-circle" /> }}
      />
      <Dialog open={controlsOpen} onClose={() => setControlsOpen(false)} maxWidth="xs" fullWidth>
        <DialogTitle>Bounce controls</DialogTitle>
        <DialogContent>
          <BounceInstructions mode={mode} touch={false} chat />
          <Typography variant="caption" color="text.secondary" component="div" sx={{ mt: 1.5 }}>
            Physics uses bonk.io's Box2DWeb solver at 30 Hz. Bundled maps by Crabiki,
            JonesReal, Fantao, GudStrat, billioninjoe, not pro, kklkkj, jin0412,
            Grapple 1v1 Pr0 and Chaz.
          </Typography>
        </DialogContent>
      </Dialog>
    </GameTypeContext.Provider>
  );
}
