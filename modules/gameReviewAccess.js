// Finished game rows mark themselves reviewable for participants in private
// games. The review endpoint checks the same seat membership before sending
// transcript data.
function playerIsInGame(game, userId) {
  if (!game || !userId) return false;
  let playerIdMap = game.playerIdMap;
  try {
    if (typeof playerIdMap === "string") {
      playerIdMap = JSON.parse(playerIdMap || "{}");
    }
  } catch (e) {
    return false;
  }
  return Boolean(
    playerIdMap &&
      typeof playerIdMap === "object" &&
      Object.prototype.hasOwnProperty.call(playerIdMap, String(userId))
  );
}

function canReviewGame(game, userId) {
  if (!game) return false;
  return !game.private || playerIsInGame(game, userId);
}

module.exports = { playerIsInGame, canReviewGame };
