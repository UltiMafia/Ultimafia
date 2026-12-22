const shortid = require("shortid");
const constants = require("../data/constants");
const models = require("../db/models");
const redis = require("./redis");

module.exports = async function () {
  await redis.clearPermissionCache();

  // Fingerprint diagnostics are kept forever now; drop the old 7-day TTL index
  // so records written before this deploy are not expired.
  try {
    await models.FingerprintDiagnostic.collection.dropIndex("expiresAt_1");
  } catch (e) {
    // Missing index/collection is the normal case after the first run; any
    // other failure can leave the legacy TTL expiring records, so do not hide it.
    if (!e || (e.code !== 26 && e.code !== 27)) {
      console.error(
        "[startup] Could not remove legacy fingerprint diagnostics TTL index:",
        e && e.message ? e.message : e
      );
      throw e;
    }
  }

  // Load offline IP intelligence (guest VPN/hosting gate) at boot so the
  // first guest request does not pay the load cost. Guest play fails closed
  // until the data files are present (see scripts/update-ip-reputation.js).
  try {
    const ipReputation = require("./ipReputation");
    const reputationStatus = await ipReputation.init();
    if (!reputationStatus.available) {
      console.warn(
        "[startup] IP reputation data unavailable; guests will be refused until " +
          "scripts/update-ip-reputation.js is run."
      );
    }
  } catch (e) {
    console.warn("[startup] IP reputation init failed:", e && e.message);
  }

  for (let groupName in constants.defaultGroups) {
    let groupInfo = constants.defaultGroups[groupName];
    let group = await models.Group.findOne({
      name: new RegExp(`^${groupName}$`, "i"),
    }).select("_id");
    let permissions = [];

    if (Array.isArray(groupInfo.perms)) permissions = groupInfo.perms;
    else if (groupInfo.perms == "*")
      permissions = Object.keys(constants.allPerms);

    if (!group) {
      group = new models.Group({
        id: shortid.generate(),
        name: groupName,
        rank: groupInfo.rank,
        permissions: permissions,
        visible: groupInfo.visible,
        badge: groupInfo.badge,
        badgeColor: groupInfo.badgeColor,
      });
      await group.save();
    } else {
      const update = {
        $addToSet: { permissions: { $each: permissions } },
      };
      if (groupInfo.badge !== undefined || groupInfo.badgeColor !== undefined) {
        update.$set = {};
        if (groupInfo.badge !== undefined)
          update.$set.badge = groupInfo.badge;
        if (groupInfo.badgeColor !== undefined)
          update.$set.badgeColor = groupInfo.badgeColor;
      }
      await models.Group.updateOne({ _id: group._id }, update).exec();
    }
  }

  // Give back their own names to admin DMs an earlier build named "Ban
  // Appeals" (modules/banAppeals.js). Never blocks startup.
  try {
    await require("./banAppeals").releaseAppealNameFromOtherDms();
  } catch (e) {
    require("./logging")(".").error(e);
  }
};
