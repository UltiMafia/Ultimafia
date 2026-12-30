import { useEffect, useRef } from "react";
import { isActiveGameTitle, isGameTitleNotification } from "./useGameTitle";

const PLACEHOLDER_TITLE = "__SEO_TITLE__";

function matchesGameTitle(title, lastGameTitle) {
  if (isActiveGameTitle(title) || isGameTitleNotification(title)) return true;
  if (!lastGameTitle) return false;
  return title === lastGameTitle || title.startsWith(lastGameTitle);
}

// Site pages set document.title themselves and the retained site route does not
// remount on return. Remember site titles by exact URL and pathname whenever a
// site page writes one (even while a game covers it), never record a game
// title as a site title, and restore when the game view becomes inactive.
export function useSiteTitleRestore(inGame, location) {
  const pathname = location.pathname;
  const pageKey = pathname + location.search;
  const pathnameRef = useRef(pathname);
  pathnameRef.current = pathname;
  const pageKeyRef = useRef(pageKey);
  pageKeyRef.current = pageKey;
  const inGameRef = useRef(inGame);
  inGameRef.current = inGame;
  // The active site route, or the retained site route while a game is shown.
  const siteRouteRef = useRef(inGame ? null : { key: pageKey, path: pathname });
  if (!inGame) siteRouteRef.current = { key: pageKey, path: pathname };
  const rememberedByKey = useRef(new Map());
  const rememberedByPath = useRef(new Map());
  const lastGameTitle = useRef(null);
  const wasInGame = useRef(inGame);

  const remember = (key, path, title) => {
    if (!key || !title || title === PLACEHOLDER_TITLE || matchesGameTitle(title, lastGameTitle.current)) return;
    rememberedByKey.current.set(key, title);
    rememberedByPath.current.set(path, title);
  };

  useEffect(() => {
    const titleElement = document.querySelector("title");
    if (!titleElement) return;
    if (!inGameRef.current) {
      remember(pageKeyRef.current, pathnameRef.current, document.title);
    }
    const observer = new MutationObserver(() => {
      const title = document.title;
      if (isActiveGameTitle(title)) {
        if (inGameRef.current) lastGameTitle.current = title;
        return;
      }
      if (inGameRef.current && isGameTitleNotification(title)) {
        lastGameTitle.current = title;
        return;
      }
      if (inGameRef.current) {
        // A retained site page finished setting its title while the game
        // covered it. Keep that title for the return and leave the game title
        // on screen.
        const siteRoute = siteRouteRef.current;
        if (siteRoute !== null) {
          remember(siteRoute.key, siteRoute.path, title);
        }
        const gameTitle = lastGameTitle.current;
        if (
          gameTitle !== null &&
          (isActiveGameTitle(gameTitle) || isGameTitleNotification(gameTitle))
        ) {
          document.title = gameTitle;
        }
        return;
      }
      remember(pageKeyRef.current, pathnameRef.current, title);
    });
    observer.observe(titleElement, { childList: true, characterData: true, subtree: true });
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!inGame) {
      if (wasInGame.current) {
        const restored =
          rememberedByKey.current.get(pageKey) ??
          rememberedByPath.current.get(pathname);
        if (restored !== undefined && document.title !== restored) {
          document.title = restored;
        }
      } else {
        remember(pageKey, pathname, document.title);
      }
    }
    wasInGame.current = inGame;
  }, [inGame, pageKey, pathname]);
}
