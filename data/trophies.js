// Trophy type definitions
// Extendible: add new trophy types here

const TrophyTypes = {
  gold: {
    name: "Gold",
    icon: "gold-trophy.png",
  },
  silver: {
    name: "Silver",
    icon: "silver-trophy.png",
  },
  bronze: {
    name: "Bronze",
    icon: "bronze-trophy.png",
  },
  crown: {
    name: "Crown",
    icon: "crown-trophy.png",
  },
  umlivebronze: {
    name: "UM Live Bronze",
    icon: "um-live-bronze-trophy.png",
  },
  umlivesilver: {
    name: "UM Live Silver",
    icon: "um-live-silver-trophy.png",
  },
  umlivegold: {
    name: "UM Live Gold",
    icon: "um-live-gold-trophy.png",
  },
};

// Array of valid trophy type keys (for validation)
const trophyTypes = Object.keys(TrophyTypes);

// Default trophy type
const defaultTrophyType = "silver";

module.exports = {
  TrophyTypes,
  trophyTypes,
  defaultTrophyType,
};
