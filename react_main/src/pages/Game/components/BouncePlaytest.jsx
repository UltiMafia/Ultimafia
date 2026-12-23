import React, { useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Alert, Button, MenuItem, Stack, TextField, Typography } from "@mui/material";
import { SiteInfoContext, UserContext } from "Contexts";
import { useIsPhoneDevice } from "hooks/useIsPhoneDevice";
import { useAvatarImageUrl } from "utils/avatarUrl";
import { BounceWorld, NATIVE_DT } from "shared/bouncePhysics";
import { BOUNCE_MODES, BOUNCE_TEAM_COUNTS, normalizeTeams } from "shared/bounceMaps";
import BounceControls, { BounceInstructions } from "./BounceControls";
import {
  drawScene, interpolateSnapshots, getAvatarColor,
  createEffects, clearEffects,
  spawnDeathEffect, spawnHitEffect, spawnShotEffect, stepEffects,
} from "./BounceRenderer";
import { BounceAimPredictor, applyPredictedSelf } from "./bounceAimPredict";

export default function BouncePlaytest({ map, initialMode, initialTeams = 0, active, onClose }) {
  const user = useContext(UserContext);
  const siteInfo = useContext(SiteInfoContext);
  const isPhone = useIsPhoneDevice();
  const userAvatar = useAvatarImageUrl(
    user?.loggedIn && user.avatar && typeof user.avatar !== "string" && user.id ? user.id : null,
    { cacheVal: siteInfo?.cacheVal }
  );
  const avatarUrls = useMemo(() => {
    if (!user?.loggedIn || !user.avatar) return undefined;
    if (typeof user.avatar === "string") {
      if (user.avatar.includes("decks")) {
        return { you: `/uploads${user.avatar}${siteInfo?.cacheVal != null ? `?t=${siteInfo.cacheVal}` : ""}` };
      }
      if (user.avatar.startsWith("/images/")) return { you: user.avatar };
      return undefined;
    }
    return userAvatar ? { you: userAvatar } : undefined;
  }, [user?.loggedIn, user?.avatar, siteInfo?.cacheVal, userAvatar]);
  const [mode, setMode] = useState(initialMode);
  const [teams, setTeams] = useState(() => (
    normalizeTeams(initialTeams) ||
    (map.spawns?.length && map.spawns.every((spawn) => spawn.ffa === false) ? 2 : 0)
  ));
  const [restart, setRestart] = useState(0);
  const [paused, setPaused] = useState(false);
  const [error, setError] = useState(false);
  const canvas = useRef(null);
  const world = useRef(null);
  const aimPredictor = useRef(new BounceAimPredictor());
  const running = active && !paused && !error;
  const input = useCallback((buttons) => {
    const now = performance.now() / 1000;
    const { fireAngle, sendAim } = aimPredictor.current.setInput(buttons, now);
    if (sendAim) {
      const angle = fireAngle ?? aimPredictor.current.angleDeg;
      aimPredictor.current.markAimSent(now);
      world.current?.setAim("you", angle);
    }
    world.current?.setInput("you", buttons);
  }, []);

  useLayoutEffect(() => {
    aimPredictor.current.reset();
    try {
      const count = Math.max(2, teams || 0);
      world.current = new BounceWorld({
        map, mode, teams, roundsToWin: 20,
        players: Array.from({ length: count }, (_, index) => (
          index === 0
            ? { id: "you", name: "You" }
            : { id: index === 1 ? "other" : `target-${index}`, name: index === 1 ? "Target" : `Target ${index}` }
        )),
      });
    } catch {
      setError(true);
    }
    return () => {
      aimPredictor.current.reset();
      world.current?.dispose();
      world.current = null;
    };
  }, [map, mode, teams, restart]);

  useEffect(() => {
    if (active) canvas.current.focus({ preventScroll: true });
  }, [active, restart]);

  useEffect(() => {
    if (!running || !world.current) return;
    const simulation = world.current;
    const ctx = canvas.current.getContext("2d");
    let raf;
    let last;
    let elapsed = 0;
    let prevSnap = simulation.snapshot();
    let currSnap = prevSnap;
    aimPredictor.current.reconcile(currSnap, "you", performance.now() / 1000);
    const effects = createEffects();
    function render(now) {
      try {
        const frameDt = last === undefined ? 0 : Math.min(0.15, (now - last) / 1000);
        if (last !== undefined) elapsed += frameDt;
        last = now;
        stepEffects(effects, frameDt);
        while (elapsed >= NATIVE_DT) {
          const oldSnap = currSnap;
          prevSnap = currSnap;
          simulation.step();
          const events = simulation.drainEvents();
          currSnap = simulation.snapshot();
          aimPredictor.current.reconcile(currSnap, "you", now / 1000);
          for (const event of events) {
            if (event.type === "eliminated") {
              spawnDeathEffect(effects, {
                ...event,
                color: getAvatarColor(avatarUrls?.[event.playerId], event.name),
              }, map);
            } else if (event.type === "arrowHit") {
              const target = currSnap.players.find((item) => item.id === event.playerId);
              spawnHitEffect(effects, {
                ...event,
                color: getAvatarColor(avatarUrls?.[event.playerId], target?.name),
              }, map);
            }
          }
          if (currSnap.round !== prevSnap.round) {
            clearEffects(effects);
            prevSnap = currSnap;
          } else if (currSnap.phase !== prevSnap.phase) {
            prevSnap = currSnap;
          } else if (currSnap.phase === "playing" || currSnap.phase === "intermission") {
            const oldArrows = new Set((oldSnap.arrows || []).map((a) => a.id));
            if ((currSnap.arrows || []).some((a) => !oldArrows.has(a.id))) {
              for (const p of currSnap.players) {
                const prevP = oldSnap.players.find((item) => item.id === p.id);
                if (prevP && prevP.charge > 0 && p.charge === 0 && p.alive) {
                  const pColor = getAvatarColor(avatarUrls?.[p.id], p.name);
                  spawnShotEffect(effects, p.x, p.y, Math.atan2(prevP.aim.y, prevP.aim.x), pColor, p.r);
                }
              }
            }
          }
          elapsed -= NATIVE_DT;
        }
        const liveMove = currSnap.phase === "playing" || currSnap.phase === "intermission";
        const alpha = liveMove ? Math.max(0, Math.min(1, elapsed / NATIVE_DT)) : 1;
        const frame = liveMove && prevSnap !== currSnap
          ? interpolateSnapshots(prevSnap, currSnap, alpha, currSnap.t)
          : currSnap;
        const predicted = aimPredictor.current.sample(now / 1000);
        if (predicted && aimPredictor.current.shouldSyncAim(now / 1000)) {
          aimPredictor.current.markAimSent(now / 1000);
          simulation.setAim("you", predicted.angleDeg);
        }
        drawScene(ctx, map, applyPredictedSelf(frame, "you", predicted), {
          selfId: "you",
          avatarUrls,
          effects,
          unit: Math.max(
            map.width / (ctx.canvas.clientWidth || map.width),
            map.height / (ctx.canvas.clientHeight || map.height)
          ),
        });
        if (simulation.phase !== "ended") raf = requestAnimationFrame(render);
      } catch {
        setError(true);
      }
    }
    raf = requestAnimationFrame(render);
    return () => cancelAnimationFrame(raf);
  }, [running, map, mode, teams, restart, avatarUrls]);

  function reset(nextMode, nextTeams = teams) {
    setMode(nextMode);
    setTeams(normalizeTeams(nextTeams));
    setError(false);
    setPaused(false);
    setRestart((value) => value + 1);
  }

  return (
    <Stack spacing={1} className="bounce-playtest">
      <div className="bounce-editor-header">
        <Typography variant="h5">Test map</Typography>
        <Button variant="outlined" onClick={onClose}>Back to editor</Button>
      </div>
      <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap" alignItems="center">
        <TextField select label="Mode" size="small" value={mode} onChange={(e) => reset(e.target.value, teams)}>
          {BOUNCE_MODES.map((item) => <MenuItem key={item} value={item}>{item}</MenuItem>)}
        </TextField>
        <TextField select label="Teams" size="small" value={teams} onChange={(e) => reset(mode, e.target.value)}>
          {BOUNCE_TEAM_COUNTS.map((item) => (
            <MenuItem key={item} value={item}>
              {item ? `${item} teams` : "Free-for-all"}
            </MenuItem>
          ))}
        </TextField>
        <Button size="small" onClick={() => reset(mode, teams)}>Restart</Button>
        <Button size="small" disabled={error} onClick={() => {
          setPaused(!paused);
          canvas.current.focus({ preventScroll: true });
        }}>{paused ? "Resume" : "Pause"}</Button>
      </Stack>
      {error && <Alert severity="error">The test stopped. Check the map shapes and motion settings.</Alert>}
      <div className="bounce-playfield">
        <div className="bounce-canvas-wrap">
          <canvas tabIndex={-1} aria-label="Map playtest" className="bounce-canvas" ref={canvas} />
        </div>
        <BounceInstructions mode={mode} touch={isPhone} />
        <BounceControls key={restart} active={running} onInput={input} mode={mode} touch={isPhone} />
      </div>
      <Typography color="text.secondary" variant="caption">
        Local test with {Math.max(1, Math.max(2, teams) - 1)} still opponent
        {Math.max(2, teams) > 2 ? "s" : ""}. Restart to try another spawn.
      </Typography>
    </Stack>
  );
}
