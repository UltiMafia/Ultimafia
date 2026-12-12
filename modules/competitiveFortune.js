const { CompetitiveFortune } = require("../db/models");
const { competitiveFortuneRequirement } = require("../data/constants");

const SETTING_ID = "requirement";
const MAX_REQUIREMENT = 1_000_000; // Catch accidental out-of-range values.
const CACHE_MS = 30_000;
let cachedRead;

function isValidRequirement(value) {
  return Number.isInteger(value) && value >= 0 && value <= MAX_REQUIREMENT;
}

async function getRequirement() {
  const now = Date.now();
  if (!cachedRead || now >= cachedRead.expiresAt) {
    const read = {
      expiresAt: now + CACHE_MS,
      value: CompetitiveFortune.findById(SETTING_ID).lean().then((setting) =>
        isValidRequirement(setting?.requirement)
          ? setting.requirement
          : competitiveFortuneRequirement
      ),
    };
    cachedRead = read;
    read.value = read.value.catch((error) => {
      if (cachedRead === read) cachedRead = undefined;
      throw error;
    });
  }
  return cachedRead.value;
}

async function setRequirement(requirement) {
  if (!isValidRequirement(requirement)) return false;

  await CompetitiveFortune.updateOne(
    { _id: SETTING_ID },
    { $set: { requirement } },
    { upsert: true }
  );
  // Other processes pick up the change when their cached read expires.
  cachedRead = undefined;
  return true;
}

async function checkFortune(points) {
  const requirement = await getRequirement();
  if (requirement > 0 && (Number(points) || 0) < requirement) {
    return `You need at least ${requirement} fortune to play competitive games.`;
  }
  return null;
}

module.exports = { getRequirement, setRequirement, checkFortune, MAX_REQUIREMENT };
