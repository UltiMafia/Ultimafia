import { useLayoutEffect } from "react";

// Titles currently rendered by the active game view. ChangeHead and review
// games register theirs so the site title restore hook can tell game title
// writes from retained site page writes while the game is hidden.
const activeGameTitles = new Map();

export function isActiveGameTitle(title) {
  return activeGameTitles.has(title);
}

// Chat appends its unread marker to the current title, so a notification
// received while the tab is hidden changes a game title into a variant.
export function isGameTitleNotification(title) {
  for (const gameTitle of activeGameTitles.keys()) {
    if (gameTitle && title.startsWith(gameTitle) && title !== gameTitle) return true;
  }
  return false;
}

export function useRegisterGameTitle(title, enabled = true) {
  useLayoutEffect(() => {
    if (!enabled || typeof title !== "string") return;
    activeGameTitles.set(title, (activeGameTitles.get(title) || 0) + 1);
    return () => {
      const count = activeGameTitles.get(title) || 0;
      if (count <= 1) activeGameTitles.delete(title);
      else activeGameTitles.set(title, count - 1);
    };
  }, [title, enabled]);
}
