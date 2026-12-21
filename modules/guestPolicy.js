const constants = require("../data/constants");
const { guestSignupsEnabled } = require("./siteSettings");

// Guests are a mandatory part of every ranked and unranked game, except
// competitive (account-only) and the private tutorial. The Testing lobby is
// staff-only and never guest-joinable.
function guestsAllowedInGame(game) {
  if (!game) return false;
  const settings = game.settings || game;
  if (settings.competitive) return false;
  if (settings.tutorial) return false;
  const lobby = game.lobby || settings.lobby;
  if (lobby && lobby === constants.testingLobby) return false;
  return true;
}

function isGuestUser(user) {
  return !!(user && user.guest);
}

function isGuestLimitReached(userDoc) {
  return !!(
    userDoc &&
    userDoc.guest &&
    Number(userDoc.guestGamesPlayed || 0) >= constants.guestGameLimit
  );
}

function guestLimitMessage() {
  return "You have played " + constants.guestGameLimit + " games as a guest. Create an account to keep playing.";
}

// Guest network gate: guests are not allowed on VPNs, proxies or hosting
// networks. Uses the offline reputation data so high-volume guest joins do not
// hit the IPQS API. Fails closed: if the data is missing or the IP cannot be
// classified, guests are refused rather than allowed through unchecked.
async function checkGuestNetwork(ip) {
  let result = null;
  try {
    const reputation = require("./ipReputation");
    result = await reputation.classify(ip);
  } catch (e) {
    result = null;
  }
  if (!result || result.source !== "local") {
    return { blocked: true, unavailable: true };
  }
  if (result.isVpnOrHosting) {
    return { blocked: true, unavailable: false };
  }
  return { blocked: false, unavailable: false };
}

function guestNetworkBlockMessage(network) {
  if (network && network.unavailable) {
    return "Guest play is temporarily unavailable. Please sign in to play.";
  }
  return "Guest play isn't available over a VPN or proxy. Turn it off, or sign in to play.";
}

module.exports = {
  guestsAllowedInGame,
  isGuestUser,
  isGuestLimitReached,
  guestLimitMessage,
  guestSignupsEnabled,
  checkGuestNetwork,
  guestNetworkBlockMessage,
  GUEST_GAME_LIMIT: constants.guestGameLimit,
};
