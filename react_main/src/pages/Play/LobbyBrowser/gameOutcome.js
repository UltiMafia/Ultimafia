// What a lobby row says in words: the game mode over the lobby name, and who
// won a finished game where the state icon (a coloured flag) used to sit.
// Ranked/competitive hearts and the postgame flag only mean something to
// players who already know the site; the labels read on their own.

export const GAME_MODE_LABELS = {
  ranked: "Ranked",
  competitive: "Competitive",
  unranked: "Unranked",
};

export function getGameMode(game) {
  if (game?.competitive) return "competitive";
  if (game?.ranked) return "ranked";
  return "unranked";
}

// Winner groups are alignment names for Mafia (Village, Mafia, Red Mafia,
// Cult, Independent); for the other game types they are usually the name of
// the winning player (or "No one").
const GROUP_NAMES = {
  village: "Town",
  mafia: "Mafia",
  "red mafia": "Mafia",
  cult: "Cult",
  independent: "Independent",
};

const GROUP_TONES = {
  village: "town",
  mafia: "mafia",
  "red mafia": "mafia",
  cult: "cult",
  independent: "independent",
};

export function getGameOutcome(game) {
  const groups = (Array.isArray(game?.winnersInfo?.groups)
    ? game.winnersInfo.groups
    : []
  )
    .map((group) => String(group).trim())
    .filter(Boolean);
  if (groups.length === 0) return null;

  const keys = groups.map((group) => group.toLowerCase());
  if (keys.includes("no one")) return { label: "No One Wins", tone: "none" };

  const isMafia = game?.type === "Mafia" || keys.some((key) => key in GROUP_TONES);
  if (!isMafia) return { label: `${groups[0]} Wins`, tone: "other" };

  const names = [];
  for (let i = 0; i < groups.length; i++) {
    const name = GROUP_NAMES[keys[i]] || groups[i];
    if (!names.includes(name)) names.push(name);
  }
  const tones = [...new Set(keys.map((key) => GROUP_TONES[key]).filter(Boolean))];
  return {
    label: `${names.join(" + ")} Victory`,
    tone: names.length === 1 && tones.length === 1 ? tones[0] : "other",
  };
}
