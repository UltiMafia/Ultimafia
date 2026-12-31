var mongoose = require("mongoose");
var stats = require("./stats");
var trophyData = require("../data/trophies");

const accessibilityThemeValues = ["", "Higher Contrast"];

const anonymousDeck = new mongoose.Schema({
  id: { type: String, index: true },
  name: { type: String, index: true },
  creator: { type: mongoose.Schema.Types.ObjectId, ref: "User", index: true },
  profiles: [{ type: mongoose.Schema.Types.ObjectId, ref: "DeckProfile" }],
  coverPhoto: { type: String, default: "" },
  voteCount: { type: Number, default: 0, index: true },
  disabled: { type: Boolean, default: 0 },
  featured: { type: Boolean, index: true },
});

const wordDeck = new mongoose.Schema({
  id: { type: String, index: true },
  name: String,
  description: { type: String, default: "" },
  creator: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
  words: [{ type: String }],
  voteCount: { type: Number, default: 0 },
  featured: { type: Boolean, default: false },
  disabled: { type: Boolean, default: false },
  coverPhoto: { type: String, default: "" },
  isDefault: { type: Boolean, default: false },
});

const skillRating = new mongoose.Schema({
  mu: { type: Number }, // mean
  sigma: { type: Number }, // deviation
});

const factionRatings = [
  {
    factionName: { type: String },
    skillRating: skillRating,
    elo: { type: Number },
  },
];

var schemas = {
  // The sorted pair is the primary key, regardless of the order staff enter it.
  ManualAccountLink: new mongoose.Schema({
    _id: { type: String },
    members: { type: [String], index: true, required: true },
  }),
  // A permanent mod-issued separation between two accounts. Evidence shared by
  // the pair (an IP or device) must never link them again; Link Accounts clears it.
  AccountUnlink: new mongoose.Schema({
    _id: { type: String },
    members: { type: [String], index: true, required: true },
    modId: String,
    at: Number,
  }),
  // Small key/value store for admin-controlled switches (guest sign-ups).
  SiteSetting: new mongoose.Schema({
    key: { type: String, index: true, unique: true },
    value: mongoose.Schema.Types.Mixed,
    updatedAt: Number,
    updatedBy: String,
  }),
  User: new mongoose.Schema({
    id: { type: String, index: true },
    name: { type: String, index: true },
    nameLocked: { type: Boolean, default: false },
    accountClaims: { type: [String], default: undefined, select: false },
    primaryEmailClaim: { type: String, select: false },
    previousNames: [
      {
        name: { type: String },
        changedAt: { type: Number },
      },
    ],
    ip: [{ type: String, index: true }],
    email: [{ type: String, index: true }],
    // One per (platform, stable, unstable); platform allows future clients their own print format. _id:false lets $addToSet de-duplicate by triple.
    fingerprints: [
      { _id: false, platform: { type: String, index: true }, stable: { type: String, index: true }, unstable: { type: String, index: true }, restrictDigest: { type: String, index: true } },
    ],
    birthday: String,
    pronouns: {
      type: String,
      default: "",
    },
    fbUid: String,
    // Sign in with Apple server notifications (routes/appleNotifications.js)
    appleEmailForwarding: Boolean,
    appleEmailForwardingUpdated: Date,
    appleConsentRevoked: Date,
    appleAccountDeleted: Date,
    discordId: String,
    discordName: String,
    discordUsername: String,
    avatar: Boolean,
    avatarLocked: { type: Boolean, default: false },
    deathSound: Boolean,
    // File extension for custom death sound (mp3, ogg, wav, webm)
    deathSoundExt: { type: String, default: "ogg" },
    banner: Boolean,
    bannerLocked: { type: Boolean, default: false },
    // File extension for profile banner (webp static, or gif/webp animated)
    bannerExt: { type: String, default: "webp" },
    forumBanner: Boolean,
    profileBackground: Boolean,
    bio: {
      type: String,
      default:
        "Click to edit your bio (ex. age, gender, location, interests, experience playing mafia)",
    },
    settings: {
      accessibilityTheme: {
        type: String,
        default: "",
        validate: {
          validator: (value) => accessibilityThemeValues.includes(value),
          message: ({ value }) =>
            `Invalid accessibilityTheme value "${value}. You must use one of: ${accessibilityThemeValues.join(
              ", "
            )}"`,
        },
      },
      backgroundColor: String,
      profilePanelOpacity: { type: String, default: "100" },
      bannerFormat: String,
      avatarShape: { type: String, default: "circle" },
      // In-game avatar shape, independent of the profile avatarShape.
      gameAvatarShape: { type: String, default: "circle" },
      iconFilter: { type: String, default: "none" },
      customPrimaryColor: { type: String, default: "none" },
      textColor: String,
      warnTextColor: String,
      ignoreTextColor: { type: Boolean, default: false },
      accessibleNameColors: { type: Boolean, default: false },
      // Viewer preference: render every username in the default font.
      ignoreNameFonts: { type: Boolean, default: false },
      nameColor: String,
      warnNameColor: String,
      // Cosmetic name font for in-game player list (not site-wide, not chat body)
      nameFont: { type: String, default: "default" },
      // Liar's Dice face color (#rrggbb); needs itemsOwned.diceColor unless white.
      diceColor: String,
      // Animated name color style: none | pulse | glow | rainbow | gradient
      animatedNameColor: { type: String, default: "none" },
      // Two colors used when animatedNameColor === "gradient"
      nameGradientColorA: { type: String, default: "#ff0040" },
      nameGradientColorB: { type: String, default: "#00c2ff" },
      nameGradientColorC: { type: String, default: "#3dff6a" },
      onlyFriendDMs: { type: Boolean, default: false },
      disablePg13Censor: { type: Boolean, default: false },
      disableAllCensors: { type: Boolean, default: false },
      hideDeleted: Boolean,
      fontSize: { type: String, default: "system" },
      fontFamily: { type: String, default: "default" },
      minimumContrast: { type: String, default: "3.5" },
      siteColorScheme: { type: String, default: "dark" },
      disableProTips: { type: Boolean, default: false },
      disableSnowstorm: { type: Boolean, default: false },
      expHighDpiCorrection: { type: Boolean, default: false },
      roleSkins: String,
      autoplay: { type: Boolean, default: false },
      // Viewer preference: never autoplay profile/family (or other) media embeds
      disableMediaAutoplay: { type: Boolean, default: false },
      // Viewer preference: show other users' GIF/WebP avatars as a still first frame
      disableAnimatedAvatars: { type: Boolean, default: false },
      youtube: String,
      // Collapse profile media player to a compact bar while still playing
      collapseMedia: { type: Boolean, default: false },
      hideStatistics: { type: Boolean, default: false },
      // Skip the confirmation before opening a posted external link
      hideExternalLinkWarning: { type: Boolean, default: false },
      hideKarma: { type: Boolean, default: false },
      hidePointsNegative: { type: Boolean, default: true },
      hideJoinDate: { type: Boolean, default: false },
      hideDonorBadge: { type: Boolean, default: false },
      disablePokes: { type: Boolean, default: false },
      hideRankedModal: { type: Boolean, default: false },
      // Hides only the lobby page's Tutorial button (not prompts or the Play menu link).
      hideTutorialButton: { type: Boolean, default: false },
      hideCompetitiveModal: { type: Boolean, default: false },
      deathMessage: String,
      // Viewer preference: do not play other players' custom death sounds
      ignoreDeathSounds: { type: Boolean, default: false },
      vanityUrl: { type: String, default: "" },
      backgroundRepeatMode: { type: String, default: "repeat" },
    },
    accounts: {
      discord: String,
      twitch: String,
      steam: String,
    },
    joined: { type: Number, index: true },
    lastActive: Number,
    numFriends: { type: Number, default: 0 },
    dev: Boolean,
    contributorTypes: {
      type: [String],
      enum: ["code", "art", "music", "design"],
      default: [],
    },
    contributorBio: {
      type: String,
      maxlength: 240,
      default: "",
    },
    github: {
      username: String,
      status: { type: String, enum: ["pending", "approved", "rejected"], index: true },
      requestedAt: Number,
      reviewedBy: String,
      reviewedAt: Number,
      additions: Number,
      deletions: Number,
      commits: Number,
      lastSynced: Number,
    },
    donorBio: {
      type: String,
      maxlength: 240,
      default: "",
    },
    rank: Number,
    permissions: [String],
    setups: [{ type: mongoose.Schema.Types.ObjectId, ref: "Setup" }],
    favSetups: [{ type: mongoose.Schema.Types.ObjectId, ref: "Setup" }],
    anonymousDecks: [
      { type: mongoose.Schema.Types.ObjectId, ref: "AnonymousDeck" },
    ],
    wordDecks: [
      { type: mongoose.Schema.Types.ObjectId, ref: "WordDeck" },
    ],
    customEmotes: [
      { type: mongoose.Schema.Types.ObjectId, ref: "CustomEmote" },
    ],
    customStickers: [
      { type: mongoose.Schema.Types.ObjectId, ref: "CustomSticker" },
    ],
    games: [{ type: mongoose.Schema.Types.ObjectId, ref: "Game" }],
    globalNotifs: [
      { type: mongoose.Schema.Types.ObjectId, ref: "Notification" },
    ],
    blockedUsers: [String],
    coins: { type: Number, default: 0 },
    itemsOwned: {
      customProfile: { type: Number, default: 0 },
      avatarShape: { type: Number, default: 0 },
      iconFilter: { type: Number, default: 0 },
      customPrimaryColor: { type: Number, default: 0 },
      nameChange: { type: Number, default: 1 },
      emotes: { type: Number, default: 0 },
      threeCharName: { type: Number, default: 0 },
      twoCharName: { type: Number, default: 0 },
      oneCharName: { type: Number, default: 0 },
      textColors: { type: Number, default: 0 },
      nameFont: { type: Number, default: 0 },
      animatedNameColor: { type: Number, default: 0 },
      tricolorAnimatedGradient: { type: Number, default: 0 },
      animatedBanner: { type: Number, default: 0 },
      animatedAvatar: { type: Number, default: 0 },
      deathMessageEnabled: { type: Number, default: 0 },
      deathMessageChange: { type: Number, default: 0 },
      deathSoundEnabled: { type: Number, default: 0 },
      anonymousDeck: { type: Number, default: 0 },
      wordDeck: { type: Number, default: 0 },
      customEmotes: { type: Number, default: 0 },
      customEmotesExtra: { type: Number, default: 0 },
      customStickers: { type: Number, default: 0 },
      archivedGames: { type: Number, default: 0 },
      archivedGamesMax: { type: Number, default: 0 },
      vanityUrl: { type: Number, default: 0 },
      profileBackground: { type: Number, default: 0 },
      forumBanner: { type: Number, default: 0 },
      createFamily: { type: Number, default: 0 },
      textEffects: { type: Number, default: 0 },
      diceColor: { type: Number, default: 0 },
    },
    stats: {},
    winRate: { type: Number, default: 0 },
    unrankedWinRate: { type: Number, default: 0 },
    achievements: [],
    achievementCount: { type: Number, default: 0 },
    favoriteRoles: { type: [String], default: [] },
    roleIconCredits: { type: [String], default: [] },
    goldHearts: { type: Number, default: 0 },
    competitiveHeartGrantAt: Number,
    kudos: { type: Number, default: 0 },
    karma: { type: Number, default: 0 },
    points: { type: Number, default: 0 },
    pointsNegative: { type: Number, default: 0 },
    championshipPoints: { type: Number, default: 0 },
    lastCompetitivePrestigeRound: String,
    dailyChallenges: [String],
    dailyChallengesCompleted: { type: Number, default: 0 },
    nameChanged: { type: Boolean, default: false },
    bdayChanged: { type: Boolean, default: false },
    playedGame: { type: Boolean, default: false },
    // Finished a new-user tutorial game (Games/core/tutorial). Only gates a
    // soft prompt; see TUTORIAL_ROLLBACK.md.
    tutorialCompleted: { type: Boolean, default: false },
    // Set only when a tutorial actually finishes, so an upgrade can tell a
    // real completion from the old guest-creation default.
    tutorialCompletedAt: Number,
    referrer: String,
    transactions: [Number],
    skillRating: {
      mu: { type: Number, default: 25.0 },
      sigma: { type: Number, default: 25.0 / 3.0 },
      gamesPlayed: { type: Number, default: 0, index: true },
      conservativeRank: { type: Number, default: 0, index: true },
      // Epoch ms when the last rated game finished; drives inactivity decay.
      lastRatedAt: { type: Number, default: 0 },
    },
    deleted: { type: Boolean, default: false },
    banned: { type: Boolean, default: false },
    flagged: { type: Boolean, default: false },
    // Guest accounts: server-issued throwaway identities that can be upgraded
    // into a full account. They are real User documents so ratings, bans,
    // leave penalties and game history work for them.
    guest: { type: Boolean, default: false, index: true },
    guestCreatedAt: Number,
    // Finished games this guest has played; the client shows the sign-up page
    // once it reaches constants.guestGameLimit.
    guestGamesPlayed: { type: Number, default: 0 },
  }),
  PendingSignup: new mongoose.Schema({
    _id: String, // SHA-256 of the one-time token, also bound to the browser session
    expiresAt: { type: Date, required: true, expires: 0 },
    uid: String,
    email: String,
    provider: String,
    ip: String,
    fingerprint: mongoose.Schema.Types.Mixed,
    diagnostic: mongoose.Schema.Types.Mixed,
    discord: { id: String, username: String, global_name: String },
  }, { autoIndex: true }),
  Session: new mongoose.Schema({
    expires: Date,
    lastModified: Date,
    session: mongoose.Schema.Types.Mixed,
  }),
  Fanart: new mongoose.Schema({
    id: { type: String, index: true },
    roleId: { type: String, index: true },
    title: { type: String, default: "" },
    imagePath: { type: String, default: "" },
    author: { type: mongoose.Schema.Types.ObjectId, ref: "User", index: true },
    createdAt: { type: Number, index: true },
    deleted: { type: Boolean, default: false, index: true },
  }),
  Setup: new mongoose.Schema(
    {
      id: { type: String, index: true },
      hash: { type: String, index: true },
      name: { type: String, index: true },
      gameType: { type: String, index: true },
      creator: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "User",
        index: true,
      },
      closed: Boolean,
      unique: Boolean,
      uniqueWithoutModifier: Boolean,
      separateConversionPhases: { type: Boolean, default: false },
      useRoleGroups: Boolean,
      roleGroupSizes: [Number],
      roles: String,
      count: { type: Map, of: Number },
      total: Number,
      gameSettings: { type: mongoose.Mixed, default: {} },
      startState: { type: String, default: "Night" },
      gameStartPrompt: { type: String, default: undefined },
      EventsPerNight: Number,
      NoEventChance: Number,
      noDeathLimit: Number,
      ForceMustAct: { type: Boolean, default: true },
      GameEndEvent: { type: String, default: "Meteor" },
      swapAmt: Number,
      roundAmt: Number,
      firstTeamSize: Number,
      lastTeamSize: Number,
      numMissions: Number,
      teamFailLimit: Number,
      excessRoles: Number,
      favorites: Number,
      voteCount: { type: Number, default: 0 },
      upVotes: { type: Number, default: 0 },
      downVotes: { type: Number, default: 0 },
      controversialScore: { type: Number, default: 0, index: true },
      updatedAt: { type: Number, index: true },
      version: { type: Number, default: 0 },
      featured: { type: Boolean, index: true },
      ranked: { type: Boolean, default: false },
      competitive: { type: Boolean, default: false },
      played: { type: Number, index: true },
      rolePlays: {},
      roleWins: {},
      factionRatings: factionRatings,
      lockedFactionRatings: factionRatings,
      copiedFrom: { type: String, index: true },
      copiedAt: Date,
      description: { type: String, default: "" },
    },
    { minimize: false }
  ),
  SetupVersion: new mongoose.Schema({
    version: { type: Number, index: true },
    setup: { type: mongoose.Schema.Types.ObjectId, ref: "Setup", index: true },
    timestamp: { type: Date, default: Date.now },
    changelog: { type: String, default: "" },
    manifest: { type: String, default: "" },
    played: { type: Number, default: 0 },
    rolePlays: {},
    roleWins: {},
    alignmentPlays: {},
    alignmentWins: {},
    dayCountWins: {},
    // Per-game stats (clean games only: no leavers, no veg).
    // Prefer fixed-size aggregates (alignmentAgg/roleAgg/lengthAgg) — competitive
    // seasons used to $push unbounded *Rows arrays, loading multi-MB setupStats
    // into memory on every game end (fortune) and setup page view.
    // Legacy *Rows arrays may still exist until migrations/compactSetupStatsRows.js runs.
    setupStats: {
      alignmentWinRates: { type: mongoose.Schema.Types.Mixed, default: {} },
      roleWinRates: { type: mongoose.Schema.Types.Mixed, default: {} },
      gameLengths: { type: Array, default: [] },
      // faction -> gameType -> { wins, games }
      alignmentAgg: { type: mongoose.Schema.Types.Mixed, default: {} },
      // roleKey -> gameType -> { wins, games }
      roleAgg: { type: mongoose.Schema.Types.Mixed, default: {} },
      // gameType -> { sumMs, count }
      lengthAgg: { type: mongoose.Schema.Types.Mixed, default: {} },
      // LEGACY unbounded per-game rows (no longer written; kept for backcompat reads)
      alignmentRows: { type: [mongoose.Schema.Types.Mixed], default: [] },
      roleRows: { type: [mongoose.Schema.Types.Mixed], default: [] },
      gameLengthRows: { type: [mongoose.Schema.Types.Mixed], default: [] },
      totalVegs: { type: Number, default: 0 },
    },
  }),
  AnonymousDeck: anonymousDeck,
  WordDeck: wordDeck,
  BounceMap: new mongoose.Schema({
    id: { type: String, unique: true, required: true },
    creator: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    slot: { type: Number, required: true },
    name: { type: String, required: true },
    description: { type: String, default: "" },
    code: { type: String, required: true },
    listed: { type: Boolean, default: false },
    revision: { type: Number, default: 1 },
    updated: { type: Number, default: Date.now },
  }, { autoIndex: true })
    .index({ creator: 1, slot: 1 }, { unique: true })
    .index({ creator: 1, updated: -1, id: 1 })
    .index({ listed: 1, updated: -1, id: 1 }),
  CustomEmote: new mongoose.Schema({
    id: { type: String, index: true },
    name: { type: String, index: true },
    creator: { type: mongoose.Schema.Types.ObjectId, ref: "User", index: true },
    extension: String,
    deleted: { type: Boolean, default: false },
  }),
  CustomSticker: new mongoose.Schema({
    id: { type: String, index: true },
    name: { type: String, index: true },
    creator: { type: mongoose.Schema.Types.ObjectId, ref: "User", index: true },
    extension: String,
    deleted: { type: Boolean, default: false },
  }),
  DeckProfile: new mongoose.Schema({
    id: { type: String, index: true },
    deck: { type: mongoose.Schema.Types.ObjectId, ref: "AnonymousDeck" },
    avatar: { type: String, index: true, default: "" },
    name: { type: String, index: true },
    color: { type: String, index: true },
    deathMessage: { type: String, index: true, default: "" },
  }),
  Game: new mongoose.Schema({
    id: { type: String, index: true },
    type: String,
    lobby: { type: String, default: "Main" },
    lobbyName: { type: String, default: "" },
    setup: { type: mongoose.Schema.Types.ObjectId, ref: "Setup" },
    users: [{ type: mongoose.Schema.Types.ObjectId, ref: "User" }],
    players: [String],
    left: [String],
    names: [String],
    spectatorsUsers: [{ type: mongoose.Schema.Types.ObjectId, ref: "User" }],
    spectators: [String],
    spectatorNames: [String],
    winners: [String],
    winnersInfo: {
      players: {
        type: [{ type: String }],
        default: [],
      },
      groups: {
        type: [{ type: String }],
        default: [],
      },
    },
    playerIdMap: { type: String, default: "{}" },
    playerAlignmentMap: { type: String, default: "{}" },
    playerRoleMap: { type: String, default: "{}" },
    spectatorIdMap: { type: String, default: "{}" },
    // Seats that left during pregame: { seatId: {name, avatar, colors} }.
    pastPregamePlayers: { type: String, default: "{}" },
    history: String,
    spectatorHistory: String,
    startTime: Number,
    endTime: { type: Number, index: true },
    ranked: Boolean,
    competitive: Boolean,
    // As the host set them, before a leaver made the game unranked.
    originalRanked: Boolean,
    originalCompetitive: Boolean,
    // false: the lobby had the default "<host>'s lobby" name.
    lobbyNameCustom: Boolean,
    private: Boolean,
    guests: Boolean,
    spectating: Boolean,
    readyCheck: Boolean,
    noVeg: Boolean,
    stateLengths: { type: Map, of: Number },
    gameTypeOptions: String,
    broken: Boolean,
    // First kudos receiver (kept for older readers); see kudosReceivers.
    kudosReceiver: { type: String, default: "" },
    kudosReceivers: { type: [String], default: undefined },
    anonymousGame: Boolean,
    // This is a mongoose subdocument. It won't change if the anonyonous deck that the game was started with changes.
    anonymousDeck: [anonymousDeck],
    /** True if any in-game veg kill occurred (stats excluded when true). */
    hadVeg: { type: Boolean, default: false },
    /** True if a bot was ever seated; the game changed no ratings or stats. */
    hadBots: { type: Boolean, default: false },
    /** Setup version manifest at game end (for backfill / audits). */
    setupVersion: { type: Number, default: null },
    setupStatsBackfilled: { type: Boolean, default: false },
    skillRatingChanges: [
      {
        userId: { type: String, index: true },
        muDelta: { type: Number },
        sigmaDelta: { type: Number },
      },
    ],
    // Faction-prior observations this game actually applied. Refunds reverse
    // only these; legacy games rated before the prior existed have none.
    skillRatingFactionObservations: [
      {
        _id: false,
        setupId: { type: String, default: "" },
        factionA: { type: String },
        factionB: { type: String },
        sizeA: { type: Number },
        sizeB: { type: Number },
        factionAWon: { type: Boolean },
      },
    ],
    skillRefunded: { type: Boolean, default: false },
  })
    // Finished game lists sort by endTime and use _id to break ties.
    .index({ endTime: -1, _id: -1 })
    // Profile game counts and the paged game history filter on users and
    // sort by endTime; without this both were full collection scans.
    .index({ users: 1, endTime: -1 })
    // Setup page "played" count (setup + endTime).
    .index({ setup: 1, endTime: -1 })
    // Site activity / recent-games windows filter on startTime.
    .index({ startTime: -1 }),
  ArchivedGame: new mongoose.Schema({
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      index: true,
    },
    game: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Game",
      index: true,
    },
    description: { type: String, default: "" },
  }),
  Stamp: new mongoose.Schema({
    user: { type: mongoose.Schema.Types.ObjectId, ref: "User", index: true },
    userId: { type: String, index: true },
    originalOwner: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
    originalOwnerId: { type: String, index: true },
    gameId: { type: String, index: true },
    gameType: { type: String },
    role: { type: String },
    borderType: { type: String, enum: ["u", "r", "c"], default: "u", index: true },
    hidden: { type: Boolean, default: false },
    createdAt: { type: Number, default: Date.now },
  })
    .index({ userId: 1, gameId: 1 }, { unique: true })
    .index(
      { originalOwnerId: 1, gameId: 1 },
      {
        unique: true,
        partialFilterExpression: { originalOwnerId: { $type: "string" } },
      }
    ),
  StampTrade: new mongoose.Schema({
    id: { type: String, index: true, unique: true },
    initiatorId: { type: String, index: true },
    initiator: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
    initiatorStamp: { type: mongoose.Schema.Types.ObjectId, ref: "Stamp" },
    initiatorGameType: String,
    initiatorRole: String,
    recipientId: { type: String, index: true },
    recipient: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
    recipientStamp: { type: mongoose.Schema.Types.ObjectId, ref: "Stamp" },
    recipientGameType: String,
    recipientRole: String,
    expiresAt: { type: Number, default: null },
    status: {
      type: String,
      enum: [
        "PENDING_RESPONSE",
        "PENDING_CONFIRMATION",
        "COMPLETED",
        "REJECTED",
        "FAILED",
      ],
      index: true,
    },
    createdAt: { type: Number, default: Date.now },
    updatedAt: { type: Number, default: Date.now },
    completedAt: { type: Number, default: null },
  })
    .index({ status: 1, recipientId: 1 })
    .index({ status: 1, initiatorId: 1 })
    .index({ status: 1, completedAt: -1 })
    // Prevent the same physical stamp from being attached to two active trades.
    .index(
      { initiatorStamp: 1 },
      {
        unique: true,
        partialFilterExpression: {
          status: { $in: ["PENDING_RESPONSE", "PENDING_CONFIRMATION"] },
        },
      }
    )
    .index(
      { recipientStamp: 1 },
      {
        unique: true,
        partialFilterExpression: {
          status: { $in: ["PENDING_RESPONSE", "PENDING_CONFIRMATION"] },
          recipientStamp: { $type: "objectId" },
        },
      }
    )
,
  ForumCategory: new mongoose.Schema({
    id: { type: String, index: true },
    name: String,
    rank: { type: Number, default: 0 },
    position: { type: Number, default: 0 },
    boards: [{ type: mongoose.Schema.Types.ObjectId, ref: "ForumBoard" }],
  }),
  ForumBoard: new mongoose.Schema({
    id: { type: String, index: true },
    name: String,
    category: { type: mongoose.Schema.Types.ObjectId, ref: "ForumCategory" },
    description: String,
    icon: String,
    newestThreads: [
      { type: mongoose.Schema.Types.ObjectId, ref: "ForumThread" },
    ],
    recentReplies: [
      { type: mongoose.Schema.Types.ObjectId, ref: "ForumReply" },
    ],
    threadCount: { type: Number, default: 0 },
    rank: { type: Number, default: 0 },
    position: { type: Number, default: 0 },
  }),
  ForumThread: new mongoose.Schema({
    id: { type: String, index: true },
    board: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "ForumBoard",
      index: true,
    },
    author: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
    title: String,
    content: String,
    postDate: { type: Number, index: true },
    bumpDate: { type: Number, index: true },
    replyCount: { type: Number, default: 0, index: true },
    voteCount: { type: Number, default: 0, index: true },
    viewCount: { type: Number },
    recentReplies: [
      { type: mongoose.Schema.Types.ObjectId, ref: "ForumReply" },
    ],
    pinned: { type: Boolean, default: false, index: true },
    locked: { type: Boolean, default: false },
    replyNotify: { type: Boolean, default: true },
    subscribers: [String], // Array of user IDs subscribed to this thread
    deleted: { type: Boolean, default: false },
    pending: { type: Boolean, default: false },
    restricted: { type: Boolean, default: false },
    mutedTags: [{ type: String }],
    tagPresets: [
      {
        text: { type: String, default: "" },
        color: { type: String, default: "#888888" },
      },
    ],
    roster: [
      {
        userId: String,
        tags: [
          {
            text: { type: String, default: "" },
            color: { type: String, default: "#888888" },
          },
        ],
      },
    ],
    petition: {
      active: { type: Boolean, default: false },
      title: { type: String, default: "" },
      body: { type: String, default: "" },
      signers: [{ type: String }],
    },
  }),
  ForumReply: new mongoose.Schema({
    id: { type: String, index: true },
    author: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
    thread: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "ForumThread",
      index: true,
    },
    page: { type: Number, index: true },
    image: { type: Buffer, select: false },
    content: String,
    postDate: { type: Number, index: true },
    voteCount: { type: Number, default: 0 },
    deleted: { type: Boolean, default: false },
    pending: { type: Boolean, default: false },
  }),
  ForumVote: new mongoose.Schema(
    {
      voter: { type: String, index: true },
      item: { type: String, index: true },
      direction: Number,
    },
    {
      toObject: { virtuals: true },
      toJSON: { virtuals: true },
    }
  ),
  ItemReaction: new mongoose.Schema({
    reactor: { type: String, index: true },
    item: { type: String, index: true },
    itemType: { type: String, index: true },
    emote: { type: String, index: true },
    emoteKind: {
      type: String,
      default: "unicode",
      enum: ["unicode", "site", "custom"],
    },
    emotePath: { type: String, default: "" },
  }),
  KarmaVote: new mongoose.Schema(
    {
      voterId: { type: String, index: true },
      targetId: { type: String, index: true },
      direction: Number,
    },
    {
      toObject: { virtuals: true },
      toJSON: { virtuals: true },
    }
  ),
  ChatChannel: new mongoose.Schema(
    {
      id: { type: String, index: true },
      name: String,
      public: { type: Boolean, index: true },
      creatorId: String,
      memberIds: [String],
      rank: { type: Number, default: 0 },
      position: { type: Number, default: 0 },
      lastMessageDate: Number,
    },
    {
      toObject: { virtuals: true },
      toJSON: { virtuals: true },
    }
  ),
  ChatMessage: new mongoose.Schema(
    {
      id: String,
      senderId: String,
      date: { type: Number, index: true },
      channel: { type: String, index: true },
      content: String,
    },
    {
      toObject: { virtuals: true },
      toJSON: { virtuals: true },
    }
  ),
  ChannelOpen: new mongoose.Schema(
    {
      user: { type: String, index: true },
      channelId: String,
    },
    {
      toObject: { virtuals: true },
      toJSON: { virtuals: true },
    }
  ),
  Strategy: new mongoose.Schema({
    id: { type: String, index: true },
    setup: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Setup",
      index: true,
    },
    setupId: { type: String, index: true },
    author: { type: mongoose.Schema.Types.ObjectId, ref: "User", index: true },
    title: { type: String },
    content: String,
    createdAt: { type: Number, index: true },
    updatedAt: { type: Number, index: true },
    voteCount: { type: Number, default: 0, index: true },
    deleted: { type: Boolean, default: false },
    deletedAt: { type: Number, default: null },
  }),
  RoleVote: new mongoose.Schema({
    id: { type: String, index: true },
    roleName: { type: String, index: true },
    alignment: { type: String },
    voteCount: { type: Number, default: 0 },
    upVotes: { type: Number, default: 0 },
    downVotes: { type: Number, default: 0 },
    controversialScore: { type: Number, default: 0, index: true },
  }),
  BounceMapVote: new mongoose.Schema({
    id: { type: String, index: true, unique: true },
    voteCount: { type: Number, default: 0 },
    upVotes: { type: Number, default: 0 },
    downVotes: { type: Number, default: 0 },
    controversialScore: { type: Number, default: 0, index: true },
  }),
  // Faction-balance counts used by the hierarchical empirical-Bayes prior:
  // setup -> faction sizes -> global. One row per canonical faction match-up
  // per scope; the rating module updates these atomically after each game.
  FactionStat: new mongoose.Schema({
    scope: { type: String, required: true },
    factionA: { type: String, required: true },
    factionB: { type: String, required: true },
    setupId: { type: String, default: "" },
    sizeA: { type: Number, default: 0 },
    sizeB: { type: Number, default: 0 },
    wins: { type: Number, default: 0 },
    games: { type: Number, default: 0 },
  }).index(
    { scope: 1, factionA: 1, factionB: 1, setupId: 1, sizeA: 1, sizeB: 1 },
    { unique: true }
  ),
  // One rating snapshot per player per rated game, for the profile history graph.
  SkillRatingHistory: new mongoose.Schema({
    userId: { type: String, required: true },
    gameId: { type: String, required: true },
    endTime: { type: Number, required: true },
    mu: { type: Number, required: true },
    sigma: { type: Number, required: true },
    conservativeRank: { type: Number, required: true },
    muDelta: { type: Number, default: 0 },
    sigmaDelta: { type: Number, default: 0 },
  })
    .index({ userId: 1, endTime: 1 })
    .index({ userId: 1, gameId: 1 }, { unique: true }),
  // Refunded game IDs kept independently of Game document retention, so a
  // later archive backfill cannot re-rate a game a moderator refunded.
  SkillRatingRefund: new mongoose.Schema({
    gameId: { type: String, required: true, unique: true, index: true },
    refundedAt: { type: Number, default: Date.now },
  }),
  Comment: new mongoose.Schema({
    id: { type: String, index: true },
    author: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
    location: { type: String, index: true },
    content: String,
    imagePath: String,
    date: { type: Number, index: true },
    voteCount: { type: Number, default: 0 },
    deleted: { type: Boolean, default: false },
    pending: { type: Boolean, default: false },
    board: { type: mongoose.Schema.Types.ObjectId, ref: "ForumBoard" },
    thread: { type: mongoose.Schema.Types.ObjectId, ref: "ForumThread" },
  }),
  Notification: new mongoose.Schema({
    id: { type: String, index: true },
    channelId: { type: String, index: true },
    user: { type: String, index: true },
    isChat: { type: Boolean, index: true },
    global: { type: Boolean, index: true },
    content: String,
    date: Number,
    icon: String,
    link: String,
    read: { type: Boolean, default: false, index: true },
  })
    // Unread-notification query polled by every open tab.
    .index({ user: 1, isChat: 1, read: 1 }),
  Friend: new mongoose.Schema(
    {
      userId: { type: String, index: true },
      friendId: String,
      lastActive: Number,
    },
    {
      toObject: { virtuals: true },
      toJSON: { virtuals: true },
    }
  ),
  FriendRequest: new mongoose.Schema(
    {
      userId: { type: String, index: true },
      targetId: String,
    },
    {
      toObject: { virtuals: true },
      toJSON: { virtuals: true },
    }
  ),
  Poke: new mongoose.Schema({
    userA: { type: String, index: true },
    userB: { type: String, index: true },
    from: String,
    to: String,
    status: { type: String, enum: ["pending", "dismissed"], default: "pending" },
    count: { type: Number, default: 1 },
    dismissedAt: { type: Number, default: null },
    createdAt: { type: Number, default: Date.now },
    updatedAt: { type: Number, default: Date.now },
  }),
  DocSave: new mongoose.Schema(
    {
      userId: { type: String, index: true },
      saverId: String,
    },
    {
      toObject: { virtuals: true },
      toJSON: { virtuals: true },
    }
  ),
  Love: new mongoose.Schema(
    {
      userId: { type: String, index: true },
      loveId: String,
      type: String,
    },
    {
      toObject: { virtuals: true },
      toJSON: { virtuals: true },
    }
  ),
  LoveRequest: new mongoose.Schema(
    {
      userId: { type: String, index: true },
      targetId: String,
      type: String,
    },
    {
      toObject: { virtuals: true },
      toJSON: { virtuals: true },
    }
  ),
  Trophy: new mongoose.Schema(
    {
      id: { type: String, index: true },
      name: { type: String, required: true },
      ownerId: { type: String, index: true, required: true },
      owner: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "User",
        index: true,
      },
      type: {
        type: String,
        enum: trophyData.trophyTypes || ["gold", "silver", "bronze", "crown", "umlivebronze", "umlivesilver", "umlivegold"], // Fallback if trophies not loaded
        default: trophyData.defaultTrophyType || "silver",
        index: true,
      },
      revoked: { type: Boolean, default: false, index: true },
      revokedAt: { type: Date },
      revokedBy: { type: String },
      createdAt: { type: Date, default: Date.now, index: true },
      createdBy: { type: String },
    },
    {
      toObject: { virtuals: true },
      toJSON: { virtuals: true },
    }
  ),
  Group: new mongoose.Schema({
    id: { type: String, index: true },
    name: { type: String, index: true },
    rank: { type: Number, default: 0 },
    permissions: [String],
    badge: String,
    badgeColor: String,
    visible: { type: Boolean, index: true },
  }),
  GameEventLogChunk: new mongoose.Schema({
    gameId: { type: String, index: true },
    n: Number,
    lobby: String,
    hostId: String,
    lines: [String],
    bytes: Number,
    createdAt: Number,
    expireAt: { type: Date, expires: 0 },
  }),
  DevApiKey: new mongoose.Schema({
    clientId: { type: String, index: true, unique: true },
    secretHash: String,
    userId: { type: String, index: true },
    name: String,
    createdAt: Number,
    expiresAt: Number,
    lastUsedAt: Number,
    revokedAt: { type: Number, index: true },
    revokedBy: String,
  }),
  InGroup: new mongoose.Schema({
    user: { type: mongoose.Schema.Types.ObjectId, ref: "User", index: true },
    group: { type: mongoose.Schema.Types.ObjectId, ref: "Group", index: true },
  }),
  ModAction: new mongoose.Schema(
    {
      id: { type: String, index: true },
      modId: { type: String, index: true },
      name: { type: String, index: true },
      args: [String],
      reason: String,
      date: { type: Number, index: true },
    },
    {
      toObject: { virtuals: true },
      toJSON: { virtuals: true },
    }
  ),
  FingerprintDiagnostic: new mongoose.Schema({
    userId: String,
    // IP address observed on the connection that produced this event.
    ip: { type: String, select: false },
    source: { type: String, enum: ["signup", "login", "logout", "game", "guest"] },
    at: Date,
    // Kept permanently: device evidence is needed for ban evasion years later.
    signal: String,
    componentStatus: String,
    outcome: String,
    checks: { type: mongoose.Schema.Types.Mixed, select: false },
    fingerprint: { type: mongoose.Schema.Types.Mixed, select: false },
    components: { type: mongoose.Schema.Types.Mixed, select: false },
  }).index({ userId: 1, at: -1 }),
  Announcement: new mongoose.Schema(
    {
      id: { type: String, index: true },
      modId: { type: String, index: true },
      content: String,
      date: { type: Number, index: true },
    },
    {
      toObject: { virtuals: true },
      toJSON: { virtuals: true },
    }
  ),
  Ban: new mongoose.Schema(
    {
      id: { type: String, index: true },
      userId: { type: String, index: true },
      modId: { type: String, index: true },
      expires: { type: Number, index: true },
      permissions: [String],
      type: String,
      auto: { type: Boolean, index: true },
      // Why the user was banned. Required for site bans (shown on the ban
      // page); optional for the other ban types.
      reason: String,
      createdAt: Number,
      // Set on bans issued from now on. scope: "linked" or "single" (the
      // ban command's scope; report rulings are "linked"). reportIds: the
      // report(s) whose ruling issued the ban. Older bans have neither.
      scope: String,
      reportIds: { type: [String], default: undefined },
    },
    {
      toObject: { virtuals: true },
      toJSON: { virtuals: true },
    }
  ),
  Emoji: new mongoose.Schema({
    name: String,
    image: String,
    creator: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
  }),
  Restart: new mongoose.Schema({
    when: Number,
  }),
  DailyChallengeRefresh: new mongoose.Schema({
    when: { type: Number, index: true },
  }),
  LeavePenalty: new mongoose.Schema({
    userId: { type: String, index: true },
    expiresOn: { type: Number, index: true },
    canPlayAfter: { type: Number },
    level: { type: Number, default: 0 },
  }),
  Poll: new mongoose.Schema({
    id: { type: String, index: true },
    lobby: { type: String, index: true },
    threadId: { type: String, index: true },
    title: String,
    question: String,
    options: [String],
    creator: { type: String, index: true },
    created: { type: Number, index: true },
    completed: { type: Boolean, default: false, index: true },
    completedAt: { type: Number, index: true },
    expiresAt: { type: Number, index: true },
  }),
  PollVote: new mongoose.Schema({
    pollId: { type: String, index: true },
    userId: { type: String, index: true },
    optionIndex: { type: Number, index: true },
    votedAt: { type: Number, index: true },
  }),
  Family: new mongoose.Schema({
    id: { type: String, index: true, unique: true },
    name: { type: String, required: true, maxlength: 20 },
    avatar: { type: Boolean, default: false },
    // Family page header banner (3:1, like profile banners)
    banner: { type: Boolean, default: false },
    bannerExt: { type: String, default: "webp" },
    // Family music/media player (YouTube, Spotify, etc.) — requires familyMusicPlayer perk
    mediaUrl: { type: String, default: "" },
    mediaAutoplay: { type: Boolean, default: false },
    mediaCollapse: { type: Boolean, default: false },
    background: { type: Boolean, default: false },
    backgroundRepeatMode: {
      type: String,
      default: "checker",
      enum: ["checker", "stretch"],
    },
    bio: {
      type: String,
      default: "",
      maxlength: 20000,
    },
    treasury: { type: Number, default: 0 },
    founder: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      index: true,
      required: true,
    },
    leader: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      index: true,
      required: true,
    },
    members: [
      {
        type: mongoose.Schema.Types.ObjectId,
        ref: "User",
      },
    ],
    applicationsOpen: { type: Boolean, default: true, index: true },
    joinFee: { type: Number, default: 0, min: 0 },
    pendingJoinFees: { type: Number, default: 0, min: 0 },
    perks: { type: [String], default: [] },
    createdAt: { type: Number, index: true, default: Date.now },
  }),
  InFamily: new mongoose.Schema({
    user: { type: mongoose.Schema.Types.ObjectId, ref: "User", index: true },
    family: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Family",
      index: true,
    },
    role: {
      type: String,
      enum: ["leader", "officer", "member"],
      default: "member",
      index: true,
    },
  }),
  FamilyApplication: new mongoose.Schema({
    familyId: { type: String, index: true },
    family: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Family",
      index: true,
    },
    applicantId: { type: String, index: true },
    applicant: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      index: true,
    },
    message: { type: String, default: "", maxlength: 500 },
    joinFee: { type: Number, default: 0, min: 0 },
    status: {
      type: String,
      enum: ["pending", "accepted", "rejected"],
      default: "pending",
      index: true,
    },
    createdAt: { type: Number, index: true, default: Date.now },
    resolvedAt: { type: Number, index: true },
    resolvedBy: { type: String, index: true },
  }),
  FamilyLedger: new mongoose.Schema({
    familyId: { type: String, index: true },
    family: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Family",
      index: true,
    },
    userId: { type: String, index: true },
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      index: true,
    },
    type: {
      type: String,
      enum: ["deposit", "withdraw", "perk", "joinFee", "joinFeeRefund"],
      index: true,
    },
    amount: { type: Number, default: 0 },
    description: { type: String, default: "" },
    createdAt: { type: Number, index: true, default: Date.now },
  }),
  FamilyJoinRequest: new mongoose.Schema({
    familyId: { type: String, index: true },
    family: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Family",
      index: true,
    },
    requesterId: { type: String, index: true },
    requester: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      index: true,
    },
    createdAt: { type: Number, index: true, default: Date.now },
  }),
  CompetitiveFortune: new mongoose.Schema({
    _id: String,
    requirement: Number,
  }),

  CompetitiveSeason: new mongoose.Schema({
    number: { type: Number, index: true, unique: true },
    setups: [{ type: mongoose.Schema.Types.ObjectId, ref: "Setup" }],
    setupOrder: [[{ type: Number }]], // each top level array corresponds to one round
    rounds: [{ type: mongoose.Schema.Types.ObjectId, ref: "CompetitiveRound" }],
    currentRound: { type: Number, default: 1 },
    startDate: { type: String, default: Date.now }, // YYYY-MM-DD
    paused: { type: Boolean, default: false },
    completed: { type: Boolean, default: false },
    numRounds: { type: Number },
  }),
  CompetitiveRound: new mongoose.Schema({
    season: { type: Number },
    number: { type: Number },
    currentDay: { type: Number, default: 0 },
    completed: { type: Boolean, default: false },
    accounted: { type: Boolean, default: false },
    startDate: { type: String }, // YYYY-MM-DD (inclusive)
    dateCompleted: { type: String }, // YYYY-MM-DD (inclusive)
    remainingReviewDays: { type: Number, required: true },
    /** UTC millis scheduled for daily heart drops to stop and 24-hour grace to start. */
    openPhaseEndedAt: { type: Number, default: null },
  }),
  CompetitiveGameCompletion: new mongoose.Schema({
    userId: { type: String },
    game: { type: mongoose.Schema.Types.ObjectId, ref: "Game" },
    season: { type: Number },
    round: { type: Number },
    day: { type: Number },
    // Same value as the player's fortune gain for this game. Always >= 0.
    // Misfortune (negative fortune from a loss) has been scrapped — historical
    // docs may still contain negative values from before the change.
    points: { type: Number },
    valid: { type: Boolean, default: true }, // A moderator can invalidate a game in the case of cheating
  }),
  CompetitiveSeasonStanding: new mongoose.Schema({
    userId: { type: String },
    season: { type: Number },
    points: { type: Number, default: 0 }, // championship points from winning rounds
    tiebreakerPoints: { type: Number, default: 0 }, // points from winning games
    accountedRounds: [Number],
  }),
  ViolationTicket: new mongoose.Schema(
    {
      id: { type: String, index: true, unique: true },
      userId: { type: String, index: true },
      modId: { type: String, index: true },
      banType: { type: String, index: true },
      violationId: { type: String, index: true },
      violationName: { type: String },
      violationCategory: { type: String },
      notes: String,
      length: { type: Number },
      createdAt: { type: Number, index: true },
      expiresAt: { type: Number, index: true },
      activeUntil: { type: Number, index: true },
      linkedBanId: { type: String, index: true },
      appealed: { type: Boolean, default: false, index: true },
      appealedAt: { type: Number, index: true },
      appealedBy: { type: String, index: true },
    },
    {
      toObject: { virtuals: true },
      toJSON: { virtuals: true },
    }
  ),
  Report: new mongoose.Schema(
    {
      id: { type: String, index: true, unique: true },
      reporterId: { type: String, index: true },
      reportedUserId: { type: String, index: true },
      gameId: { type: String, index: true },
      rule: { type: String, index: true },
      description: String,
      reporters: [
        {
          userId: { type: String, required: true },
          rule: { type: String, required: true },
          description: { type: String, default: "" },
          submittedAt: { type: Number, required: true },
        },
      ],
      status: {
        type: String,
        enum: ["open", "in-progress", "complete", "appealed"],
        default: "open",
        index: true,
      },
      assignees: [{ type: String, index: true }],
      createdAt: { type: Number, index: true },
      updatedAt: { type: Number, index: true },
      completedAt: { type: Number, index: true },
      completedBy: { type: String, index: true },
      finalRuling: {
        violationId: String,
        violationName: String,
        violationCategory: String,
        banType: String,
        banLength: String,
        banLengthMs: Number,
        notes: String,
        warning: Boolean,
      },
      linkedViolationTicketId: { type: String, index: true },
      linkedBanId: { type: String, index: true },
      linkedAppealId: { type: String, index: true },
      reopenedAt: { type: Number },
      reopenedBy: { type: String },
      reopenedCount: { type: Number, default: 0 },
      history: [
        {
          status: String,
          changedBy: String,
          timestamp: Number,
          action: String,
          note: String,
          assigneesAdded: [String],
          assigneesRemoved: [String],
        },
      ],
    },
    {
      toObject: { virtuals: true },
      toJSON: { virtuals: true },
    }
  ),
  // A site-banned user's one appeal of a site ban, filed from the ban page.
  // banId is unique, so a ban can be appealed only once.
  SiteBanAppeal: new mongoose.Schema(
    {
      id: { type: String, index: true, unique: true },
      banId: { type: String, index: true, unique: true },
      userId: { type: String, index: true },
      banModId: String,
      banReason: String,
      text: String,
      status: {
        type: String,
        enum: ["pending", "accepted", "denied"],
        default: "pending",
        index: true,
      },
      channelId: String,
      recipientIds: [String],
      createdAt: { type: Number, index: true },
      // One vote per admin; an admin may change it while the appeal is
      // pending. See APPEAL_VOTES_REQUIRED in modules/banAppeals.js.
      votes: [
        {
          _id: false,
          voterId: String,
          vote: { type: String, enum: ["accept", "deny"] },
          at: Number,
          notes: String,
        },
      ],
      // Set when the votes decide the appeal.
      reviewedBy: String,
      reviewedAt: Number,
    },
    {
      toObject: { virtuals: true },
      toJSON: { virtuals: true },
    }
  ),
  Appeal: new mongoose.Schema(
    {
      id: { type: String, index: true, unique: true },
      userId: { type: String, index: true },
      reportId: { type: String, index: true },
      violationTicketId: { type: String, index: true },
      description: String,
      status: {
        type: String,
        enum: ["pending", "approved", "rejected"],
        default: "pending",
        index: true,
      },
      reviewedBy: { type: String, index: true },
      reviewedAt: { type: Number, index: true },
      reviewNotes: String,
      createdAt: { type: Number, index: true },
      updatedAt: { type: Number, index: true },
    },
    {
      toObject: { virtuals: true },
      toJSON: { virtuals: true },
    }
  ),
  // One per user block (blocker -> blocked). The block itself (User.blockedUsers)
  // stops communication right away; game joins are only blocked once staff
  // approve the request. Deleted when the blocker unblocks.
  BlockRequest: new mongoose.Schema({
    id: { type: String, index: true },
    blockerId: { type: String, index: true },
    blockedId: { type: String, index: true },
    date: { type: Number, index: true },
    status: {
      type: String,
      enum: ["pending", "approved"],
      default: "pending",
      index: true,
    },
    approvedBy: String,
    approvedAt: Number,
    // Created by the backfill for a block that existed before requests did.
    legacy: { type: Boolean, default: false },
  }),
};

// Only index fields claimed by a new signup or explicitly changed since rollout.
// Legacy duplicates stay out of the indexes; routes still check legacy users.
const accountIndexes = ["name", "fbUid", "discordId"].map((field) => ({
  key: { [field]: 1 },
  name: `claimed_${field}`,
  unique: true,
  partialFilterExpression: { accountClaims: field },
  ...(field === "name" && { collation: { locale: "en", strength: 2 } }),
}));
// A multikey index on email would also claim untouched legacy secondary addresses.
accountIndexes.push({
  key: { primaryEmailClaim: 1 }, name: "claimed_primaryEmail", unique: true,
  sparse: true, collation: { locale: "en", strength: 2 },
});
for (const { key, ...options } of accountIndexes) schemas.User.index(key, options);

// Don't race index initialization or assume autoIndex is enabled. MongoDB
// checks existing definitions and rejects conflicting ones before any claim.
schemas.User.statics.ensureAccountIndexes = function () {
  if (!this.accountIndexesReady) {
    this.accountIndexesReady = this.collection.createIndexes(accountIndexes).catch((err) => {
      delete this.accountIndexesReady;
      throw err;
    });
  }
  return this.accountIndexesReady;
};

schemas.BlockRequest.index({ blockerId: 1, blockedId: 1 }, { unique: true });

schemas.ForumVote.virtual("user", {
  ref: "User",
  localField: "voter",
  foreignField: "id",
  justOne: true,
});

schemas.ItemReaction.index({ reactor: 1, item: 1, emote: 1 }, { unique: true });
schemas.ItemReaction.index({ item: 1, itemType: 1 });

schemas.KarmaVote.virtual("voter", {
  ref: "User",
  localField: "voterId",
  foreignField: "id",
  justOne: true,
});

schemas.KarmaVote.virtual("target", {
  ref: "User",
  localField: "targetId",
  foreignField: "id",
  justOne: true,
});

schemas.ChatChannel.virtual("members", {
  ref: "User",
  localField: "memberIds",
  foreignField: "id",
});

schemas.ChatMessage.virtual("sender", {
  ref: "User",
  localField: "senderId",
  foreignField: "id",
  justOne: true,
});

schemas.ChannelOpen.virtual("channel", {
  ref: "ChatChannel",
  localField: "channelId",
  foreignField: "id",
  justOne: true,
});

schemas.Notification.virtual("channel", {
  ref: "ChatChannel",
  localField: "channelId",
  foreignField: "id",
  justOne: true,
});

schemas.Friend.virtual("user", {
  ref: "User",
  localField: "userId",
  foreignField: "id",
  justOne: true,
});

schemas.Friend.virtual("friend", {
  ref: "User",
  localField: "friendId",
  foreignField: "id",
  justOne: true,
});

schemas.FriendRequest.virtual("user", {
  ref: "User",
  localField: "userId",
  foreignField: "id",
  justOne: true,
});

schemas.FriendRequest.virtual("target", {
  ref: "User",
  localField: "targetId",
  foreignField: "id",
  justOne: true,
});

schemas.DocSave.virtual("saved", {
  ref: "User",
  localField: "savedId",
  foreignField: "id",
  justOne: true,
});

schemas.DocSave.virtual("user", {
  ref: "User",
  localField: "userId",
  foreignField: "id",
  justOne: true,
});

schemas.Love.virtual("user", {
  ref: "User",
  localField: "userId",
  foreignField: "id",
  justOne: true,
});

schemas.Love.virtual("love", {
  ref: "User",
  localField: "loveId",
  foreignField: "id",
  justOne: true,
});

schemas.LoveRequest.virtual("user", {
  ref: "User",
  localField: "userId",
  foreignField: "id",
  justOne: true,
});

schemas.LoveRequest.virtual("target", {
  ref: "User",
  localField: "targetId",
  foreignField: "id",
  justOne: true,
});

schemas.ModAction.virtual("mod", {
  ref: "User",
  localField: "modId",
  foreignField: "id",
  justOne: true,
});

schemas.Announcement.virtual("mod", {
  ref: "User",
  localField: "modId",
  foreignField: "id",
  justOne: true,
});

schemas.Ban.virtual("user", {
  ref: "User",
  localField: "userId",
  foreignField: "id",
  justOne: true,
});

schemas.Ban.virtual("mod", {
  ref: "User",
  localField: "modId",
  foreignField: "id",
  justOne: true,
});

schemas.ViolationTicket.virtual("user", {
  ref: "User",
  localField: "userId",
  foreignField: "id",
  justOne: true,
});

schemas.ViolationTicket.virtual("mod", {
  ref: "User",
  localField: "modId",
  foreignField: "id",
  justOne: true,
});

schemas.ViolationTicket.virtual("ban", {
  ref: "Ban",
  localField: "linkedBanId",
  foreignField: "id",
  justOne: true,
});

schemas.Report.virtual("reporter", {
  ref: "User",
  localField: "reporterId",
  foreignField: "id",
  justOne: true,
});

schemas.Report.virtual("reportedUser", {
  ref: "User",
  localField: "reportedUserId",
  foreignField: "id",
  justOne: true,
});

// VanityUrl schema for custom user URLs
schemas.VanityUrl = new mongoose.Schema({
  url: {
    type: String,
    required: true,
    unique: true,
    index: true,
    minlength: 1,
    maxlength: 20,
    match: /^[a-zA-Z0-9-]+$/,
  },
  userId: {
    type: String,
    required: true,
    index: true,
  },
  createdAt: {
    type: Date,
    default: Date.now,
  },
  updatedAt: {
    type: Date,
    default: Date.now,
  },
});

// Update the updatedAt field on save
schemas.VanityUrl.pre("save", function (next) {
  this.updatedAt = Date.now();
  next();
});

// Virtual to populate user data
schemas.VanityUrl.virtual("user", {
  ref: "User",
  localField: "userId",
  foreignField: "id",
  justOne: true,
});

schemas.PayPalShopOrder = new mongoose.Schema({
  paypalOrderId: {
    type: String,
    required: true,
    unique: true,
    index: true,
  },
  paypalCaptureId: {
    type: String,
    default: "",
  },
  userId: {
    type: String,
    required: true,
    index: true,
  },
  usd: {
    type: Number,
    required: true,
  },
  coins: {
    type: Number,
    required: true,
  },
  status: {
    type: String,
    enum: ["pending", "completed", "failed"],
    default: "pending",
    index: true,
  },
  createdAt: {
    type: Date,
    default: Date.now,
  },
  completedAt: {
    type: Date,
    default: null,
  },
});

// Compound indexes for Poke schema
schemas.Poke.index({ userA: 1, userB: 1 }, { unique: true });
schemas.Poke.index({ to: 1, status: 1 });

schemas.CompetitiveRound.index({ season: 1, number: 1 }, { unique: true });
schemas.CompetitiveSeasonStanding.index(
  { userId: 1, season: 1 },
  { unique: true }
);
schemas.CompetitiveGameCompletion.index(
  { userId: 1, game: 1 },
  { unique: true }
);
schemas.CompetitiveGameCompletion.index({ season: 1, round: 1, day: 1 });

// Compound indexes for Report schema
schemas.Report.index({ status: 1, createdAt: -1 });
schemas.Report.index({ assignees: 1, status: 1 });
schemas.Report.index({ reportedUserId: 1, status: 1 });
schemas.Report.index({ "reporters.userId": 1, createdAt: -1 });

// Compound indexes for ViolationTicket schema
schemas.ViolationTicket.index({ userId: 1, createdAt: -1 });
schemas.ViolationTicket.index({ userId: 1, activeUntil: 1 });
schemas.ViolationTicket.index({ userId: 1, violationName: 1, activeUntil: 1 });

// Compound indexes for ViolationTicket schema
schemas.ViolationTicket.index({ userId: 1, createdAt: -1 });
schemas.ViolationTicket.index({ userId: 1, violationId: 1 });
schemas.ViolationTicket.index({ userId: 1, activeUntil: 1 });
schemas.ViolationTicket.index({ userId: 1, violationName: 1, activeUntil: 1 });
schemas.PayPalShopOrder.index({ userId: 1, createdAt: -1 });

schemas.PlayerStock = new mongoose.Schema({
  userId: { type: String, required: true, unique: true, index: true },
  isIpoed: { type: Boolean, default: false },
  shareSupply: { type: Number, default: 0 },
  creatorFeesEarned: { type: Number, default: 0 },
  dividendsPaidOut: { type: Number, default: 0 },
});

schemas.Shareholder = new mongoose.Schema({
  subjectId: { type: String, required: true, index: true },
  holderId: { type: String, required: true, index: true },
  sharesOwned: { type: Number, default: 0 },
  dividendsReceived: { type: Number, default: 0 },
  costBasis: { type: Number, default: 0 },
  averageBuyPrice: { type: Number, default: 0 },
});
schemas.Shareholder.index({ subjectId: 1, holderId: 1 }, { unique: true });

schemas.StockTransaction = new mongoose.Schema({
  userId: { type: String, required: true, index: true },
  subjectId: { type: String, required: true, index: true },
  type: { type: String, enum: ["buy", "sell"], required: true },
  shares: { type: Number, required: true },
  price: { type: Number, required: true },
  fee: { type: Number, required: true },
  createdAt: { type: Date, default: Date.now, index: true },
});

schemas.FamilyStock = new mongoose.Schema({
  familyId: { type: String, required: true, unique: true, index: true },
  isIpoed: { type: Boolean, default: false },
  shareSupply: { type: Number, default: 0 },
  treasuryCoins: { type: Number, default: 0 },
  // Trade fees routed to the family treasury. Without this path declared here,
  // Mongoose strict mode silently drops the $inc and the stat never accrues.
  creatorFeesEarned: { type: Number, default: 0 },
  dividendsPaidOut: { type: Number, default: 0 },
});

schemas.FamilyShareholder = new mongoose.Schema({
  familyId: { type: String, required: true, index: true },
  holderId: { type: String, required: true, index: true },
  sharesOwned: { type: Number, default: 0 },
  dividendsReceived: { type: Number, default: 0 },
  costBasis: { type: Number, default: 0 },
  averageBuyPrice: { type: Number, default: 0 },
});
schemas.FamilyShareholder.index({ familyId: 1, holderId: 1 }, { unique: true });

schemas.FamilyStockTransaction = new mongoose.Schema({
  userId: { type: String, required: true, index: true },
  familyId: { type: String, required: true, index: true },
  type: { type: String, enum: ["buy", "sell"], required: true },
  shares: { type: Number, required: true },
  price: { type: Number, required: true },
  fee: { type: Number, required: true },
  createdAt: { type: Date, default: Date.now, index: true },
});

schemas.CryptoInvoice = new mongoose.Schema({
  invoiceId: {
    type: String,
    required: true,
    unique: true,
    index: true,
  },
  userId: {
    type: String,
    required: true,
    index: true,
  },
  chain: {
    type: String,
    required: true,
    enum: ["solana", "ethereum", "bitcoin"],
    index: true,
  },
  asset: {
    type: String,
    required: true,
    enum: ["USDC", "USDT", "USD1", "BTC"],
    index: true,
  },
  usd: {
    type: Number,
    required: true,
  },
  coins: {
    type: Number,
    required: true,
  },
  depositAddress: {
    type: String,
    required: true,
  },
  mint: {
    type: String,
    default: "",
  },
  expectedAmount: {
    type: String,
    required: true,
  },
  expectedAmountRaw: {
    type: String,
    required: true,
    index: true,
  },
  decimals: {
    type: Number,
    required: true,
  },
  payUri: {
    type: String,
    default: "",
  },
  txSignature: {
    type: String,
    index: true,
    sparse: true,
  },
  status: {
    type: String,
    enum: ["pending", "completed", "expired", "failed", "rejected"],
    default: "pending",
    index: true,
  },
  createdAt: {
    type: Date,
    default: Date.now,
  },
  expiresAt: {
    type: Date,
    required: true,
    index: true,
  },
  completedAt: {
    type: Date,
    default: null,
  },
  reviewedBy: {
    type: String,
    default: "",
  },
  reviewedAt: {
    type: Date,
    default: null,
  },
});
schemas.CryptoInvoice.index({
  chain: 1,
  asset: 1,
  expectedAmountRaw: 1,
  status: 1,
});
schemas.CryptoInvoice.index({ txSignature: 1 }, { unique: true, sparse: true });

module.exports = schemas;
