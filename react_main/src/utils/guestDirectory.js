import { useEffect, useState } from "react";
import axios from "axios";

// Every <NameWithAvatar> gets its leaf from here instead of requiring each
// caller to remember a guest prop. Known guids are memoized for the page
// lifetime; unknown ids are coalesced into one lookup per tick.
const guestStatus = new Map();
const watchers = new Map();
let pending = new Set();
let flushTimer = null;

function notify(id) {
  const listeners = watchers.get(id);
  if (!listeners) return;
  const value = guestStatus.get(id) === true;
  listeners.forEach((listener) => listener(value));
}

export function rememberGuestStatus(id, isGuest) {
  if (!id) return;
  const value = isGuest === true;
  if (guestStatus.get(id) === value) return;
  guestStatus.set(id, value);
  pending.delete(id);
  notify(id);
}

function enqueue(id) {
  if (!id || guestStatus.has(id) || pending.has(id)) return;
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
      const res = await axios.get("/api/user/guest-flags", {
        params: { ids: chunk.join(",") },
      });
      const guests = new Set(res.data?.guests || []);
      chunk.forEach((id) => {
        guestStatus.set(id, guests.has(id));
        notify(id);
      });
    } catch (error) {
      // Leave the ids unknown so a later mount can retry.
    }
  }
}

export function useGuestStatus(id, knownGuest = false) {
  const [guest, setGuest] = useState(
    () => knownGuest || guestStatus.get(id) === true
  );

  useEffect(() => {
    if (!id || knownGuest) {
      setGuest(knownGuest);
      return undefined;
    }

    let active = true;
    const listener = (value) => {
      if (active) setGuest(value === true);
    };

    setGuest(guestStatus.get(id) === true);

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
  }, [id, knownGuest]);

  return knownGuest || guest;
}
