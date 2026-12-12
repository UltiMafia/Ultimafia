import axios from "axios";
import { createContext, useCallback, useEffect, useLayoutEffect, useRef } from "react";

export const StartSpectating = createContext(null);
const HANDOFF_MS = 2000;

// Hand one click's HTTP request to the new game. Never store the response
// (which contains a short-lived socket token) in history or persistent state.
export function useSpectatorEntry(hostedGameId) {
  const pending = useRef(null);
  // Keep the context callback stable: switching games shouldn't rerender
  // every retained lobby button during the handoff.
  const hosted = useRef(hostedGameId);
  useLayoutEffect(() => {
    hosted.current = hostedGameId;
  }, [hostedGameId]);
  const discard = useCallback(() => {
    pending.current?.controller.abort();
    clearTimeout(pending.current?.timer);
    pending.current = null;
  }, []);
  useEffect(() => discard, [discard]);

  const start = useCallback((event, gameId, userId) => {
    // Match Link's same-tab navigation. A retained session changes roles over
    // its own socket and must not mint another token.
    if (event.defaultPrevented || event.button !== 0 || event.metaKey ||
        event.ctrlKey || event.altKey || event.shiftKey || !userId ||
        gameId === hosted.current) return;
    discard();
    const controller = new AbortController();
    const response = axios.get(`/api/game/${gameId}/connect?spectate=true`, {
      signal: controller.signal,
    });
    // An error can arrive before mount. The consumer still gets the original
    // rejection, including access denials, via the normal connection handler.
    response.catch(() => {});
    pending.current = {
      gameId, userId, controller, response, started: performance.now(),
      timer: setTimeout(discard, HANDOFF_MS),
    };
  }, [discard]);

  function take(gameId, userId, signal) {
    const entry = pending.current;
    if (!entry || entry.gameId !== gameId || entry.userId !== userId) return;
    // Auth tokens expire after five seconds. Leave time for socket setup even
    // when a suspended tab delayed the cleanup timer.
    if (performance.now() - entry.started >= HANDOFF_MS) {
      discard();
      return;
    }
    pending.current = null;
    clearTimeout(entry.timer);
    const abort = () => entry.controller.abort();
    signal.addEventListener("abort", abort, { once: true });
    return entry.response.finally(() => signal.removeEventListener("abort", abort));
  }

  return { start, take };
}
