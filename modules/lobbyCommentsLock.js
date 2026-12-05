// Play-page comments use location "lobby" (Main) or "lobby-<name>".
function isLobbyCommentLocation(location) {
  return (
    location === "lobby" ||
    (typeof location === "string" && location.startsWith("lobby-"))
  );
}

// A comments query is locked only when the site flag is on and every
// requested location is a Play-page lobby wall. Profile, setup, and
// family walls stay open.
function queryLocksLobbyComments(locations, siteLocked) {
  if (!siteLocked || !Array.isArray(locations) || locations.length === 0) {
    return false;
  }
  return locations.every(isLobbyCommentLocation);
}

module.exports = {
  isLobbyCommentLocation,
  queryLocksLobbyComments,
};
