// A path-routed socket shares the page's host and scheme. An HTTPS page (for
// example a tailnet proxy to the local dev server) must use wss or the browser
// blocks the connection as mixed content. A configured socket host keeps its
// own protocol because the connection does not go through the page's origin.
export function pathSocketProtocol({
  locationProtocol,
  usePageHost,
  configuredProtocol,
}) {
  if (!usePageHost) return configuredProtocol;
  return locationProtocol === "https:" ? "wss" : "ws";
}
