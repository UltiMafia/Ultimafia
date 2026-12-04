import { lazy } from "react";

const RELOAD_KEY = "ultimafia:chunk-reload";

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

      // The shell mounts before the route chunk loads. Keep the failed
      // asset across reloads so a missing game bundle gets only one retry.
      const asset = err.request || err.message || window.location.pathname;
      try {
        if (window.sessionStorage.getItem(RELOAD_KEY) !== asset) {
          window.sessionStorage.setItem(RELOAD_KEY, asset);
          window.location.reload();
          return new Promise(() => {});
        }
      } catch (_) {
        // Without storage a reload can't be bounded. Surface the load error.
      }
      throw err;
    })
  );
}
