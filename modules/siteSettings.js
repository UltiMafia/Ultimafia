const models = require("../db/models");

// Admin-controlled switches stored in Mongo. Unknown keys fall back to the
// supplied default, so a fresh database behaves as if everything is on.
const GUEST_SIGNUPS_KEY = "guestSignups";

async function getSiteSetting(key, fallback) {
  try {
    const doc = await models.SiteSetting.findOne({ key }).select("value -_id").lean();
    return doc && doc.value !== undefined && doc.value !== null ? doc.value : fallback;
  } catch (e) {
    return fallback;
  }
}

async function setSiteSetting(key, value, updatedBy) {
  await models.SiteSetting.updateOne(
    { key },
    { $set: { key, value, updatedAt: Date.now(), updatedBy: updatedBy || null } },
    { upsert: true }
  ).exec();
  return value;
}

async function guestSignupsEnabled() {
  return (await getSiteSetting(GUEST_SIGNUPS_KEY, true)) !== false;
}

async function setGuestSignupsEnabled(enabled, updatedBy) {
  return setSiteSetting(GUEST_SIGNUPS_KEY, Boolean(enabled), updatedBy);
}

module.exports = {
  GUEST_SIGNUPS_KEY,
  getSiteSetting,
  setSiteSetting,
  guestSignupsEnabled,
  setGuestSignupsEnabled,
};
