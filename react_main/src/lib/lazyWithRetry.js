import { lazy } from "react";

const RELOAD_KEY = "ultimafia:chunk-reload:assets";
const MAX_RELOAD_ATTEMPTS = 32;

function isChunkLoadError(err) {
  if (!err) return false;
  const name = err.name || "";
  const message = err.message || "";
  return (
    name === "ChunkLoadError" ||
    /Loading chunk [\d\w]+ failed/i.test(message) ||
    /Loading CSS chunk [\d\w]+ failed/i.test(message) ||
    /Failed to fetch dynamically imported module/i.test(message) ||
    /Importing a module script failed/i.test(message)
  );
}

export function lazyWithRetry(factory) {
  return lazy(() =>
    factory().catch((err) => {
      if (!isChunkLoadError(err) || typeof window === "undefined") throw err;

      const asset = String(err.request || err.message || window.location.pathname);
      try {
        const attempted = JSON.parse(
          window.sessionStorage.getItem(RELOAD_KEY) || "[]"
        );
        if (
          Array.isArray(attempted) &&
          attempted.length < MAX_RELOAD_ATTEMPTS &&
          !attempted.includes(asset)
        ) {
          window.sessionStorage.setItem(
            RELOAD_KEY,
            JSON.stringify([...attempted, asset])
          );
          window.location.reload();
          return new Promise(() => {});
        }
      } catch (_) {
        throw err;
      }
      throw err;
    })
  );
}
