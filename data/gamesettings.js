const gameSettingData = {
  Mafia: {
    /*
    "Placeholder": {
      category: "Standard",
      internal: ["DayStart"],
      tags: ["State", "Time", "Voting"],
      description: "The game starts at day.",
      eventDescription: "This modifier does nothing when on an Event.",
      allowDuplicate: true,
    },
    */
    //Standard
    "Day Start": {
      category: "Standard",
      internal: ["DayStart"],
      tags: ["State", "Time", "Voting"],
      description: "The game starts at day.",
    },
    Whispers: {
      category: "Standard",
      internal: ["Whispers"],
      tags: ["Speaking", "Chat"],
      description:
        "Allow players to privately contact another player in the village meeting.",
    },
    "Whisper Leak Chance": {
      category: "Standard",
      internal: ["Whispers"],
      tags: ["Speaking", "Chat"],
      description:
        "Whispers will have 1% chance to leak (Add this additional times to increase the leak chance). If a whisper leaks then everyone will see it.",
      allowDuplicate: true,
      maxCount: 100,
      requires: ["Whispers"],
    },
    "Whisper Leak Chance x10": {
      category: "Standard",
      internal: ["Whispers"],
      tags: ["Speaking", "Chat"],
      description:
        "Whispers will have 10% chance to leak (Add this additional times to increase the leak chance). If a whisper leaks then everyone will see it.",
      allowDuplicate: true,
      maxCount: 100,
      requires: ["Whispers"],
    },
    "Must Act": {
      category: "Standard",
      internal: ["MustAct"],
      tags: ["Night", "Actions"],
      description:
        "Players cannot select 'no one' for their actions, not including the village meeting.",
    },
    "No Reveal": {
      category: "Standard",
      internal: ["NoReveal"],
      tags: ["Death", "Information"],
      description: "The roles of dead players are not revealed.",
      incompatible: ["Alignment Only Reveal", "Sensible Death Reveals"],
    },
    "Alignment Only Reveal": {
      category: "Standard",
      internal: ["AlignmentOnlyReveal"],
      tags: ["Death", "Information"],
      description: "Only the alignments of dead players are revealed.",
      incompatible: ["No Reveal"],
    },

    //Voting
    "Must Condemn": {
      category: "Voting",
      internal: ["MustCondemn"],
      tags: ["Day", "Voting"],
      description:
        "Players cannot condemn 'no one' during the village meeting.",
    },
    "Hidden Votes": {
      category: "Voting",
      internal: ["HiddenVotes"],
      tags: ["Voting", "Information"],
      description: "Players cannot see who other players are voting.",
    },
    "Majority Voting": {
      category: "Voting",
      internal: ["MajorityVotes"],
      tags: ["Voting"],
      description:
        "A player must get at least 50% of the vote in the village meeting to be condemned.",
    },
    "Voting Dead": {
      category: "Voting",
      internal: ["VotingDead"],
      tags: ["Death", "Voting"],
      description: "Dead players can vote in the village meeting.",
    },
    Safehouse: {
      category: "Voting",
      internal: ["Safehouse"],
      tags: ["Day", "Voting", "Win Condition"],
      description:
        "The village day vote sends a player to the safehouse instead of condemning them. No one is still an option, and the usual plurality rules apply. A housed player does not die and their role is not revealed. They cannot vote, speak, act, or be targeted, but they can still read the village chat. They do not count toward living majorities. The Village wins when X Village-aligned players (Village alignment and Village faction) have been housed. Housing a Mafia, Cult, or Independent player does not advance the count. X is the number of times this setting is added.",
      allowDuplicate: true,
      maxCount: 49,
    },

    //Timer

    "Fixed Day Length": {
      category: "Timer",
      internal: ["FixedDayLength"],
      tags: ["Timer", "Day"],
      description:
        "The day length cannot be customized by Host and will always be X minutes with no extends. X is the number of times this setting is added.",
      allowDuplicate: true,
      maxCount: 30,
    },
    "Fixed Night Length": {
      category: "Timer",
      internal: ["FixedNightLength"],
      tags: ["Timer", "Night"],
      description:
        "The night length cannot be customized by Host and will always be X minutes. X is the number of times this setting is added.",
      allowDuplicate: true,
      maxCount: 10,
    },
    "Speed Rounds": {
      category: "Timer",
      internal: ["SpeedRounds"],
      tags: ["Timer", "Day", "Night"],
      description:
        "Uses fast timers (Day: 20-25 seconds, Night: 5-8 seconds) each cycle.",
    },
    "Scaling Timer": {
      category: "Timer",
      internal: ["LengthScaling"],
      tags: ["Timer", "Day"],
      description:
        "The day length will scale with the number of living players.",
    },
    "Timer Decay": {
      category: "Timer",
      internal: ["TimerDecay"],
      tags: ["Timer", "Night"],
      description:
        "The day length will be reduced by X minutes every day (Cannot go below 1 minute). X is the number of times this setting is added.",
      allowDuplicate: true,
      maxCount: 5,
    },

    //Comp Settings
    /*
    "Force No Vegging": {
      category: "Timer",
      internal: ["ForceNoVeg"],
      tags: ["Timer", "Day"],
      description:
        "The Host cannot disable no vegging. No vegging will prevent players from dying when failing to take an action and remove kicks.",
      incompatible: ["Disable No Veg"],
    },
    "Disable No Vegging": {
      category: "Timer",
      internal: ["DisableNoVeg"],
      tags: ["Timer", "Day"],
      description:
        "The Host cannot enable no vegging. No vegging will prevent players from dying when failing to take an action and remove kicks.",
      incompatible: ["Force No Vegging"],
    },
    "Force Anonymous Game": {
      category: "Timer",
      internal: ["ForceDeck"],
      tags: ["Timer", "Day"],
      description:
        "The Host cannot disable no vegging. No vegging will prevent players from dying when failing to take an action and remove kicks.",
      incompatible: ["Disable No Veg"],
    },
    */

    //Team
    "Silent Mafia": {
      category: "Other",
      internal: ["NoChatMafia"],
      tags: ["Information"],
      description: "Mafia cannot speak at night.",
    },
    "Silent Cult": {
      category: "Other",
      internal: ["NoChatCult"],
      tags: ["Information"],
      description: "Cult cannot speak at night.",
    },
    "Disorganized Mafia": {
      category: "Other",
      internal: ["MafiaNotLearningRoles"],
      tags: ["Information"],
      description:
        "Mafia will not learn their members until the first night and will not learn each others roles.",
    },
    "Disorganized Cult": {
      category: "Other",
      internal: ["CultNotLearningRoles"],
      tags: ["Information"],
      description:
        "Cult will not learn their members until the first night and will not learn each others roles.",
    },

    //Other
    "Role Sharing": {
      category: "Other",
      internal: ["RoleSharing"],
      tags: ["Information"],
      description:
        "Players can use /roleshare to offer a Role Share with another player. If the other player accepts, both players will learn eachothers roles",
    },
    "Alignment Sharing": {
      category: "Other",
      internal: ["AlignmentSharing"],
      tags: ["Information"],
      description:
        "Players can use /alignmentshare to offer a Role Share with another player. If the other player accepts, both players will learn eachothers roles",
    },
    "Private Revealing": {
      category: "Other",
      internal: ["PrivateRevealing"],
      tags: ["Information"],
      description:
        "Players can use /privatereveal to privately reveal their role to another player.",
    },
    "Public Revealing": {
      category: "Other",
      internal: ["PublicRevealing"],
      tags: ["Information"],
      description:
        "Players can use /publicreveal to privatly reveal their role to all players.",
    },
    "Talking Dead": {
      category: "Other",
      internal: ["TalkingDead"],
      tags: ["Death", "Speaking", "Chat"],
      description: "Dead players can speak in the village meeting.",
    },
    "Hidden Conversions": {
      category: "Other",
      internal: ["HiddenConverts"],
      tags: ["Information"],
      description:
        "Players who change roles will not be told about their role changing.",
    },
    "Cleansing Deaths": {
      category: "Other",
      internal: ["RemoveEffectsFromDead"],
      tags: ["Effect", "Death"],
      description:
        "Players who die will have any malicious effects they have removed.",
    },
    "Sensible Death Reveals": {
      category: "Other",
      internal: ["PostConversionDeathReveals"],
      tags: ["Conversion", "Death"],
      description:
        "Players who are converted and die in the same night will appear as their new role on death.",
      incompatible: ["No Reveal"],
    },
    "Last Wills": {
      category: "Other",
      internal: ["LastWills"],
      tags: ["Information", "Death"],
      description:
        "Allow players to write a message that will be revealed when they die.",
    },
    "Hostiles Vs Mafia": {
      category: "Other",
      internal: ["MafiaVsHostile"],
      tags: ["Information", "Death"],
      description:
        "Mafia and Cult cannot win if a Hostile Independent is alive.",
    },
    "Competing Evil Factions": {
      category: "Other",
      internal: ["MafiaVsCult"],
      tags: ["Win-con"],
      description:
        "Mafia and Cult cannot win if a member another Evil faction is alive.",
    },
    "Broadcast Closed Roles": {
      category: "Other",
      internal: ["BroadcastClosedRoles"],
      tags: ["Information"],
      description: "Players can see what roles generated in closed setups.",
    },
    /*
    Austere: {
      category: "Other",
      internal: ["OnlyUseInPlayRoles"],
      tags: ["Austere"],
      description: "This role can only reference roles currently in the game.",
      eventDescription: "This modifier does nothing when on an Event.",
      incompatible: ["Excessive"],
    },
    Bland: {
      category: "Other",
      internal: ["NoSpecialInteractions"],
      tags: ["Bland"],
      description: "Any Special Interactions this role has are disabled.",
      eventDescription: "This modifier does nothing when on an Event.",
    },
    */
  },
  Jotto: {},
  Acrotopia: {},
  "Secret Dictator": {},
  "Secret Hitler": {},
  "Wacky Words": {},
  "Draw It": {},
  Bounce: {},
  "Liars Dice": {
    Whispers: {
      category: "Standard",
      internal: ["Whispers"],
      tags: ["Speaking", "Chat"],
      description:
        "Allow players to privately contact another player in the village meeting.",
    },
    "Whisper Leak Chance": {
      category: "Standard",
      internal: ["Whispers"],
      tags: ["Speaking", "Chat"],
      description:
        "Whispers will have 1% chance to leak (Add this additional times to increase the leak chance). If a whisper leaks then everyone will see it.",
      allowDuplicate: true,
      requires: ["Whispers"],
    },
  },
  "Texas Hold Em": {
    Whispers: {
      category: "Standard",
      internal: ["Whispers"],
      tags: ["Speaking", "Chat"],
      description:
        "Allow players to privately contact another player in the village meeting.",
    },
    "Whisper Leak Chance": {
      category: "Standard",
      internal: ["Whispers"],
      tags: ["Speaking", "Chat"],
      description:
        "Whispers will have 1% chance to leak (Add this additional times to increase the leak chance). If a whisper leaks then everyone will see it.",
      allowDuplicate: true,
      requires: ["Whispers"],
    },
  },
  Cheat: {
    Whispers: {
      category: "Standard",
      internal: ["Whispers"],
      tags: ["Speaking", "Chat"],
      description:
        "Allow players to privately contact another player in the village meeting.",
    },
    "Whisper Leak Chance": {
      category: "Standard",
      internal: ["Whispers"],
      tags: ["Speaking", "Chat"],
      description:
        "Whispers will have 1% chance to leak (Add this additional times to increase the leak chance). If a whisper leaks then everyone will see it.",
      allowDuplicate: true,
      requires: ["Whispers"],
    },
  },
  Ratscrew: {
    Whispers: {
      category: "Standard",
      internal: ["Whispers"],
      tags: ["Speaking", "Chat"],
      description:
        "Allow players to privately contact another player in the village meeting.",
    },
    "Whisper Leak Chance": {
      category: "Standard",
      internal: ["Whispers"],
      tags: ["Speaking", "Chat"],
      description:
        "Whispers will have 1% chance to leak (Add this additional times to increase the leak chance). If a whisper leaks then everyone will see it.",
      allowDuplicate: true,
      requires: ["Whispers"],
    },
  },
  Battlesnakes: {},
  "Dice Wars": {},
  "Spot It": {},
  Battleship: {},
  "Connect Four": {
    Whispers: {
      category: "Standard",
      internal: ["Whispers"],
      tags: ["Speaking", "Chat"],
      description:
        "Allow players to privately contact another player in the village meeting.",
    },
    "Whisper Leak Chance": {
      category: "Standard",
      internal: ["Whispers"],
      tags: ["Speaking", "Chat"],
      description:
        "Whispers will have 1% chance to leak (Add this additional times to increase the leak chance). If a whisper leaks then everyone will see it.",
      allowDuplicate: true,
      requires: ["Whispers"],
    },
  },
  Chess: {
    Whispers: {
      category: "Standard",
      internal: ["Whispers"],
      tags: ["Speaking", "Chat"],
      description:
        "Allow players to privately contact another player in the village meeting.",
    },
    "Whisper Leak Chance": {
      category: "Standard",
      internal: ["Whispers"],
      tags: ["Speaking", "Chat"],
      description:
        "Whispers will have 1% chance to leak (Add this additional times to increase the leak chance). If a whisper leaks then everyone will see it.",
      allowDuplicate: true,
      requires: ["Whispers"],
    },
  },
};

module.exports = gameSettingData;
