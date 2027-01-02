import { useEffect, useState } from "react";
import axios from "axios";

// Every <Avatar> gets its profile shape from here instead of requiring each
// caller to pass it. Known guids are memoized for the page lifetime; unknown
// ids are coalesced into one lookup per tick.
const avatarShapes = new Map();
const watchers = new Map();
let pending = new Set();
let flushTimer = null;

function notify(id) {
  const listeners = watchers.get(id);
  if (!listeners) return;
  const value = avatarShapes.get(id) === "square";
  listeners.forEach((listener) => listener(value));
}

function enqueue(id) {
  if (!id || avatarShapes.has(id) || pending.has(id)) return;
  pending.add(id);
  if (flushTimer !== null) return;
  flushTimer = setTimeout(flush, 0);
}

async function flush() {
  flushTimer = null;
  const ids = Array.from(pending);
  pending.clear();

  for (let start = 0; start < ids.length; start += 200) {
    const chunk = ids.slice(start, start + 200);
    try {
      const res = await axios.get("/api/user/avatar-shapes", {
        params: { ids: chunk.join(",") },
      });
      const squares = new Set(res.data?.squares || []);
      chunk.forEach((id) => {
        avatarShapes.set(id, squares.has(id) ? "square" : "circle");
        notify(id);
      });
    } catch (error) {
      // Leave the ids unknown so a later mount can retry.
    }
  }
}

// knownSquare is set when the caller already has the shape (in-game shape,
// profile settings, fixed design). Unknown ids are looked up from the server.
export function useAvatarShape(id, knownSquare) {
  const known =
    typeof knownSquare === "boolean"
      ? knownSquare
        ? "square"
        : "circle"
      : null;
  const [shape, setShape] = useState(
    () => known || avatarShapes.get(id) || "circle"
  );

  useEffect(() => {
    if (known) {
      setShape(known);
      return undefined;
    }
    if (!id) {
      setShape("circle");
      return undefined;
    }

    let active = true;
    const listener = (isSquare) => {
      if (active) setShape(isSquare ? "square" : "circle");
    };

    setShape(avatarShapes.get(id) || "circle");

    let listeners = watchers.get(id);
    if (!listeners) {
      listeners = new Set();
      watchers.set(id, listeners);
    }
    listeners.add(listener);
    enqueue(id);

    return () => {
      active = false;
      listeners.delete(listener);
      if (listeners.size === 0) watchers.delete(id);
    };
  }, [id, known]);

  return known || shape;
}
