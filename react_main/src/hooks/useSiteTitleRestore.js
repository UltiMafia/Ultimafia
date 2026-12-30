import { useEffect, useRef } from "react";

// Site pages set document.title themselves and the retained site route does not
// remount on return. Keep the last site title while a game owns the document
// title, and restore it when the game page becomes inactive.
export function useSiteTitleRestore(inGame, location) {
  const siteTitle = useRef(null);
  const siteLocation = useRef(null);
  const wasInGame = useRef(inGame);
  const siteActive = useRef(!inGame);
  siteActive.current = !inGame;
  const pageKey = location.pathname + location.search;
  const pageKeyRef = useRef(pageKey);
  pageKeyRef.current = pageKey;

  useEffect(() => {
    const title = document.querySelector("title");
    if (!title) return;

    const capture = () => {
      if (!siteActive.current) return;
      siteTitle.current = document.title;
      siteLocation.current = pageKeyRef.current;
    };
    const observer = new MutationObserver(capture);
    observer.observe(title, { childList: true, characterData: true, subtree: true });
    capture();
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!inGame) {
      if (
        wasInGame.current &&
        siteTitle.current !== null &&
        siteLocation.current === pageKey
      ) {
        document.title = siteTitle.current;
      }
      siteTitle.current = document.title;
      siteLocation.current = pageKey;
    }
    wasInGame.current = inGame;
  }, [inGame, pageKey]);
}
