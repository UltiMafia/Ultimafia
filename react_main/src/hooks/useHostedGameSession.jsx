import { useCallback, useEffect, useRef, useState } from "react";
import { matchPath, useLocation, useNavigate } from "react-router-dom";
import { afterOverlayBack } from "./useDismissOnBack";

export function gameIdAt(pathname) {
  return matchPath({ path: "/game/:gameId", end: false }, pathname)?.params.gameId || null;
}

// Browser navigation selects visibility; it does not own session lifetime.
export function useHostedGameSession() {
  const location = useLocation();
  const navigate = useNavigate();
  const routeGameId = gameIdAt(location.pathname);
  const inGame = Boolean(routeGameId);
  const previousSite = useRef(location);
  const gameReturnLocations = useRef(new Map());
  if (!inGame) {
    previousSite.current = location;
  } else {
    // Back/Forward restores an existing game entry, including the site it was
    // entered from, rather than the page we just browsed while in that game.
    if (!gameReturnLocations.current.has(location.key)) {
      gameReturnLocations.current.set(location.key, previousSite.current);
    }
    previousSite.current = gameReturnLocations.current.get(location.key);
  }
  const routeGameIdRef = useRef(routeGameId);
  routeGameIdRef.current = routeGameId;
  const [hostedGame, setHostedGame] = useState(null);
  const hostedGameRef = useRef(hostedGame);
  hostedGameRef.current = hostedGame;

  useEffect(() => {
    if (!routeGameId) return;
    // Capture the entry URL before the lazy game mounts or authenticates. Site
    // navigation must not change whether this session joins as a spectator/bot.
    // Returning to the same game keeps its state and socket; a different game
    // starts a new session.
    setHostedGame(current =>
      current?.id === routeGameId
        ? current
        : { id: routeGameId, search: location.search }
    );
  }, [routeGameId, location.search]);

  // Confirming the leave dialog closes it, which goes Back to remove its
  // history entry. Leave only after that Back lands: replacing the entry first
  // let the Back return to the game page, which rejoined as a spectator.
  const leaveGameSession = useCallback(({ returnToLobby = false } = {}) => {
    const leavingId = hostedGameRef.current?.id ?? null;
    afterOverlayBack(() => {
      // A Leave that waited for the dialog's Back must not end or redirect a
      // different game opened in the meantime.
      if ((hostedGameRef.current?.id ?? null) !== leavingId) return;
      const activeGameId = routeGameIdRef.current;
      if (activeGameId && activeGameId !== leavingId) return;
      setHostedGame(null);
      if (!activeGameId) return;
      if (returnToLobby) {
        navigate("/play", { replace: true });
        return;
      }
      const previous = previousSite.current;
      navigate(gameIdAt(previous.pathname) ? "/play" : {
        pathname: previous.pathname,
        search: previous.search,
        hash: previous.hash,
      }, { replace: true, state: previous.state });
    });
  }, [navigate]);

  return {
    inGame,
    hostedGameId: hostedGame?.id || null,
    hostedGameSearch: hostedGame?.search || "",
    leaveGameSession,
  };
}
