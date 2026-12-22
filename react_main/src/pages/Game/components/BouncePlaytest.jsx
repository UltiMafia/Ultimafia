import React, { useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Alert, Button, MenuItem, Stack, TextField, Typography } from "@mui/material";
import { SiteInfoContext, UserContext } from "Contexts";
import { useIsPhoneDevice } from "hooks/useIsPhoneDevice";
import { useAvatarImageUrl } from "utils/avatarUrl";
import { BounceWorld, NATIVE_DT } from "shared/bouncePhysics";
import { BOUNCE_MODES } from "shared/bounceMaps";
import BounceControls, { BounceInstructions } from "./BounceControls";
import { drawScene, interpolateSnapshots } from "./BounceRenderer";

export default function BouncePlaytest({ map, initialMode, active, onClose }) {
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
  const [restart, setRestart] = useState(0);
  const [paused, setPaused] = useState(false);
  const [error, setError] = useState(false);
  const canvas = useRef(null);
  const world = useRef(null);
  const running = active && !paused && !error;
  const input = useCallback((buttons) => world.current?.setInput("you", buttons), []);

  useLayoutEffect(() => {
    try {
      world.current = new BounceWorld({
        map, mode, roundsToWin: 20,
        players: [{ id: "you", name: "You" }, { id: "other", name: "Target" }],
      });
    } catch {
      setError(true);
    }
    return () => {
      world.current?.dispose();
      world.current = null;
    };
  }, [map, mode, restart]);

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
    function render(now) {
      try {
        if (last !== undefined) elapsed += Math.min(0.15, (now - last) / 1000);
        last = now;
        while (elapsed >= NATIVE_DT) {
          prevSnap = currSnap;
          simulation.step();
          simulation.drainEvents();
          currSnap = simulation.snapshot();
          if (currSnap.round !== prevSnap.round || currSnap.phase !== prevSnap.phase) {
            prevSnap = currSnap;
          }
          elapsed -= NATIVE_DT;
        }
        const alpha = currSnap.phase === "playing" ? Math.max(0, Math.min(1, elapsed / NATIVE_DT)) : 1;
        const frame = currSnap.phase === "playing" && prevSnap !== currSnap
          ? interpolateSnapshots(prevSnap, currSnap, alpha, currSnap.t)
          : currSnap;
        drawScene(ctx, map, frame, {
          selfId: "you",
          avatarUrls,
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
  }, [running, map, mode, restart, avatarUrls]);

  function reset(nextMode) {
    setMode(nextMode);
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
        <TextField select label="Mode" size="small" value={mode} onChange={(e) => reset(e.target.value)}>
          {BOUNCE_MODES.map((item) => <MenuItem key={item} value={item}>{item}</MenuItem>)}
        </TextField>
        <Button size="small" onClick={() => reset(mode)}>Restart</Button>
        <Button size="small" disabled={error} onClick={() => {
          setPaused(!paused);
          canvas.current.focus({ preventScroll: true });
        }}>{paused ? "Resume" : "Pause"}</Button>
      </Stack>
      {error && <Alert severity="error">The test stopped. Check the map geometry and motion settings.</Alert>}
      <div className="bounce-playfield">
        <div className="bounce-canvas-wrap">
          <canvas tabIndex={-1} aria-label="Map playtest" className="bounce-canvas" ref={canvas} />
        </div>
        <BounceInstructions mode={mode} touch={isPhone} />
        <BounceControls key={restart} active={running} onInput={input} mode={mode} touch={isPhone} />
      </div>
      <Typography color="text.secondary" variant="caption">
        Local test with a second player that holds still. Restart to try another spawn.
      </Typography>
    </Stack>
  );
}
