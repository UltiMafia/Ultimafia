import React, {
  useCallback,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  useContext,
} from "react";
import { setCaptchaVisible } from "./utils";
import update from "immutability-helper";
import MuiLink from "@mui/material/Link";

import { AlertFadeTimeout, AlertFadeDuration } from "./Constants";
import axios from "axios";
import { GlobalStyles, useColorScheme, useTheme } from "@mui/material";
import { getIconFilter } from "utilsFolder/iconFilter";
import { generateContrastLookup, autoContrastColor } from "utilsFolder/autoContrast";
import { getSiteTheme } from "./constants/themes";
import { resolveFontFamilySetting } from "./constants/fontFamilies";
import { useVisiblePolling } from "./hooks/useVisiblePolling";

export const UserContext = React.createContext();
export const SiteInfoContext = React.createContext();
export const GameContext = React.createContext();
export const SiteSidebarContext = React.createContext({ pageOffset: "0px" });

// Whether a game session currently has the screen. Main keeps the site shell
// mounted but hidden behind the game, so a component in the shell cannot tell
// from the location that a game took over -- and MUI overlays portal out of the
// shell to <body>, where "hidden" does not reach them. Components that own such
// an overlay read this to close themselves when a game is shown.
export const InGameContext = React.createContext(false);

export function UserProvider({
  children,
  setUserLoading,
  setSiteTheme,
}) {
  const siteInfo = useContext(SiteInfoContext);
  const theme = useTheme();
  const [inGame, setInGameState] = useState(null);
  // Profile/settings writes can replace the user record with an older copy.
  const [permissions, setPermissions] = useState(null);
  const membershipRequestRef = useRef(0);
  const membershipFlightRef = useRef(null);
  const permissionsAcceptedRef = useRef(0);
  const heartRequestRef = useRef(0);
  const heartAcceptedRef = useRef({ userId: null, request: 0 });
  const sessionRequestRef = useRef(0);
  const heartFlightRef = useRef(null);
  const heartLastStartedRef = useRef(0);
  const cancelHeartRefresh = useCallback(() => {
    const flight = heartFlightRef.current;
    if (!flight) return;
    flight.cancelled = true;
    flight.pending = false;
    flight.source.cancel("Heart refresh no longer belongs to this session");
    heartFlightRef.current = null;
  }, []);
  const setInGame = useCallback((value) => {
    // A lifecycle event supersedes any membership lookup already in flight.
    membershipRequestRef.current += 1;
    membershipFlightRef.current?.abort();
    membershipFlightRef.current = null;
    setInGameState(value);
  }, []);
  const [dpiCorrection, setDpiCorrection] = useState(undefined);
  const [iconFilter, setIconFilter] = useState({});
  const [user, setUser] = useState({
    loggedIn: false,
    loaded: false,
    perms: {},
    rank: 0,
    blockedUsers: [],
    settings: {},
    itemsOwned: {},
  });

  const userIdRef = useRef(user.id);
  userIdRef.current = user.id;
  const perms = permissions && permissions.userId === user.id ? permissions.perms : user.perms;

  const clear = useCallback((guestSignupsEnabled) => {
    sessionRequestRef.current += 1;
    heartRequestRef.current += 1;
    cancelHeartRefresh();
    setInGame(null);
    setPermissions(null);
    setUser((current) => ({
      loggedIn: false,
      loaded: true,
      guestSignupsEnabled: guestSignupsEnabled ?? current.guestSignupsEnabled ?? true,
      perms: {},
      rank: 0,
      blockedUsers: [],
      settings: {},
      itemsOwned: {},
    }));
  }, [setInGame, cancelHeartRefresh]);

  function blockUserToggle(userId) {
    var userIndex = user.blockedUsers.indexOf(userId);

    if (userIndex === -1) {
      setUser(
        update(user, {
          blockedUsers: {
            $push: [userId],
          },
        })
      );
    } else {
      setUser(
        update(user, {
          blockedUsers: {
            $splice: [[userIndex, 1]],
          },
        })
      );
    }
  }

  function updateSetting(prop, value) {
    setUser(
      update(user, {
        settings: {
          [prop]: {
            $set: value,
          },
        },
      })
    );
  }

  user.gamesPlayed = user.gamesPlayed || 0;
  user.canPlayRanked = !!perms?.playRanked;

  const autoContrastEnabled = user && user.settings && user.settings.minimumContrast !== undefined && user.settings.minimumContrast !== "none";
  const minimumContrast = !autoContrastEnabled ? 0 : Math.max(0, Number.parseFloat(user.settings.minimumContrast));

  // Building the lookup is lazy now, so it can be derived during render instead
  // of via an effect. That drops a render pass and means the very first paint
  // already has the adjusted colors rather than flashing unadjusted ones.
  const contrastLookup = useMemo(
    () => generateContrastLookup(theme.palette.background.paper, minimumContrast),
    [theme.palette.background.paper, minimumContrast]
  );

  function _autoContrastColor(color) {
    if (minimumContrast == 0) {
      return color;
    }
    else {
      return autoContrastColor(color, theme.palette.background.paper, contrastLookup, minimumContrast);
    }
  };

  const siteInfoRef = useRef(siteInfo);
  siteInfoRef.current = siteInfo;

  // Refresh only balances: a late response must not overwrite local settings or
  // resurrect membership while finished/left cleanup is still in progress.
  const applyHeartInfo = useCallback((data, request, userId) => {
    if (request !== heartRequestRef.current || !userId || data.id !== userId || userIdRef.current !== userId) return;
    const sessionRequest = sessionRequestRef.current;
    heartAcceptedRef.current = { userId, request };
    setUser(current => {
      // A later request starting is not a reason to drop this accepted snapshot.
      // Updaters apply in order; only an account/session change invalidates it.
      if (sessionRequest !== sessionRequestRef.current || current.id !== userId) return current;
      // An unchanged balance shouldn't re-render every user context consumer.
      if (current.goldHearts === data.goldHearts) return current;
      return {
        ...current,
        goldHearts: data.goldHearts,
      };
    });
  }, []);

  const refreshHearts = useCallback(async (followUp = true) => {
    const userId = userIdRef.current;
    if (!userId) return;
    const active = heartFlightRef.current;
    if (active && active.userId === userId) {
      // Lifecycle events can happen after the server took its snapshot. Keep
      // one trailing refresh, but polling/focus must not invalidate or queue it.
      if (followUp) active.pending = true;
      return;
    }
    if (!followUp && Date.now() - heartLastStartedRef.current < 30000) return;
    cancelHeartRefresh();
    const flight = {
      userId,
      pending: false,
      cancelled: false,
      source: axios.CancelToken.source(),
    };
    heartFlightRef.current = flight;
    try {
      do {
        flight.pending = false;
        const request = ++heartRequestRef.current;
        heartLastStartedRef.current = Date.now();
        try {
          const { data } = await axios.get("/api/user/info", {
            timeout: 45000,
            cancelToken: flight.source.token,
          });
          if (!flight.cancelled) applyHeartInfo(data, request, userId);
        } catch (_) {
          // Keep the last known balance; failure does not mean zero hearts.
        }
      } while (flight.pending && !flight.cancelled && userIdRef.current === userId);
    } finally {
      if (heartFlightRef.current === flight) heartFlightRef.current = null;
    }
  }, [applyHeartInfo, cancelHeartRefresh]);

  const refreshGameMembership = useCallback(async (background = false) => {
    const userId = userIdRef.current;
    if (!userId || (background && membershipFlightRef.current)) return;

    membershipFlightRef.current?.abort();
    const controller = new AbortController();
    membershipFlightRef.current = controller;
    const request = ++membershipRequestRef.current;
    const sessionRequest = sessionRequestRef.current;
    try {
      const { data } = await axios.get("/api/game/membership", {
        signal: controller.signal,
        timeout: 8000,
      });
      if (request === membershipRequestRef.current &&
          sessionRequest === sessionRequestRef.current && userId === userIdRef.current) {
        setInGameState(data.userId === userId ? data.gameId || null : null);
        if (data.userId === userId && data.perms) {
          // Ranked/competitive seat changes also change posting permissions.
          permissionsAcceptedRef.current = request;
          setPermissions(current => {
            if (sessionRequest !== sessionRequestRef.current || userIdRef.current !== userId) return current;
            const entries = Object.entries(data.perms);
            if (current?.userId === userId &&
                entries.length === Object.keys(current.perms).length &&
                entries.every(([permission, granted]) => current.perms[permission] === granted)) {
              return current;
            }
            return { userId, perms: data.perms };
          });
        }
      }
    } catch (_) {
      // A failed lookup is not evidence that the player left their game.
    } finally {
      if (membershipFlightRef.current === controller) membershipFlightRef.current = null;
    }
  }, []);

  // Re-fetches the session and rebuilds the user. Used after signing in so the
  // document does not have to be reloaded.
  const refreshUser = useCallback(() => {
    const membershipRequest = ++membershipRequestRef.current;
    const heartRequest = ++heartRequestRef.current;
    const sessionRequest = ++sessionRequestRef.current;
    return axios
      .get("/api/user/info")
      .then((res) => {
        if (sessionRequest !== sessionRequestRef.current) return;
        const accountChanged = res.data.id !== userIdRef.current;
        if (res.data.id) {
          setCaptchaVisible(false);

          axios.defaults.headers.common["x-csrf"] = res.data.csrf;
          axios.post("/api/user/online");

          res.data.loggedIn = true;
          res.data.loaded = true;
          res.data.rank = Number(res.data.rank);
          if (accountChanged || permissionsAcceptedRef.current <= membershipRequest) {
            setPermissions({ userId: res.data.id, perms: res.data.perms || {} });
          }
          setUser(current => {
            if (sessionRequest !== sessionRequestRef.current) return current;
            if (current.id !== res.data.id) return res.data;
            const accepted = heartAcceptedRef.current;
            // Preserve newer successful snapshots; their updaters are already queued.
            return {
              ...res.data,
              goldHearts: accepted.userId === res.data.id && accepted.request > heartRequest
                ? current.goldHearts
                : res.data.goldHearts,
            };
          });

          var referrer = window.localStorage.getItem("referrer");

          if (referrer) {
            axios.post("/api/user/referred", { referrer });
            window.localStorage.removeItem("referrer");
          }
        } else {
          clear(res.data.guestSignupsEnabled !== false);
          setCaptchaVisible(true);
          // A site-banned user's session only opens the ban page.
          if (res.data.siteBanned && window.location.pathname !== "/banned") {
            window.location.replace("/banned");
          }
        }

        if (res.data.nameChanged === false) {
          siteInfoRef.current?.showAlert(
            () => (
              <div>
                New account created, you can change your username once in your{" "}
                <MuiLink href={`/user/settings`}>settings</MuiLink>.
              </div>
            ),
            "basic",
            true
          );
        }

        if (res.data.id && (accountChanged || membershipRequest === membershipRequestRef.current)) {
          setInGame(res.data.inGame || null);
        }

        setUserLoading(false);
        return res.data;
      })
      .catch((err) => {
        if (sessionRequest !== sessionRequestRef.current) return;
        console.error("User info bootstrap failed", err);
        clear();
        setCaptchaVisible(true);
        setUserLoading(false);
      });
  }, [clear, setInGame, setUserLoading]);

  const userVal = {
    ...user,
    perms,
    contrastLookup: contrastLookup,
    autoContrastColor: _autoContrastColor,
    state: user,
    set: setUser,
    blockUserToggle,
    updateSetting,
    clear,
    inGame,
    setInGame,
    refreshUser,
    refreshGameMembership,
    refreshHearts,
  };

  useEffect(() => {
    refreshUser();

    const onlineInterval = setInterval(() => {
      axios.post("/api/user/online");
    }, 1000 * 30);

    return () => {
      clearInterval(onlineInterval);
    };
  }, [refreshUser]);

  // Other tabs and devices can change membership without using this game's socket.
  const pollGameMembership = useCallback(() => refreshGameMembership(true), [refreshGameMembership]);
  useVisiblePolling(pollGameMembership, 10000, user.id);

  // Server-side refunds, refills and other tabs can change balances between game events.
  const pollHearts = useCallback(() => refreshHearts(false), [refreshHearts]);
  useVisiblePolling(pollHearts, 60000, user.id);
  useEffect(() => {
    if (!user.id) return;
    return () => {
      membershipFlightRef.current?.abort();
      membershipFlightRef.current = null;
      heartRequestRef.current += 1;
      cancelHeartRefresh();
    };
  }, [user.id, cancelHeartRefresh]);

  const fontSize =
    (user.settings &&
      user.settings.fontSize &&
      user.settings.fontSize !== "system" &&
      Number.parseInt(user.settings.fontSize)) ||
    16;
  useEffect(() => {
    if (user.settings && user.settings.expHighDpiCorrection) {
      // VERY EXPERIMENTAL: counteract non-integer values of DPI scaling because they make role icons look weird
      if (window.devicePixelRatio !== undefined) {
        const dpiScaling = window.devicePixelRatio;
        const dpiDecimal = dpiScaling % 1;
        if (dpiDecimal > 0) {
          console.log(
            "Experimental DPI non-integer scaling correction is enabled"
          );
          const dpiScalingInt = dpiScaling - dpiDecimal;
          setDpiCorrection(`${(fontSize * dpiScalingInt) / dpiScaling}px`);
        }
      }
    }
    if (user.settings && user.settings.iconFilter) {
      setIconFilter(getIconFilter(user.settings.iconFilter));
    }
  }, [user.settings]);

  useEffect(() => {
    // Main already supplies the default theme while the session loads.
    if (!setSiteTheme || !user.loaded) {
      return;
    }
    const custom =
      user.settings?.customPrimaryColor &&
      user.settings.customPrimaryColor !== "none"
        ? user.settings.customPrimaryColor
        : null;
    let palette =
      user.loggedIn && user.settings ? user.settings.siteColorScheme : "dark";
    if (palette === "retro") palette = "dark"; // Backwards compatibility for stored settings.
    const fontFamily =
      user.loggedIn && user.settings?.fontFamily
        ? user.settings.fontFamily
        : "default";
    setSiteTheme(getSiteTheme(custom, palette, fontFamily));
  }, [
    user.loaded,
    user.loggedIn,
    user.settings?.siteColorScheme,
    user.settings?.customPrimaryColor,
    user.settings?.fontFamily,
    setSiteTheme,
  ]);

  const { mode, systemMode, setMode } = useColorScheme();
  useEffect(() => {
    const resolved = mode === "system" ? systemMode : mode;
    document.documentElement.classList.remove(
      "dark-mode",
      "light-mode"
    );
    if (resolved === "light" || resolved === "dark") {
      document.documentElement.classList.add(`${resolved}-mode`);
    }
  }, [mode, systemMode]);

  useEffect(() => {
    if (
      user.loaded &&
      user.loggedIn &&
      user.settings?.siteColorScheme
    ) {
      const normalized =
        user.settings.siteColorScheme === "retro"
          ? "dark"
          : user.settings.siteColorScheme;
      if (["system", "light", "dark"].includes(normalized)) {
        setMode(normalized);
      }
    }
  }, [user.loaded, user.loggedIn, user.settings?.siteColorScheme, setMode]);

  const fonts = resolveFontFamilySetting(
    user.settings?.fontFamily || "default"
  );

  return (
    <>
      <GlobalStyles
        styles={{
          ".role, .modifier, .gamesetting, .game-icon": {
            fontSize: dpiCorrection,
          },
          html: {
            fontSize: fontSize,
            fontFamily: fonts.body,
            "--primaryFont": fonts.primaryFont,
          },
          body: {
            fontFamily: fonts.body,
          },
          ...iconFilter,
        }}
      />
      <UserContext.Provider value={userVal}>{children}</UserContext.Provider>
    </>
  );
}

export function SiteInfoProvider({ children, setSiteInfoLoading }) {
  let cacheVal = localStorage.getItem("cacheVal");
  if (!cacheVal) {
    cacheVal = Date.now();
    localStorage.setItem("cacheVal", cacheVal);
  }

  const [siteInfo, updateSiteInfo] = useReducer(
    (siteInfo, action) => {
      var newSiteInfo;

      switch (action.type) {
        case "setProp":
          if (siteInfo[action.prop] !== action.value) {
            newSiteInfo = update(siteInfo, {
              [action.prop]: {
                $set: action.value,
              },
            });
          }
          break;
        case "showAlert":
          if (typeof action.text == "function")
            action.text = action.text(siteInfo.alerts.length);

          if (siteInfo.alerts.length < 5) {
            newSiteInfo = update(siteInfo, {
              alerts: {
                $push: [
                  {
                    text: action.text,
                    type: action.alertType || "",
                    id: action.id,
                  },
                ],
              },
            });
          }
          break;
        case "hideAlert":
          newSiteInfo = update(siteInfo, {
            alerts: {
              $splice: [[action.index, 1]],
            },
          });
          break;
        case "hideAlertById":
          for (let i = 0; i < siteInfo.alerts.length; i++) {
            if (siteInfo.alerts[i].id === action.id) {
              newSiteInfo = update(siteInfo, {
                alerts: {
                  $splice: [[i, 1]],
                },
              });
              break;
            }
          }
          break;
        case "hideAllAlerts":
          newSiteInfo = update(siteInfo, {
            alerts: {
              $set: [],
            },
          });
          break;
      }

      return newSiteInfo || siteInfo;
    },
    {
      alerts: [],
      cacheVal,
    }
  );

  function showAlert(text, alertType, noFade) {
    var alertId = Math.random();

    updateSiteInfo({
      type: "showAlert",
      text,
      alertType,
      id: alertId,
    });

    if (!noFade) setTimeout(() => fadeAlert(alertId), AlertFadeTimeout);
  }

  function hideAlert(index) {
    updateSiteInfo({
      type: "hideAlert",
      index,
    });
  }

  function hideAllAlerts() {
    updateSiteInfo({
      type: "hideAllAlerts",
    });
  }

  function clearCache() {
    var cacheVal = Date.now();
    updateSiteInfo({ type: "setProp", prop: "cacheVal", value: cacheVal });
    window.localStorage.setItem("cacheVal", cacheVal);
  }

  const [notifsBumpToken, setNotifsBumpToken] = useState(0);
  function refreshNotifs() {
    setNotifsBumpToken((x) => x + 1);
  }

  function fadeAlert(id) {
    var alert = document.getElementById(`alert-id-${id}`);

    if (!alert) return;

    alert.style.opacity = 0;

    setTimeout(() => {
      updateSiteInfo({
        type: "hideAlertById",
        id,
      });
    }, AlertFadeDuration);
  }

  const siteInfoVal = {
    ...siteInfo,
    showAlert,
    hideAlert,
    hideAllAlerts,
    clearCache,
    notifsBumpToken,
    refreshNotifs,
  };

  useEffect(() => {
    Promise.all([
      axios
        .get("/api/roles/all")
        .then((res) =>
          updateSiteInfo({ type: "setProp", prop: "roles", value: res.data })
        ),
      axios
        .get("/api/roles/raw")
        .then((res) =>
          updateSiteInfo({ type: "setProp", prop: "rolesRaw", value: res.data })
        ),
      axios
        .get("/api/achievements")
        .then((res) =>
          updateSiteInfo({ type: "setProp", prop: "achievementsRaw", value: res.data })
        ),
      axios.get("/api/roles/modifiers").then((res) =>
        updateSiteInfo({
          type: "setProp",
          prop: "modifiers",
          value: res.data,
        })
      ),
      axios.get("/api/roles/gamesettings").then((res) =>
        updateSiteInfo({
          type: "setProp",
          prop: "gamesettings",
          value: res.data,
        })
      ),
      axios.get("/api/roles/roletags").then((res) =>
        updateSiteInfo({
          type: "setProp",
          prop: "tags",
          value: res.data,
        })
      ),
      axios.get("/api/roles/descriptions").then((res) =>
        updateSiteInfo({
          type: "setProp",
          prop: "learnGameDescriptionByType",
          value: res.data,
        })
      ),
      axios
        .get("/api/items")
        .then((res) =>
          updateSiteInfo({ type: "setProp", prop: "items", value: res.data })
        ),
      axios
        .get("/api/stocks/config")
        .then((res) =>
          updateSiteInfo({ type: "setProp", prop: "marketConfig", value: res.data })
        ),
    ])
      .then(() => {
        setSiteInfoLoading(false);
      })
      .catch((err) => {
        // Never leave the app on an infinite spinner if a bootstrap API fails
        console.error("Site info bootstrap failed", err);
        setSiteInfoLoading(false);
      });
  }, []);

  const _readyUnused =
    siteInfoVal.roles &&
    siteInfoVal.rolesRaw &&
    siteInfoVal.achievementsRaw &&
    siteInfoVal.modifiers &&
    siteInfoVal.gamesettings &&
    siteInfoVal.items &&
    siteInfoVal.tags &&
    siteInfoVal.learnGameDescriptionByType;

  // Always render children so the loading spinner/user fetch can run.
  // Bootstrap APIs still populate siteInfo; pages tolerate missing data briefly.
  return (
    <SiteInfoContext.Provider value={siteInfoVal}>
      {children}
    </SiteInfoContext.Provider>
  );
}
