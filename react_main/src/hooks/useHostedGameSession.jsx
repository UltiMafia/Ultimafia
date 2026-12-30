import { useCallback, useEffect, useRef, useState } from "react";
import { matchPath, useLocation, useNavigate } from "react-router-dom";
import axios from "axios";
import { afterOverlayBack } from "./useDismissOnBack";
import { isArchivedGameInfo, shouldProbeGameRoute } from "../utils/gameUrlSync";

export function gameIdAt(pathname) {
  return matchPath({ path: "/game/:gameId", end: false }, pathname)?.params.gameId || null;
}

// Browser navigation selects visibility; it does not own session lifetime.
export function useHostedGameSession() {
  const location = useLocation();
  const navigate = useNavigate();
  const routeGameId = gameIdAt(location.pathname);
  const inGame = Boolean(routeGameId);
  const isReviewState = location.state?.review === true;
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
  // Track when the directly-opened hosted slot turned out to be a finished
  // review so opening another game can replace it without keeping a dead review
  // mounted or probing /info unnecessarily.
  const hostedReviewIdRef = useRef(null);
  const [reviewGame, setReviewGame] = useState(null);
  const reviewGameRef = useRef(reviewGame);
  reviewGameRef.current = reviewGame;
  const [probingGameId, setProbingGameId] = useState(null);

  const markHostedGameAsReview = useCallback((gameId) => {
    if (hostedGameRef.current?.id === gameId) {
      hostedReviewIdRef.current = gameId;
    }
  }, []);

  useEffect(() => {
    if (!routeGameId) {
      setProbingGameId(null);
      setReviewGame(null);
      return;
    }

    const currentHosted = hostedGameRef.current;
    const currentReview = reviewGameRef.current;
    const hostedIsReview = Boolean(currentHosted && hostedReviewIdRef.current === currentHosted.id);

    if (currentHosted?.id === routeGameId) {
      setProbingGameId(null);
      setReviewGame(null);
      return;
    }

    if (currentReview?.id === routeGameId) {
      setProbingGameId(null);
      return;
    }

    // Explicit Review links (Lobby, Profile, Competitive) open straight in the
    // review slot so a retained live game is never unmounted or delayed.
    if (isReviewState) {
      setProbingGameId(null);
      if (hostedIsReview) {
        hostedReviewIdRef.current = null;
        setHostedGame(null);
      }
      setReviewGame({ id: routeGameId, search: location.search });
      return;
    }

    // First game opened, or previous hosted slot was itself just a review.
    if (!shouldProbeGameRoute({
      routeGameId,
      hostedGameId: currentHosted?.id || null,
      hostedIsReview,
      reviewGameId: currentReview?.id || null,
      isReviewState,
    })) {
      setProbingGameId(null);
      setReviewGame(null);
      hostedReviewIdRef.current = null;
      // Capture the entry URL before the lazy game mounts or authenticates. Site
      // navigation must not change whether this session joins as a spectator/bot.
      // Returning to the same game keeps its state and socket; a different game
      // starts a new session.
      setHostedGame({ id: routeGameId, search: location.search });
      return;
    }

    // A live game is hosted and the user navigated to a different /game/:id
    // without review state (direct link, forum post, profile history). Check
    // /info before tearing down the live session.
    const controller = new AbortController();
    setProbingGameId(routeGameId);
    axios
      .get(`/api/game/${encodeURIComponent(routeGameId)}/info`, {
        signal: controller.signal,
      })
      .then((res) => {
        if (controller.signal.aborted || routeGameIdRef.current !== routeGameId) return;
        setProbingGameId(null);
        if (isArchivedGameInfo(res.data)) {
          setReviewGame({ id: routeGameId, search: location.search });
          return;
        }
        setReviewGame(null);
        hostedReviewIdRef.current = null;
        setHostedGame({ id: routeGameId, search: location.search });
      })
      .catch((error) => {
        if (controller.signal.aborted || routeGameIdRef.current !== routeGameId) return;
        setProbingGameId(null);
        if (error?.response?.status === 404) {
          // Missing/unavailable review page: show it without dropping the live game.
          setReviewGame({ id: routeGameId, search: location.search });
          return;
        }
        setReviewGame(null);
        hostedReviewIdRef.current = null;
        setHostedGame({ id: routeGameId, search: location.search });
      });

    return () => controller.abort();
  }, [routeGameId, location.search, isReviewState]);

  const navigateBackToSite = useCallback((returnToLobby) => {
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
  }, [navigate]);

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
      hostedReviewIdRef.current = null;
      setHostedGame(null);
      if (!activeGameId) return;
      navigateBackToSite(returnToLobby);
    });
  }, [navigateBackToSite]);

  const leaveReviewSession = useCallback(({ returnToLobby = false } = {}) => {
    const leavingId = reviewGameRef.current?.id ?? null;
    afterOverlayBack(() => {
      if ((reviewGameRef.current?.id ?? null) !== leavingId) return;
      const activeGameId = routeGameIdRef.current;
      if (activeGameId && activeGameId !== leavingId) return;
      setReviewGame(null);
      if (!activeGameId) return;
      navigateBackToSite(returnToLobby);
    });
  }, [navigateBackToSite]);

  const inReview = Boolean(
    routeGameId &&
    (reviewGame?.id === routeGameId || (isReviewState && hostedGame?.id !== routeGameId))
  );
  const resolvingGame = Boolean(
    probingGameId &&
    routeGameId === probingGameId &&
    hostedGame?.id !== routeGameId &&
    reviewGame?.id !== routeGameId
  );

  return {
    inGame,
    inReview,
    resolvingGame,
    hostedGameId: hostedGame?.id || null,
    hostedGameSearch: hostedGame?.search || "",
    leaveGameSession,
    reviewGameId: reviewGame?.id === routeGameId ? reviewGame.id : null,
    reviewGameSearch: reviewGame?.id === routeGameId ? reviewGame.search : "",
    leaveReviewSession,
    markHostedGameAsReview,
  };
}
