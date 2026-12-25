import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import axios from "axios";
import { useLocation } from "react-router-dom";

import { UserContext } from "../../Contexts";
import { LatestRequest } from "../../lib/latestRequest";
import { useVisiblePolling } from "../../hooks/useVisiblePolling";
import {
  isGamePath,
  loadDmWindowState,
  saveDmWindowState,
} from "../../utils/dmWindow";

const POLL_MS = 15 * 1000;
const UNLOCKED = { locked: false };

const noop = () => {};
export const DmWindowContext = createContext({
  open: false,
  collapsed: false,
  pos: null,
  channelId: null,
  access: { locked: false },
  unread: 0,
  toggle: noop,
  close: noop,
  setCollapsed: noop,
  setPos: noop,
  setChannelId: noop,
  setLiveUnread: noop,
  refreshAccess: noop,
});

export function useDmWindow() {
  return useContext(DmWindowContext);
}

function sessionStore() {
  try {
    return window.sessionStorage;
  } catch (e) {
    return null;
  }
}

// Open/collapsed/position of the floating DM window, kept for the browser
// tab (sessionStorage) so it survives page changes and reloads. Also polls
// GET /api/chat/dmAccess for the lock state and the unread count shown on the
// header button while the window is closed.
export function DmWindowProvider({ children }) {
  const user = useContext(UserContext);
  const location = useLocation();
  const [state, setState] = useState(() => loadDmWindowState(sessionStore()));
  const userId = user.loggedIn ? user.id : null;
  const [snapshot, setSnapshot] = useState(null);
  const requests = useRef(new LatestRequest());
  const currentSnapshot = userId && snapshot?.userId === userId ? snapshot : null;
  const access = currentSnapshot?.access || UNLOCKED;
  const polledUnread = currentSnapshot?.unread || 0;
  // While the window is mounted its socket gives the live count.
  const [liveUnread, setLiveUnread] = useState(null);

  useEffect(() => {
    saveDmWindowState(sessionStore(), state);
  }, [state]);

  const refreshAccess = useCallback(() => {
    if (!userId) return;
    const request = requests.current.begin();
    axios
      .get("/api/chat/dmAccess", { signal: request.signal, timeout: 10000 })
      .then((res) => {
        if (!request.isCurrent()) return;
        const data = res.data || {};
        setSnapshot({
          userId,
          access: { locked: !!data.locked, message: data.message, gameId: data.gameId },
          unread: Number(data.unreadChannels) || 0,
        });
      })
      .catch(() => {});
  }, [userId]);

  const onGamePage = isGamePath(location.pathname);
  // Starting a game, dying or reviving can change access without a seat change.
  useVisiblePolling(refreshAccess, POLL_MS, userId);
  useEffect(() => {
    if (!userId) return;
    const accessRequests = requests.current;
    if (document.visibilityState === "visible") refreshAccess();
    return () => accessRequests.invalidate();
  }, [userId, user.inGame, onGamePage, refreshAccess]);

  const toggle = useCallback(() => {
    setState((s) =>
      s.open && !s.collapsed ? { ...s, open: false } : { ...s, open: true, collapsed: false }
    );
  }, []);
  const close = useCallback(() => {
    setState((s) => ({ ...s, open: false, collapsed: false, channelId: null }));
    setLiveUnread(null);
  }, []);
  const setCollapsed = useCallback(
    (collapsed) => setState((s) => ({ ...s, collapsed: !!collapsed })),
    []
  );
  const setPos = useCallback((pos) => setState((s) => ({ ...s, pos })), []);
  // The conversation open in the window (null = the list), so it comes back
  // after a page change or reload.
  const setChannelId = useCallback(
    (channelId) =>
      setState((s) => (s.channelId === channelId ? s : { ...s, channelId: channelId || null })),
    []
  );

  const value = useMemo(
    () => ({
      ...state,
      access,
      unread: state.open && liveUnread != null ? liveUnread : polledUnread,
      toggle,
      close,
      setCollapsed,
      setPos,
      setChannelId,
      setLiveUnread,
      refreshAccess,
    }),
    [state, access, liveUnread, polledUnread, toggle, close, setCollapsed, setPos, setChannelId, refreshAccess]
  );

  return (
    <DmWindowContext.Provider value={value}>{children}</DmWindowContext.Provider>
  );
}
