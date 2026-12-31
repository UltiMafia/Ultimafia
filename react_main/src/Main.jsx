import React, {
  useState,
  useContext,
  useEffect,
  Suspense,
} from "react";
import { lazyWithRetry } from "./lib/lazyWithRetry";
import {
  Route,
  Link,
  matchRoutes,
  Navigate,
  Routes,
  useLocation,
} from "react-router-dom";
import { ErrorBoundary } from "react-error-boundary";
import axios from "axios";
import { Icon } from "@iconify/react";
import { ThemeProvider, CssBaseline, AppBar, Link as MuiLink, useMediaQuery } from "@mui/material";

import {
  UserContext,
  SiteInfoContext,
  SiteInfoProvider,
  SiteSidebarContext,
  UserProvider,
  InGameContext,
} from "./Contexts";
import { getSiteTheme } from "./constants/themes";
import { AlertList, useErrorAlert } from "./components/Alerts";
import { ConnectionBanner } from "./components/ConnectionBanner";
import { RemoteBackendBanner } from "./components/RemoteBackendBanner";
import UserNavSection from "./pages/User/UserNavSection";
import CookieBanner from "./components/CookieBanner";
import LeaveGameDialog from "./components/LeaveGameDialog";
import NavDropdown from "./components/NavDropdown";
import { Loading } from "./components/Loading";
import { RouteSkeleton, userPageRoutes } from "./components/RouteSkeleton";
import { MobileNav } from "./components/MobileNav";
import { ProfileSheetProvider } from "./components/ProfileSheet";
import { SheetProvider } from "./components/Sheet";
import ThemeColorMeta from "./components/ThemeColorMeta";
import RetainedSiteRoutes from "./components/RetainedSiteRoutes";
import { useSiteScroll } from "./hooks/useSiteScroll";
import { DmWindowProvider } from "./components/dms/DmWindowContext";
import FloatingDmWindow from "./components/dms/FloatingDmWindow";
import { StrategyWindowsProvider } from "./components/strategyWindows/StrategyWindowsContext";
import FloatingStrategyWindows from "./components/strategyWindows/FloatingStrategyWindows";
import ViewOverlayBoundary from "./components/ViewOverlayBoundary";
import { AppLocationContext, ViewActivityContext, ViewNavigate } from "./hooks/useViewActivity";
import { useAppViewport } from "./hooks/useAppViewport";
import { gameIdAt, useHostedGameSession } from "./hooks/useHostedGameSession";
import { useSiteTitleRestore } from "./hooks/useSiteTitleRestore";
import { StartSpectating, useSpectatorEntry } from "./hooks/useSpectatorEntry";
import { browserReservesBottomSafeArea } from "./utils/platform";
import "css/main.css";
import "css/pixelArt.css";
import "css/accessibility.css";

import SiteNavigation from "./components/SiteNavigation";
import {
  Box,
  Stack,
  Paper,
  Typography,
  Button,
  Snackbar,
  Alert,
  AlertTitle,
} from "@mui/material";

import { Announcement } from "./components/alerts/Announcement";
import SiteLogo from "./components/SiteLogo";
import UiIcon from "./components/ui/UiIcon";
import { useIsPhoneDevice } from "./hooks/useIsPhoneDevice";
import { useSnowstorm } from "./hooks/useSnowstorm";
import { GuestAuthButtons } from "./components/GuestAuthButtons";
import FirebaseRedirectHandler from "./components/FirebaseRedirectHandler";
import { lobbiesFor } from "./constants/lobbies";
import { IOS_BETA_URL } from "./constants/iosBeta";
import { visibleSiteNavigation } from "./lib/siteNavigation";

// Component to handle snowstorm with user settings
function SnowstormController() {
  const user = useContext(UserContext);
  const disableSnowstorm = user?.settings?.disableSnowstorm || false;
  useSnowstorm(disableSnowstorm);
  return null;
}

function ErrorBox({ error, resetErrorBoundary }) {
  const location = useLocation();
  const [errorLocation, setErrorLocation] = useState(location.pathname);

  useEffect(() => {
    console.error(error);
  }, []);

  useEffect(() => {
    if (location.pathname !== errorLocation) {
      resetErrorBoundary();
    }
  }, [location.pathname]);

  return (
    <Paper
      sx={{
        mx: "auto",
        my: "10%",
        p: 1,
        width: "320px",
      }}
    >
      <Stack direction="column" spacing={1}>
        <Typography variant="h3">Error:</Typography>
        <Typography color="red" sx={{ wordBreak: "break-word" }}>
          {error.message}
        </Typography>
        <Button onClick={resetErrorBoundary}>Refresh</Button>
      </Stack>
    </Paper>
  );
}

function ErrorFallback({ error, resetErrorBoundary }) {
  const { pathname } = useLocation();
  const gameId = gameIdAt(pathname);

  useEffect(() => {
    if (gameId) {
      console.error(error);
      // The game and its router subtree have unmounted. Start the lobby
      // outside the failed boundary and keep Back from reopening this entry.
      window.location.replace("/play");
    }
  }, [error, gameId]);

  if (gameId) return <a href="/play">Return to lobby</a>;

  const errorBox = (
    <ErrorBox error={error} resetErrorBoundary={resetErrorBoundary} />
  );
  return <Main errorContent={errorBox} />;
}

function ErrorFallbackNoMain({ error, resetErrorBoundary }) {
  return <ErrorBox error={error} resetErrorBoundary={resetErrorBoundary} />;
}

// Route components must be created once, at module scope. Calling lazy()
// inside Main gave every route a new component type on each Main render, so
// any Main state change (e.g. crossing the md breakpoint on resize/rotation,
// theme change) unmounted and remounted the whole page: its API calls re-ran
// and the game page reconnected its socket.
const loadGame = () => import("pages/Game/Game");
const loadPlay = () => import("pages/Play/Play");
const loadCommunity = () => import("pages/Community/Community");
const loadFame = () => import("pages/Fame/Fame");
const loadLearn = () => import("pages/Learn/Learn");
const loadPolicy = () => import("pages/Policy/Policy");
const loadUser = () => import("pages/User/User");
const Game = lazyWithRetry(loadGame);
const Play = lazyWithRetry(loadPlay);
const Community = lazyWithRetry(loadCommunity);
const Fame = lazyWithRetry(loadFame);
const Learn = lazyWithRetry(loadLearn);
const Policy = lazyWithRetry(loadPolicy);
const Metrics = lazyWithRetry(() => import("pages/Activity/Metrics"));
const User = lazyWithRetry(loadUser);
const Welcome = lazyWithRetry(() => import("pages/Welcome/Welcome"));
const Banned = lazyWithRetry(() => import("pages/Banned/Banned"));
const NotFound = lazyWithRetry(() => import("pages/Status/NotFound"));

// Use the router's segment boundaries and ranking for static and dynamic paths.
const routePreloaders = [
  { path: "play/*", load: loadPlay },
  { path: "community/*", load: loadCommunity },
  { path: "fame/*", load: loadFame },
  { path: "learn/*", load: loadLearn },
  { path: "policy/*", load: loadPolicy },
  {
    path: "user",
    load: loadUser,
    children: userPageRoutes,
  },
];

// Fetch parent and child in parallel. Only navigation should trigger error recovery.
function preloadRoute(pathname) {
  for (const { route } of matchRoutes(routePreloaders, pathname) ?? []) {
    route.load().catch(() => {});
  }
}

// Resolve the lobby and start loading its first page while site metadata loads.
function LandingRedirect({ firstPage }) {
  const user = useContext(UserContext);
  const savedLobby = localStorage.getItem("lobby");
  const lobby = lobbiesFor(user).some(({ name }) => name === savedLobby) ? savedLobby : "All";
  useEffect(() => {
    const url = `/api/game/list?list=all&lobby=${encodeURIComponent(lobby)}&last=Infinity&page=1`;
    const preload = window.__lobbyLanding;
    const usePreload = preload?.url === url && preload.lobby === lobby &&
      performance.now() - preload.started < 5000;
    if (usePreload) window.__lobbyLanding = null;
    const entry = usePreload
      ? { url, userId: user.id, started: preload.started }
      : { url, userId: user.id, started: performance.now() };
    entry.response = (usePreload ? preload.promise : axios.get(url).then(({ data }) => data))
      .then((data) => {
        if (Array.isArray(data)) entry.games = data;
        return data;
      })
      .catch(() => null);
    firstPage.current = entry;
  }, [firstPage, user.id, lobby]);
  return <Navigate to={`/play?lobby=${encodeURIComponent(lobby)}`} replace />;
}

function EntryRedirects({ firstPage, isUserLoading }) {
  const { pathname } = useLocation();
  return pathname === "/" && !isUserLoading
    ? <LandingRedirect firstPage={firstPage} />
    : null;
}

// The game session is rendered outside the route table, so the route table must
// not treat a game URL as an unknown site path and redirect away from it.
function Main(props) {
  const errorContent = props.errorContent;

  const [isUserLoading, setUserLoading] = useState(true);
  const [siteTheme, setSiteTheme] = useState(() => getSiteTheme());
  const [isSiteInfoLoading, setSiteInfoLoading] = useState(true);
  const [showAnnouncementTemporarily, setShowAnnouncementTemporarily] =
    useState(false);

  const isPhoneDevice = useIsPhoneDevice();

  const location = useLocation();
  const isFamePage =
    location.pathname === "/fame" || location.pathname.startsWith("/fame/");
  // Size the phone shell and game session to the visual viewport.
  useAppViewport();

  // Who owns the bottom safe area: Firefox on Android already keeps the layout
  // viewport clear of it, while iOS browsers and Chrome on Android hand the
  // strip to the page, so the bottom bar has to fill it there. css/main.css
  // reads this.
  useEffect(() => {
    const root = document.documentElement;
    if (browserReservesBottomSafeArea()) root.removeAttribute("data-bottom-inset");
    else root.setAttribute("data-bottom-inset", "page");
    return () => root.removeAttribute("data-bottom-inset");
  }, []);
  const {
    inGame,
    inReview,
    resolvingGame,
    hostedGameId,
    hostedGameSearch,
    leaveGameSession,
    reviewGameId,
    reviewGameSearch,
    leaveReviewSession,
    markHostedGameAsReview,
  } = useHostedGameSession();
  const routeGameId = gameIdAt(location.pathname);
  const hostedGameActive = Boolean(inGame && !inReview && !resolvingGame && hostedGameId && hostedGameId === routeGameId);
  useSiteTitleRestore(inGame, location);
  const spectatorEntry = useSpectatorEntry(hostedGameId);
  // A lobby Join/Spectate click carries the requested role in navigation
  // state. The mounted Game applies it over its existing socket.
  const membershipRequest = location.state?.requestedMembership
    ? {
        membership: location.state.requestedMembership,
        key: location.key,
      }
    : null;

  useEffect(() => {
    const root = document.documentElement;
    if (inGame) root.setAttribute("data-game-view", "active");
    else root.removeAttribute("data-game-view");
    return () => root.removeAttribute("data-game-view");
  }, [inGame]);

  const loading = isUserLoading || isSiteInfoLoading;
  const siteWrapper = useSiteScroll(!loading && !inGame, isPhoneDevice);
  const firstPage = React.useRef(null);

  // Overlap route code with session and site metadata. A speculative import
  // failure must not reload the current page; the route owns error recovery.
  useEffect(() => {
    if (inGame) loadGame().catch(() => {});
    else if (location.pathname === "/play" || location.pathname === "/") {
      loadPlay().catch(() => {});
    }
  }, [inGame, location.pathname]);

  useEffect(() => {
    function onIntent(event) {
      const anchor = event.target?.closest?.("a[href]");
      if (!anchor) return;
      let url;
      try {
        url = new URL(anchor.href, window.location.origin);
      } catch (_) {
        return;
      }
      if (url.origin !== window.location.origin) return;
      preloadRoute(url.pathname);
    }
    const events = ["pointerover", "focusin", "pointerdown"];
    for (const name of events) {
      document.addEventListener(name, onIntent, { passive: true, capture: true });
    }
    return () => {
      for (const name of events) {
        document.removeEventListener(name, onIntent, { capture: true });
      }
    };
  }, []);

  const siteContent = (
    <AppShell isPhoneDevice={isPhoneDevice} hidden={inGame && !errorContent}>
      <CookieBanner />
      <Header
        setShowAnnouncementTemporarily={setShowAnnouncementTemporarily}
      />
      <Stack ref={siteWrapper} direction="row" className="site-wrapper" sx={{
        flex: "1",
        justifyContent: "center",
        // On phones, the content scrolls inside the frame instead of the page.
        ...(isPhoneDevice ? { overflowY: "auto", minHeight: 0 } : {}),
      }}>
        <Stack direction="column" spacing={1} sx={{
          margin: "0 auto",
          px: isPhoneDevice ? 1 : 3,
          py: 1,
          width: isFamePage ? { xs: "100%", lg: "1328px" } : "1080px",
          maxWidth: "100%",
        }}>
          <Announcement
            showAnnouncementTemporarily={showAnnouncementTemporarily}
            setShowAnnouncementTemporarily={setShowAnnouncementTemporarily}
          />
          <div className="inner-container">
            {errorContent ? (
              errorContent
            ) : (
              <Suspense fallback={<RouteSkeleton />}>
                <RetainedSiteRoutes active={!inGame}>
                  <Route path="welcome" element={<Welcome />} />
                  <Route path="play/*" element={<Play firstPage={firstPage} />} />
                  <Route path="community/*" element={<Community />} />
                  <Route path="fame/*" element={<Fame />} />
                  <Route path="learn/*" element={<Learn />} />
                  <Route path="policy/*" element={<Policy />} />
                  <Route path="activity/metrics" element={<Metrics />} />
                  <Route path="activity/*" element={<ViewNavigate to="/activity/metrics" replace />} />

                  <Route path="user/*" element={<User />} />
                  <Route path="*" element={<NotFound />} />
                </RetainedSiteRoutes>
              </Suspense>
            )}
          </div>
          {/* Only while the user is elsewhere: while a game has the screen the
              warning is pointless, and the Snackbar portals to <body>, where
              the hidden shell does not reach it. */}
          {!inGame && <InGameWarning />}
          {isPhoneDevice && (
            <Box component="footer" sx={{ display: "flex", justifyContent: "center", py: 2 }}>
              <IosBetaFooterLink />
            </Box>
          )}
        </Stack>
      </Stack>
      {/* The large site footer is website chrome; on phones only the compact
          iOS beta link is shown at the end of the scrolling content, so the app
          does not end in a wall of links. Those links remain in the Policy
          menu and the pages themselves. */}
      {!isPhoneDevice && <Footer />}
      {isPhoneDevice && <MobileNav />}
    </AppShell>
  );

  // The game session is rendered outside the route table so that navigating
  // between site pages does not unmount it. It is hidden, not unmounted, while
  // the user is elsewhere, and is torn down only when the game leaves.
  const gameSession =
    hostedGameId && !errorContent ? (
      <div
        className="game-session"
        style={{ display: hostedGameActive ? undefined : "none" }}
      >
        <Game
          key={hostedGameId}
          gameId={hostedGameId}
          joinSearch={hostedGameSearch}
          takeSpectatorEntry={spectatorEntry.take}
          active={hostedGameActive}
          membershipRequest={hostedGameActive ? membershipRequest : null}
          onLeave={leaveGameSession}
          onEnterReview={markHostedGameAsReview}
        />
      </div>
    ) : null;

  // Opening a finished game's review while seated in a live game mounts the
  // review in its own slot so the live game stays connected and hidden.
  const showReviewWarning =
    inReview && !errorContent && hostedGameId && hostedGameId !== reviewGameId;
  const reviewSession =
    reviewGameId && !errorContent ? (
      <div className="game-session">
        <Game
          key={`review:${reviewGameId}`}
          gameId={reviewGameId}
          joinSearch={reviewGameSearch}
          active={inReview}
          initialReview
          onLeave={leaveReviewSession}
          overGameWarning={
            isPhoneDevice && showReviewWarning ? <InGameWarning inFlow /> : null
          }
        />
      </div>
    ) : null;

  const resolvingGameOverlay =
    resolvingGame && !errorContent ? (
      <div className="game-session">
        <Loading />
      </div>
    ) : null;

  const mainContent = (
    <SiteInfoProvider setSiteInfoLoading={setSiteInfoLoading}>
      <EntryRedirects firstPage={firstPage} inGame={inGame} isUserLoading={isUserLoading} />
      {(loading || location.pathname === "/") && <Loading />}
      {!loading && location.pathname !== "/" && (
        <AppLocationContext.Provider value={location}>
        {/* Guide windows are hosted here rather than inside the game page, so a
            popped-out guide stays on screen while the user plays and while
            they browse setups. */}
        <StrategyWindowsProvider>
        <SheetProvider>
          <ProfileSheetProvider>
            <ThemeColorMeta />
            <DmWindowProvider>
            <InGameContext.Provider value={inGame}>
              <ViewOverlayBoundary active={!inGame}>
                <StartSpectating.Provider value={spectatorEntry.start}>
                  {siteContent}
                </StartSpectating.Provider>
              </ViewOverlayBoundary>
            </InGameContext.Provider>
            {/* Floating DMs follow the user across site pages and are
                unmounted on game pages (their state is kept). */}
            {!inGame && !errorContent && <FloatingDmWindow />}
            </DmWindowProvider>
            <ViewActivityContext.Provider value={hostedGameActive}>
              {gameSession}
            </ViewActivityContext.Provider>
            {reviewSession && (
              <ViewActivityContext.Provider value={inReview}>
                {reviewSession}
              </ViewActivityContext.Provider>
            )}
            {resolvingGameOverlay}
            {!isPhoneDevice && showReviewWarning && (
              <InGameWarning overGame />
            )}
            <AlertList />
            <ConnectionBanner />
            <RemoteBackendBanner />
            <FloatingStrategyWindows />
          </ProfileSheetProvider>
        </SheetProvider>
        </StrategyWindowsProvider>
        </AppLocationContext.Provider>
      )}
    </SiteInfoProvider>
  );

  return (
    <ThemeProvider theme={siteTheme} noSsr defaultMode="dark">
      <CssBaseline enableColorScheme />
      <Suspense fallback={<Loading />}>
        <ErrorBoundary
          FallbackComponent={
            errorContent !== undefined ? ErrorFallbackNoMain : ErrorFallback
          }
          onReset={() =>
            (window.location.href =
              window.location.origin + window.location.pathname)
          }
        >
          <UserProvider
            setUserLoading={setUserLoading}
            setSiteTheme={setSiteTheme}
          >
            <SnowstormController />
            <FirebaseRedirectHandler />
            <Routes>
              {/* Full page, outside the site shell: a site-banned user can
                  see why and appeal, and nothing else. */}
              <Route path="/banned" element={<Banned />} />
              <Route path="/*" element={mainContent} />
            </Routes>
          </UserProvider>
        </ErrorBoundary>
      </Suspense>
    </ThemeProvider>
  );
}

// Keep the page children stable on toggle. Share the width with the sidebar
// and overlays without inheriting it from :root and restyling the page.
export function AppShell({ isPhoneDevice, hidden, children }) {
  const narrowDesktop = useMediaQuery("(max-width: 1199px)");
  const [preference, setPreference] = useState(() => {
    const saved = localStorage.getItem("sidebarCollapsed");
    return saved === null ? null : saved === "true";
  });
  const collapsed = preference ?? narrowDesktop;
  const width = collapsed ? "64px" : "240px";
  const pageOffset = isPhoneDevice ? "0px" : width;
  const onToggle = () => {
    setPreference(!collapsed);
    localStorage.setItem("sidebarCollapsed", String(!collapsed));
  };

  return (
    <SiteSidebarContext.Provider value={{ collapsed, width, pageOffset, onToggle }}>
      <Stack
        className="app-shell"
        sx={{
          backgroundColor: "background.paper",
          // Kept mounted while a game is displayed.
          display: hidden ? "none" : undefined,
          ...(isPhoneDevice
            ? {
                // The keyboard covers the site bottom nav; only the game
                // session insets for the keyboard.
                position: "fixed",
                inset: 0,
                overflow: "hidden",
              }
            : { minHeight: "100dvh", paddingLeft: pageOffset }),
        }}
      >
        {children}
      </Stack>
    </SiteSidebarContext.Provider>
  );
}

export function Header({ setShowAnnouncementTemporarily }) {
  const { collapsed, width, onToggle } = useContext(SiteSidebarContext);
  const user = useContext(UserContext);
  const isPhoneDevice = useIsPhoneDevice();
  const location = useLocation();
  const isOnWelcomePage = location.pathname === "/welcome";

  const openAnnouncements = () => {
    setShowAnnouncementTemporarily(true);
  };

  if (!isPhoneDevice) {
    return (
      <SiteNavigation user={user} collapsed={collapsed} width={width} onToggle={onToggle}>
        {user.loggedIn ? (
          <UserNavSection
            collapsed={collapsed}
            openAnnouncements={openAnnouncements}
            user={user}
            useUnreadNotifications={useUnreadNotifications}
          />
        ) : (
          !isOnWelcomePage && <GuestAuthButtons collapsed={collapsed} />
        )}
      </SiteNavigation>
    );
  }

  return (
    <AppBar position="sticky" sx={{
      backgroundColor: "background.paper",
      color: "text.primary",
    }}>

      {/* Mobile AppBar */}
      {isPhoneDevice && (
        <Stack direction="row" sx={{
          alignItems: "center",
          width: "100%",
          px: 1,
          py: 0.5,
          overflow: "hidden",
        }}>
          {/* Unified mobile menu */}
          <NavDropdown
            isMobileMenu={true}
            groups={visibleSiteNavigation(user).map(({ heading, links }) => ({
              label: heading,
              items: links.map(({ label, path, icon }) => ({
                text: label,
                path,
                icon: <UiIcon name={icon} />,
              })),
            }))}
          />
          <SiteLogo small flexible />
          {/* User section */}
          <div style={{ flex: "1 0" }}>
            {/* Signed-out auth lives in the phone bottom navigation; the header
                Login/Register buttons overflowed the bar. */}
            {user.loggedIn && (
              <UserNavSection
                openAnnouncements={openAnnouncements}
                user={user}
                useUnreadNotifications={useUnreadNotifications}
              />
            )}
          </div>
        </Stack>
      )}

    </AppBar>
  );
}

export function InGameWarning({ overGame = false, inFlow = false }) {
  const { width } = useContext(SiteSidebarContext);
  const user = useContext(UserContext);
  const errorAlert = useErrorAlert();
  const isPhoneDevice = useIsPhoneDevice();
  const [leaveGameId, setLeaveGameId] = useState(null);

  useEffect(() => {
    setLeaveGameId(null);
  }, [user.inGame]);

  function onGameLeave() {
    if (!leaveGameId || leaveGameId !== user.inGame) return;
    setLeaveGameId(null);
    axios
      .post("/api/game/leave", { gameId: leaveGameId })
      .then(() => user.refreshGameMembership())
      .catch(errorAlert);
  }

  const warning = (
    <Alert
      severity="warning"
      variant="outlined"
      sx={{
        width: "100%",
        backgroundColor: "background.paper",
        alignItems: "center",
        py: 0.5,
      }}
      slotProps={{
        message: {
          sx: {
            flex: "1",
          },
        },
      }}
    >
      <AlertTitle sx={{ mb: 0.5, fontSize: "0.9rem" }}>
        You are in a game in progress.
      </AlertTitle>
      <Stack direction="row" spacing={1} alignItems="center">
        <Button
          component={Link}
          to={`/game/${user.inGame}`}
          size="small"
          sx={{ flex: "1" }}
        >
          Return
        </Button>
        <Button onClick={() => setLeaveGameId(user.inGame)} size="small" sx={{ flex: "1" }}>
          Leave
        </Button>
      </Stack>
    </Alert>
  );

  return (
    <>
      {isPhoneDevice ? (
        // On site pages the warning takes its own space at the end of the
        // scrolling column and never covers the last row. Inside a review,
        // MobileLayout renders it in the game column above the tab bar.
        user.inGame !== null && (
          <Box
            sx={{
              ...(inFlow
                ? { flexShrink: 0, p: 1 }
                : { position: "sticky", bottom: 0, mt: "auto !important" }),
              zIndex: "snackbar",
            }}
          >
            {warning}
          </Box>
        )
      ) : (
        <Snackbar
          open={user.inGame !== null}
          anchorOrigin={{ vertical: "bottom", horizontal: "left" }}
          sx={{
            ml: `${overGame ? "0px" : width} !important`,
            maxWidth: overGame ? "calc(100vw - 48px)" : `calc(100vw - ${width} - 48px)`,
          }}
        >
          {warning}
        </Snackbar>
      )}
      <LeaveGameDialog
        open={leaveGameId !== null && leaveGameId === user.inGame}
        onClose={() => setLeaveGameId(null)}
        onConfirm={onGameLeave}
        warningMessage="Leaving while your participation is still required may result in a penalty."
      />
    </>
  );
}

// Custom hook to get unread notification count
function useUnreadNotifications() {
  const [unreadCount, setUnreadCount] = useState(0);
  const [nextRestart, setNextRestart] = useState();
  const siteInfo = useContext(SiteInfoContext);

  useEffect(() => {
    getNotifs();
    var notifGetInterval = setInterval(() => getNotifs(), 10 * 1000);
    return () => clearInterval(notifGetInterval);
  }, []);

  useEffect(() => {
    if (siteInfo.notifsBumpToken) getNotifs();
  }, [siteInfo.notifsBumpToken]);

  useEffect(() => {
    if (nextRestart && nextRestart > Date.now()) {
      var restartMinutes = Math.ceil((nextRestart - Date.now()) / 1000 / 60);
      siteInfo.showAlert(
        `The server will be restarting in ${restartMinutes} minutes.`,
        "basic",
        true
      );
    }
  }, [nextRestart]);

  function getNotifs() {
    axios
      .get("/api/notifs/unreadCount")
      .then((res) => {
        setNextRestart(res.data.nextRestart);
        setUnreadCount(res.data.count);
      })
      .catch(() => {});
  }

  return unreadCount;
}

function IosBetaFooterLink() {
  if (!IOS_BETA_URL) return null;

  return (
    <MuiLink
      variant="body2"
      href={IOS_BETA_URL}
      target="_blank"
      rel="noopener noreferrer"
      sx={{ display: "inline-flex", alignItems: "center", gap: 0.5 }}
    >
      <Icon icon="simple-icons:apple" /> UltiMafia for iOS public beta
    </MuiLink>
  );
}

function Footer() {
  const isPhoneDevice = useIsPhoneDevice();
  let year = new Date().getYear() + 1900;

  return (
    <AppBar position="static" sx={{
      backgroundColor: "background.paper",
      color: "text.primary",
    }}>
      <Stack direction="column" spacing={2} sx={{
        p: 2,
        alignItems: "center",
        textAlign: "center",
        "& a": {
          textDecoration: "none",
        },
      }}>
        <Stack direction="row" spacing={2} sx={{
          fontSize: "xx-large",
        }}>
          <MuiLink
            href="https://github.com/UltiMafia/Ultimafia"
            rel="noopener noreferrer nofollow"
            sx={{ display: "flex", }}
          >
            <Icon icon="simple-icons:github" />
          </MuiLink>
          <MuiLink
            href="https://ko-fi.com/ultimafia"
            rel="noopener noreferrer nofollow"
            sx={{ display: "flex", }}
          >
            <Icon icon="simple-icons:kofi" />
          </MuiLink>
          <MuiLink
            href="https://discord.gg/C5WMFpYRHQ"
            target="blank"
            rel="noopener noreferrer nofollow"
            sx={{ display: "flex", }}
          >
            <Icon
              icon="simple-icons:discord"
              style={{ color: "#5865F2" }}
            />
          </MuiLink>
        </Stack>
        <IosBetaFooterLink />
        <Typography variant="body2" sx={{ textAlign: "center" }}>
          By accessing this website, you agree to our{" "}
          <MuiLink
            component={Link}
            to="/policy/tos"
          >
            Terms of Service
          </MuiLink>
          {" "}and{" "}
          <MuiLink
            component={Link}
            to="/policy/privacy"
          >
            Privacy Policy
          </MuiLink>
          .
        </Typography>
        <Stack direction={isPhoneDevice ? "column" : "row"} spacing={isPhoneDevice ? 0.5 : 2} sx={{
        }}>
          <Typography variant="body2">
            © {year} UltiMafia
          </Typography>
          <MuiLink
            variant="body2"
            href="https://github.com/r3ndd/BeyondMafia-Integration"
            rel="noopener noreferrer nofollow"
          >
            {"Built on code provided by rend"}
          </MuiLink>
          <MuiLink
            variant="body2"
            target="_blank"
            href="https://www.youtube.com/@fredthemontymole"
            rel="noopener noreferrer nofollow"
          >
            <Icon icon="simple-icons:youtube" style={{ marginRight: 4 }} /> Featuring music by FredTheMole
          </MuiLink>
          <MuiLink
            variant="body2"
            target="_blank"
            href="https://ultimafia.com/user/2oDrE3Ueq"
          >
            Additional music by Jumpy
          </MuiLink>
        </Stack>
      </Stack>
    </AppBar>
  );
}

export default Main;
