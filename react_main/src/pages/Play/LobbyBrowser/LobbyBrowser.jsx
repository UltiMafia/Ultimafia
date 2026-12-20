import React, { useState, useEffect, useContext, useCallback, useRef } from "react";
import { unstable_batchedUpdates } from "react-dom";
import { TutorialLobbyBanner } from "components/TutorialPrompt";
import { useLocation, Link } from "react-router-dom";
import { useViewNavigate as useNavigate } from "hooks/useViewActivity";
import axios from "axios";

import { UserContext, InGameContext } from "Contexts";
import { getPageNavFilterArg, PageNav } from "components/Nav";
import { useErrorAlert } from "components/Alerts";
import { camelCase } from "../../../utils";
import Comments from "../../Community/Comments";
import "css/join.css";
import { RefreshButton } from "./RefreshButton";
import { ListSkeleton, PageSkeleton } from "components/Skeletons";
import {
  Box,
  Button,
  ButtonBase,
  Grid2,
  ListItem,
  Paper,
  Stack,
  Typography,
  useTheme,
} from "@mui/material";
import { GameRow } from "./GameRow";
import { RecentlyPlayedSetups } from "./RecentlyPlayedSetups";
import { RecentForumReplies } from "components/RecentForumReplies";
import { Poll } from "components/Poll";
import RecentTradesFeed from "components/RecentTradesFeed";
import Chat from "../../Chat/Chat";
import { FeaturedSetup } from "./FeaturedSetup";
import { DailyChallenges } from "./DailyChallengeDisplay";
import { CompetitiveRounds } from "./CompetitiveRounds";
import { getRowStubColor } from "./gameRowColors.js";

import { lobbiesFor } from "../../../constants/lobbies";
import UiIcon from "components/ui/UiIcon";
import { useViewActive } from "../../../hooks/useViewActivity";
import { LatestRequest } from "../../../lib/latestRequest.js";

// How often the lobby refreshes its open-game list on its own. A tick is
// skipped while the tab is hidden or a game has the screen.
const LOBBY_POLL_MS = 10000;

// Count, loading and sidebar updates don't change the game snapshot.
const LobbyGameRow = React.memo(GameRow);
const LobbyFeaturedSetup = React.memo(FeaturedSetup);
const LobbyRounds = React.memo(CompetitiveRounds);
const LobbyChallenges = React.memo(DailyChallenges);
const LobbyReplies = React.memo(RecentForumReplies);
const LobbyChat = React.memo(Chat);
const LobbyTrades = React.memo(RecentTradesFeed);
const LobbySetups = React.memo(RecentlyPlayedSetups);
const LobbyPoll = React.memo(Poll);

// The list endpoint can return two documents for one game id -- a finished game
// recorded twice, which was live on dev.ultimafia.gg (7Ufg1CxTF appeared twice
// on every page). Rows are keyed by game id, so a duplicate id makes React
// render the list wrongly: an extra row and items in the wrong order, and which
// row lands where depends on what was rendered before, so the same lobby looked
// different each time you came back to it. Show one row per game.
function oneRowPerGame(games) {
  const seen = new Set();
  return games.filter((game) => {
    if (seen.has(game.id)) return false;
    seen.add(game.id);
    return true;
  });
}

function pageUrl(lobby, listType, filter, page) {
  return `/api/game/list?list=${camelCase(listType)}&lobby=${encodeURIComponent(lobby)}&${filter}&page=${page}`;
}

function matchesLanding(entry, url, userId) {
  return entry?.url === url && entry.userId === userId && performance.now() - entry.started < 5000;
}

export default function LobbyBrowser({ firstPage }) {
  const theme = useTheme();
  const defaultLobbyName = "All";
  const [openGames, setOpenGames] = useState({});
  const [refreshButtonIsSpinning, setRefreshButtonIsSpinning] = useState(false);
  const refreshTimeoutRef = useRef(null);
  const openGamesCounts = openGames.counts || {};
  const [listType, setListType] = useState("All");
  const [page, setPage] = useState(1);
  const location = useLocation();
  const navigate = useNavigate();
  const isMountedRef = useRef(true);

  const user = useContext(UserContext);
  const lobbies = lobbiesFor(user);
  const inGame = useContext(InGameContext);
  const errorAlert = useErrorAlert();
  const params = new URLSearchParams(location.search);
  const [lobbyName, setLobbyName] = useState(() => {
    const saved = params.get("lobby") || localStorage.getItem("lobby");
    return lobbies.some((l) => l.name === saved) ? saved : defaultLobbyName;
  });
  // A fast landing response can already be ready before Play mounts. Don't
  // build a skeleton and then replace it in a second synchronous commit.
  const [snapshot, setGames] = useState(() => {
    const entry = firstPage?.current;
    const url = pageUrl(lobbyName, listType, "last=Infinity", 1);
    return matchesLanding(entry, url, user.id) && Array.isArray(entry.games)
      ? oneRowPerGame(entry.games)
      : null;
  });
  const games = snapshot || [];
  const listRequests = useRef(new LatestRequest());
  const countRequests = useRef(new LatestRequest());
  const [loading, setLoading] = useState(snapshot === null);
  const active = useViewActive();
  const [showExtras, setShowExtras] = useState(false);
  // Let the first page of games paint before mounting the feeds. Once shown,
  // keep them mounted across refreshes, lobby switches and retained views.
  useEffect(() => {
    if (loading || showExtras || !active) return;
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => {
        setShowExtras(true);
        if (games.length) import("pages/Game/Game").catch(() => {});
      });
    });
    return () => cancelAnimationFrame(frame);
  }, [active, loading, showExtras, games.length]);
  const currentViewRef = useRef(null);
  currentViewRef.current = { active, lobbyName };

  useEffect(() => {
    if (!active) setLoading(false);
    return () => {
      listRequests.current.invalidate();
      countRequests.current.invalidate();
    };
  }, [active]);

  const glowingHostButton = !openGames.hasOpen;
  const featuredCategory = lobbyName === "Games" ? "minigames" : "main";

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      if (refreshTimeoutRef.current) {
        clearTimeout(refreshTimeoutRef.current);
      }
    };
  }, []);

  // Start the request in the click itself, before rendering the next tab.
  // The URL, selection and page reset then share the same React event batch.
  function selectLobby(name) {
    if (!active) return;
    getGameList(listType, 1, null, { requestedLobby: name });
    setPage(1);
    setRefreshButtonIsSpinning(false);
    syncLobby(name);
  }

  function syncLobby(name) {
    setLobbyName(name);
    localStorage.setItem("lobby", name);
    if (new URLSearchParams(window.location.search).get("lobby") !== name) {
      navigate(location.pathname + `?lobby=${encodeURIComponent(name)}`, { replace: true });
    }
  }

  useEffect(() => {
    if (!active) return;
    document.title = `🔪 Ultimafia Lobby`;
    if (snapshot !== null && firstPage) {
      firstPage.current = null;
      syncLobby(lobbyName);
    } else {
      selectLobby(lobbyName);
    }
    // Counts cover every lobby. Refresh and polling keep them current.
    getOpenGameCounts();
  }, [location.pathname]);

  const getOpenGameCounts = useCallback(async () => {
    if (!currentViewRef.current.active) return;
    const request = countRequests.current.begin();
    return axios.get(`/api/game/openCounts`, { signal: request.signal }).then(({ data }) => {
      if (!isMountedRef.current || !request.isCurrent() || !currentViewRef.current.active) return;

      setOpenGames(data || {});
    }).catch(() => {});
  }, []);

  // The cursor the page now on screen was fetched with. The list endpoint gives
  // open and in-progress games endTime 0, so a cursor recomputed from the items
  // on screen is not the one that produced this page -- reusing the real one is
  // what makes a refresh, a poll, and a return to a lobby show the same list
  // instead of a different slice each time.
  const pageCursorRef = useRef(snapshot === null ? null : {
    lobby: lobbyName, listType, page: 1, value: "last=Infinity",
  });

  const getGameList = async (
    _listType,
    _page,
    finallyCallback = null,
    { background = false, reload = false, requestedLobby = lobbyName } = {}
  ) => {
    if (!currentViewRef.current.active || currentViewRef.current.lobbyName !== lobbyName ||
        (background && loading)) return;
    // A background refresh (the poll) must not flash the loading skeleton on an
    // empty list, so it leaves the loading state alone entirely.
    if (!background) setLoading(true);

    // A reload re-fetches the page already on screen. Paging computes a cursor
    // from the items on screen; a reload reuses the cursor that worked.
    const savedCursor = pageCursorRef.current;
    const filterArg = reload && savedCursor?.lobby === lobbyName &&
      savedCursor.listType === _listType && savedCursor.page === _page
      ? savedCursor.value
      : getPageNavFilterArg(_page, page, games, "endTime");

    if (filterArg == null) {
      if (isMountedRef.current && !background) {
        setLoading(false);
      }
      return;
    }

    const request = listRequests.current.begin();
    try {
      const url = pageUrl(requestedLobby, _listType, filterArg, _page);
      // Consume the landing request once, never on a later poll or account.
      const pending = firstPage?.current;
      if (firstPage) firstPage.current = null;
      let data;
      if (matchesLanding(pending, url, user.id)) {
        data = await pending.response;
      }
      if (!data && request.isCurrent()) {
        ({ data } = await axios.get(url, { signal: request.signal }));
      }
      if (!isMountedRef.current || !request.isCurrent() ||
          !currentViewRef.current.active || currentViewRef.current.lobbyName !== requestedLobby) return;

      if (data.length > 0 || _page === 1) {
        // A failed/obsolete page request must not change the reload cursor.
        pageCursorRef.current = { lobby: requestedLobby, listType: _listType, page: _page, value: filterArg };
        // Axios callbacks aren't batched automatically in React 17.
        unstable_batchedUpdates(() => {
          setListType(_listType);
          setPage(_page);
          setGames(oneRowPerGame(data));
          if (!background) setLoading(false);
        });
      } else if (!background) {
        setLoading(false);
      }
    } catch (err) {
      // A failed background refresh must not raise an alert every tick; the
      // list it already has stays on screen and the next tick tries again.
      if (isMountedRef.current && request.isCurrent() && !background) {
        // If the switch failed, don't leave another lobby's rows under
        // the new tab or use its endTime as the new paging cursor.
        const previous = pageCursorRef.current;
        unstable_batchedUpdates(() => {
          if (previous && previous.lobby !== requestedLobby) {
            syncLobby(previous.lobby);
            setPage(previous.page);
          }
          setLoading(false);
          errorAlert();
        });
      }
    }
    if (isMountedRef.current && request.isCurrent() && finallyCallback) {
      finallyCallback();
    }
  };

  // What the poll loop should call next: the newest functions and the page and
  // lobby the user is looking at. Read through a ref so one interval can do
  // that without being torn down and rebuilt on every render.
  const pollRef = useRef(null);
  pollRef.current = { getGameList, getOpenGameCounts, listType, page, inGame, active, loading };

  // Refresh the list on its own so it does not sit at whatever it showed when
  // the page opened. Ticks are skipped while the tab is hidden (nobody is
  // looking) or while a game has the screen (this lobby is behind it), and one
  // runs straight away when either ends, so the list you come back to is not
  // the one you left behind.
  const pollHasRunRef = useRef(false);
  useEffect(() => {
    let inFlight = false;

    async function poll() {
      const current = pollRef.current;
      if (inFlight || current.inGame || !current.active || current.loading) return;
      if (document.visibilityState !== "visible") return;

      inFlight = true;
      try {
        await current.getOpenGameCounts();
        // A lobby/page can change while counts are in flight. Never let an old
        // poll cancel a newer foreground request using its captured callbacks.
        const latest = pollRef.current;
        if (!latest.active || latest.inGame || latest.loading) return;
        await latest.getGameList(latest.listType, latest.page, null, {
          background: true,
          reload: true,
        });
      } catch (_) {
        // Next tick tries again.
      } finally {
        inFlight = false;
      }
    }

    const interval = setInterval(poll, LOBBY_POLL_MS);
    document.addEventListener("visibilitychange", poll);

    // The effects above already fetch on mount and on a lobby change, so only
    // poll here when this run is a return from a game or a re-shown tab.
    if (pollHasRunRef.current) poll();
    pollHasRunRef.current = true;

    return () => {
      clearInterval(interval);
      document.removeEventListener("visibilitychange", poll);
    };
  }, [inGame, active]);

  const refreshGames = async () => {
    if (!isMountedRef.current) return;

    window.gtag("event", "refreshing_games_hehe", {
      gayness: Math.random(),
    });
    // This is a nice trick to allow spam-clicking the Refresh button
    setRefreshButtonIsSpinning(false);
    await new Promise((res) => setTimeout(res));
    if (!isMountedRef.current || !currentViewRef.current.active ||
        currentViewRef.current.lobbyName !== lobbyName) return;
    setRefreshButtonIsSpinning(true);

    if (refreshTimeoutRef.current) {
      clearTimeout(refreshTimeoutRef.current);
    }

    const callback = async () => {
      // The animation is so beautiful… It must keep spinning! (although the games have already been refreshed)
      const minAnimationTime = 100;
      await new Promise((res) => {
        refreshTimeoutRef.current = setTimeout(res, minAnimationTime);
      });
      // "But bro, this is bad UX - don't leave users hanging" nah, 100ms is short enough
      if (isMountedRef.current) {
        setRefreshButtonIsSpinning(false);
      }
    };
    getGameList(listType, page, callback, { reload: true });
    getOpenGameCounts();
  };

  const allowed = lobbies.some((l) => l.name === lobbyName);
  useEffect(() => {
    if (active && !allowed) {
      pageCursorRef.current = null;
      setGames([]);
      selectLobby(defaultLobbyName);
    }
  }, [active, allowed]);

  if (!user.loaded) return <PageSkeleton />;
  // Allow logged-out users to access LobbyBrowser

  // MUI Tabs measures its node, every tab and a hidden scrollbar node during
  // commit. The lobby only needs a flat selection row, and clicks here also
  // start the game request, so keep that work out of the switch.
  const lobbyTabs = (
    <Stack
      direction="row"
      role="tablist"
      sx={{
        overflowX: "auto",
        borderBottom: 1,
        borderColor: "divider",
        minHeight: 48,
      }}
    >
      {lobbies
        .filter((lobby) => !lobby.hidden)
        .map((lobby) => {
          const selected = lobbyName === lobby.name;
          return (
            <ButtonBase
              key={`lobby-tab-${lobby.name}`}
              role="tab"
              aria-selected={selected}
              disabled={lobby?.disabled}
              onClick={() => selectLobby(lobby.name)}
              sx={{
                position: "relative",
                flexShrink: 0,
                px: 2,
                minHeight: 48,
                color: selected ? "primary.main" : "text.secondary",
                borderBottom: "2px solid",
                borderBottomColor: selected ? "primary.main" : "transparent",
                typography: "button",
                "&.Mui-disabled": { opacity: 0.5 },
              }}
            >
              <div>
                {lobby.displayName}
                {openGamesCounts[lobby.name] && (
                  <span
                    style={{
                      marginLeft: "5px",
                      borderRadius: "50%",
                      backgroundColor: theme.palette.secondary.main,
                      color: "white",
                      padding: "0 5px",
                    }}
                  >
                    {openGamesCounts[lobby.name]}
                  </span>
                )}
              </div>
            </ButtonBase>
          );
        })}
    </Stack>
  );

  // Keep the current list visible while the next one loads, so switching
  // lobbies does not blank the page or flash a spinner. The spinner is only
  // for the very first load, when there is nothing to show yet.
  const gameList =
    loading && games.length === 0 ? (
      <ListSkeleton rows={4} />
    ) : games.length ? (
    <Stack direction="column" spacing={1}>
      {games.map((game) => {
        return (
          <ListItem disablePadding key={game.id}>
            <Box
              className={game.competitive ? "metallic-gold" : undefined}
              sx={{
                backgroundColor: getRowStubColor(game),
                borderTopLeftRadius: "var(--mui-shape-borderRadius)",
                borderBottomLeftRadius: "var(--mui-shape-borderRadius)",
                alignSelf: "stretch",
                minWidth: "16px",
              }}
            />
            <LobbyGameRow
              game={game}
              key={game.id}
              showLobbyName
              showGameTypeIcon
              showGameState
            />
          </ListItem>
        );
      })}
    </Stack>
  ) : (
    <Typography style={{ textAlign: "center" }}>
      No games played recently.
    </Typography>
  );

  const buttons = (
    <Paper>
      <Stack
        direction="row"
        sx={{
          width: "100%",
          alignItems: "center",
          justifyContent: "space-between",
        }}
      >
        <PageNav page={page} onNav={(nextPage) => {
          if (!loading) getGameList(listType, nextPage, null, { reload: nextPage === page });
        }} />
        <Typography variant="h3" color="primary">
          Games
        </Typography>
        <Stack direction="row" spacing={1} alignItems="center">
          {!user.settings?.hideTutorialButton && (
            <Button component={Link} to="/play/tutorial" size="small" variant="outlined" data-testid="tutorial-link">
              <UiIcon name="graduation-cap" size={16} sx={{ mr: 0.5 }} /> Tutorial
            </Button>
          )}
          <div onClick={refreshGames}>
            <RefreshButton isSpinning={refreshButtonIsSpinning} />
          </div>
        </Stack>
      </Stack>
    </Paper>
  );

  return (
    <Stack direction="column" spacing={1}>
      {lobbyTabs}
      <Grid2 container rowSpacing={2} columnSpacing={2}>
        <Grid2 size={{ xs: 12, md: 8 }}>
          <Stack spacing={2}>
            <Stack direction="column" spacing={1}>
              <TutorialLobbyBanner />
              {buttons}
              {gameList}
            </Stack>
            {showExtras && <Comments
              fullWidth
              location={
                lobbyName === "All"
                  ? lobbies
                      .filter((l) => l.name !== "All" && !l.developerOnly)
                      .map((l) =>
                        l.name === "Main" ? "lobby" : `lobby-${l.name}`
                      )
                  : lobbyName === "Main"
                  ? "lobby"
                  : `lobby-${lobbyName}`
              }
              postLocation={lobbyName === "All" ? "lobby" : undefined}
            />}
          </Stack>
        </Grid2>
        <Grid2 size={{ xs: 12, md: 4 }}>
          <Stack spacing={1}>
            <LobbyFeaturedSetup
              featuredCategory={featuredCategory}
              key={featuredCategory}
              glowingHostButton={glowingHostButton}
            />
            {showExtras && (
              <>
                <LobbyRounds />
                <LobbyChallenges />
                <LobbySetups lobby={lobbyName} />
                <LobbyReplies />
                <LobbyChat />
                <LobbyPoll lobby={lobbyName} />
                <LobbyTrades />
              </>
            )}
          </Stack>
        </Grid2>
      </Grid2>
    </Stack>
  );
}
