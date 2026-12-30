import { useEffect, useRef } from "react";
import { isActiveGameTitle, isGameTitleNotification } from "./useGameTitle";

// Site pages set document.title themselves and the retained site route does not
// remount on return. Remember a site title when the site page writes it, even
// while a game covers it, and restore it when the game page becomes inactive.
// A page still loading its title keeps the title it showed instead of saving
// the game title as the page's own.
export function useSiteTitleRestore(inGame, location) {
  const pageKey = location.pathname + location.search;
  const pageKeyRef = useRef(pageKey);
  pageKeyRef.current = pageKey;
  const inGameRef = useRef(inGame);
  inGameRef.current = inGame;
  // The active site route, or the retained site route while a game is shown.
  const siteKey = useRef(inGame ? null : pageKey);
  if (!inGame) siteKey.current = pageKey;
  const remembered = useRef(null);
  const lastGameTitle = useRef(null);
  const wasInGame = useRef(inGame);

  useEffect(() => {
    const titleElement = document.querySelector("title");
    if (!titleElement) return;
    if (!inGameRef.current) {
      remembered.current = { key: pageKeyRef.current, title: document.title };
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
        if (siteKey.current !== null) {
          remembered.current = { key: siteKey.current, title };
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
      remembered.current = { key: pageKeyRef.current, title };
    });
    observer.observe(titleElement, { childList: true, characterData: true, subtree: true });
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!inGame) {
      if (wasInGame.current) {
        const rememberedTitle = remembered.current;
        if (
          rememberedTitle !== null &&
          rememberedTitle.key === pageKey &&
          document.title !== rememberedTitle.title
        ) {
          document.title = rememberedTitle.title;
        }
      } else if (document.title !== lastGameTitle.current) {
        remembered.current = { key: pageKey, title: document.title };
      }
    }
    wasInGame.current = inGame;
  }, [inGame, pageKey]);
}
