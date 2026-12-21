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
  UserProvider,
  InGameContext,
} from "./Contexts";
import { getSiteTheme } from "./constants/themes";
import { AlertList, useErrorAlert } from "./components/Alerts";
import { ConnectionBanner } from "./components/ConnectionBanner";
import { RemoteBackendBanner } from "./components/RemoteBackendBanner";
import UserNavSection from "./pages/User/UserNavSection";
import CookieBanner from "./components/CookieBanner";
import IosBetaTicker from "./components/IosBetaTicker";
import LeaveGameDialog from "./components/LeaveGameDialog";
import NavDropdown from "./components/NavDropdown";
import { Loading } from "./components/Loading";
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
const loadProfile = () => import("pages/User/Profile");
const loadFamily = () => import("pages/User/Family");
const loadSettings = () => import("pages/User/Settings");
const loadShop = () => import("pages/User/Shop");
const loadInbox = () => import("pages/User/Inbox");
const loadDeveloperApi = () => import("pages/User/DeveloperApi");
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

const routePreloaders = [
  ["/play", loadPlay],
  ["/community", loadCommunity],
  ["/fame", loadFame],
  ["/learn", loadLearn],
  ["/policy", loadPolicy],
  ["/user/settings", [loadUser, loadSettings]],
  ["/user/shop", [loadUser, loadShop]],
  ["/user/notifications", [loadUser, loadInbox]],
  ["/user/inbox", [loadUser, loadInbox]],
  ["/user/developer", [loadUser, loadDeveloperApi]],
  ["/user/family/", [loadUser, loadFamily]],
  ["/user/", [loadUser, loadProfile]],
  ["/user", [loadUser, loadProfile]],
];

// Start fetching the route module on link intent. Navigation then updates the
// page in one commit instead of flashing the full-page loading fallback.
function preloadRoute(pathname) {
  const match = routePreloaders.find(([prefix]) => pathname.startsWith(prefix));
  if (!match) return;
  const loaders = Array.isArray(match[1]) ? match[1] : [match[1]];
  for (const load of loaders) load().catch(() => {});
}

// Resolve the landing route while site metadata loads, before mounting the
// shell. Signed-in visitors don't need the Firebase sign-in page or a second
// navigation to restore their lobby filter.
function LandingRedirect({ firstPage }) {
  const user = useContext(UserContext);
  const lobby = localStorage.getItem("lobby") || "All";
  useEffect(() => {
    if (!user.loggedIn) return;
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
  }, [firstPage, user.loggedIn, user.id, lobby]);
  if (!user.loggedIn) return <Navigate to="/welcome" replace />;
  return <Navigate to={`/play?lobby=${encodeURIComponent(lobby)}`} replace />;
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
  const { inGame, hostedGameId, hostedGameSearch, leaveGameSession } = useHostedGameSession();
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

  useEffect(() => {
    if (loading) return;
    // Warm the primary section modules when idle so ordinary link travel does
    // not wait on a lazy route chunk.
    const loaders = [
      loadPlay,
      loadCommunity,
      loadFame,
      loadLearn,
      loadPolicy,
      loadUser,
    ];
    const run = () => {
      for (const load of loaders) load().catch(() => {});
    };
    if (typeof window.requestIdleCallback === "function") {
      const id = window.requestIdleCallback(run, { timeout: 3000 });
      return () => window.cancelIdleCallback(id);
    }
    const id = window.setTimeout(run, 800);
    return () => window.clearTimeout(id);
  }, [loading]);

  const siteContent = (
    <AppShell isPhoneDevice={isPhoneDevice} hidden={inGame && !errorContent}>
      <CookieBanner />
      <IosBetaTicker />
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
              <Suspense fallback={<Loading page />}>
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
                  <Route path="*" element={<ViewNavigate to="play" />} />
                </RetainedSiteRoutes>
              </Suspense>
            )}
          </div>
          {/* Only while the user is elsewhere: while a game has the screen the
              warning is pointless, and the Snackbar portals to <body>, where
              the hidden shell does not reach it. */}
          {!inGame && <InGameWarning />}
        </Stack>
      </Stack>
      {/* The large site footer is website chrome; on phones it is hidden so the
          app does not end in a wall of links. Those links remain in the Policy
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
        style={{ display: inGame ? undefined : "none" }}
      >
        <Game
          key={hostedGameId}
          gameId={hostedGameId}
          joinSearch={hostedGameSearch}
          takeSpectatorEntry={spectatorEntry.take}
          active={inGame}
          membershipRequest={membershipRequest}
          onLeave={leaveGameSession}
        />
      </div>
    ) : null;

  const mainContent = (
    <SiteInfoProvider setSiteInfoLoading={setSiteInfoLoading}>
      {location.pathname === "/" && !isUserLoading && <LandingRedirect firstPage={firstPage} />}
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
            <ViewActivityContext.Provider value={inGame}>
              {gameSession}
            </ViewActivityContext.Provider>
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

const SidebarContext = React.createContext(null);

// Keep the page children stable on toggle. Only the shell, sidebar and
// portaled game warning need the width; inheriting it from :root restyles the page.
export function AppShell({ isPhoneDevice, hidden, children }) {
  const narrowDesktop = useMediaQuery("(max-width: 1199px)");
  const [preference, setPreference] = useState(() => {
    const saved = localStorage.getItem("sidebarCollapsed");
    return saved === null ? null : saved === "true";
  });
  const collapsed = preference ?? narrowDesktop;
  const width = collapsed ? "64px" : "240px";
  const onToggle = () => {
    setPreference(!collapsed);
    localStorage.setItem("sidebarCollapsed", String(!collapsed));
  };

  return (
    <SidebarContext.Provider value={{ collapsed, width, onToggle }}>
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
            : { minHeight: "100dvh", paddingLeft: width }),
        }}
      >
        {children}
      </Stack>
    </SidebarContext.Provider>
  );
}

export function Header({ setShowAnnouncementTemporarily }) {
  const { collapsed, width, onToggle } = useContext(SidebarContext);
  const user = useContext(UserContext);
  const isPhoneDevice = useIsPhoneDevice();
  const location = useLocation();
  const isOnWelcomePage = location.pathname === "/welcome" || location.pathname === "/";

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

function InGameWarning() {
  const { width } = useContext(SidebarContext);
  const user = useContext(UserContext);
  const errorAlert = useErrorAlert();
  const isPhoneDevice = useIsPhoneDevice();
  const [leaveDialogOpen, setLeaveDialogOpen] = useState(false);

  useEffect(() => {
    setLeaveDialogOpen(false);
  }, [user.inGame]);

  function onGameLeave() {
    setLeaveDialogOpen(false);
    axios
      .post("/api/game/leave")
      .then(() => {
        user.setInGame(null);
      })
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
        <Button onClick={() => setLeaveDialogOpen(true)} size="small" sx={{ flex: "1" }}>
          Leave
        </Button>
      </Stack>
    </Alert>
  );

  return (
    <>
      {isPhoneDevice ? (
        // In the page flow, so it takes its own space at the end of the
        // scrolling column and never covers the last row.
        user.inGame !== null && (
          <Box
            sx={{
              position: "sticky",
              bottom: 0,
              mt: "auto !important",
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
            ml: `${width} !important`,
            maxWidth: `calc(100vw - ${width} - 48px)`,
          }}
        >
          {warning}
        </Snackbar>
      )}
      <LeaveGameDialog
        open={leaveDialogOpen && user.inGame !== null}
        onClose={() => setLeaveDialogOpen(false)}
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
