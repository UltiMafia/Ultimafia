export const GameTypes = [
  "Mafia",
  "Resistance",
  "Jotto",
  "Acrotopia",
  "Secret Dictator",
  "Wacky Words",
  "Draw It",
  "Liars Dice",
  "Texas Hold Em",
  "Cheat",
  "Ratscrew",
  "Battlesnakes",
  "Connect Four",
  "Dice Wars",
  "Spot It",
  "Battleship",
  "Chess",
  "Bounce",
];

// Game types retained for existing setups/stats but no longer creatable or hostable.
export const DisabledGameTypes = ["Acrotopia", "Resistance"];
export const ActiveGameTypes = GameTypes.filter(
  (g) => !DisabledGameTypes.includes(g)
);
export const Lobbies = [
  "Main",
  "Sandbox",
  "Competitive",
  "Games",
  "Survivor",
  "Roleplay",
];

export const Alignments = {
  Mafia: ["Village", "Mafia", "Cult", "Independent", "Event"],
  Resistance: ["Resistance", "Spies"],
  Jotto: ["Town"],
  Acrotopia: ["Town"],
  "Secret Dictator": ["Liberals", "Fascists"],
  "Wacky Words": ["Town", "Host"],
  "Draw It": ["Town"],
  "Liars Dice": ["Liars", "Host"],
  "Texas Hold Em": ["Town", "Host"],
  Cheat: ["Town", "Host"],
  Ratscrew: ["Town", "Host"],
  Battlesnakes: ["Town", "Host"],
  "Connect Four": ["Town"],
  "Dice Wars": ["Army", "Host"],
  "Spot It": ["Town"],
  Battleship: ["Town"],
  "Chess": ["Town"],
  Bounce: ["Town"],
};

export const GameStates = {
  Mafia: ["Day", "Night"],
  Jotto: ["Select Word", "Guess Word"],
  Acrotopia: ["Day", "Night"],
  "Secret Dictator": [
    "Nomination",
    "Election",
    "Legislative Session",
    "Executive Action",
    "Special Nomination",
  ],
  "Wacky Words": ["Day", "Night"],
  "Draw It": ["Pick", "Draw", "Reveal"],
  "Liars Dice": ["Guess Dice"],
  "Texas Hold Em": ["Place Bets", "Showdown"],
  Cheat: ["Play Cards", "Call Lie"],
  Ratscrew: ["Play Cards"],
  Battlesnakes: ["Day"],
  "Connect Four": ["Turn"],
  "Dice Wars": ["Play"],
  "Spot It": ["Round"],
  "Chess": ["Turn"],
  Bounce: ["Match"],
};

export const RatingThresholds = {
  wins: {},
  losses: {},
  abandons: {},
};

export const MaxModifiersPerRole = 6;

/** CSS class on role icons when a role has multiple modifiers (2–6). */
export const ModifiedRoleBadgeClasses = {
  2: "modifier-modified-twice",
  3: "modifier-modified-thrice",
  4: "modifier-modified-fourfold",
  5: "modifier-modified-quintuple",
  6: "modifier-modified-sextuple",
};

export function getModifiedRoleBadgeClass(modifierCount) {
  if (modifierCount <= 1) return null;
  return (
    ModifiedRoleBadgeClasses[
      Math.min(modifierCount, MaxModifiersPerRole)
    ] ?? ModifiedRoleBadgeClasses[MaxModifiersPerRole]
  );
}

export const RequiredTotalForStats = 1;

// Mirrors constants.fixedPlayerTotals on the server: these game types only
// accept setups with this exact player count.
export const FixedPlayerTotals = {
  Battleship: 2,
  Chess: 2,
};

// Fallback for the rated-games threshold for the leaderboard/tier (below this,
// profiles and player cards show a provisional rating). The server is
// authoritative and sends it as `skillRating.required` on the profile and
// `filters.minRatedGames` on the Hall of Fame; keep this in sync with
// MIN_RATED_GAMES in modules/skillRating.js.
export const MIN_RATED_GAMES = 100;

export const COMPETITIVE_FORTUNE_REQUIREMENT_URL =
  "/api/competitive/fortuneRequirement";
// Used only if the live read fails; mirrors the server's unconfigured default.
export const DEFAULT_COMPETITIVE_FORTUNE_REQUIREMENT = 500;

export const MaxGameMessageLength = 240;
export const MaxTextInputLength = 100;
export const MaxWillLength = 100;

export const MaxGroupNameLength = 20;
export const MaxCategoryNameLength = 20;
export const MaxBoardNameLength = 20;
export const MaxBoardDescLength = 60;
export const MaxThreadTitleLength = 50;
export const MaxThreadContentLength = 5000;
export const MaxReplyLength = 1000;

export const MaxChatMessageLength = 240;

export const AlertFadeTimeout = 3000;
export const AlertFadeDuration = 500;

// animal deck by ultimafia-bot ultimafia.com/deck/jWqL8KjS_
export const PreferredDeckId = "jWqL8KjS_";

export const minimumLoadingTime = 200;