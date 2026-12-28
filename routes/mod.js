const express = require("express");
const shortid = require("shortid");
const constants = require("../data/constants");
const publicModLog = require("../modules/publicModLog");
const devApiKeys = require("../modules/devApi/keys");

const trophyData = require("../data/trophies");
const DailyChallengeData = require("../data/DailyChallenge");
const roleData = require("../data/roles");
const Random = require("../lib/Random");
const fbAdmin = require("firebase-admin");
const crypto = require("crypto");
const fs = require("fs");
const models = require("../db/models");
const routeUtils = require("./utils");
const {
  clearAllLinkEvidence,
  addAccountLink,
  removeAccountLink,
  separateAccounts,
  recordAccountUnlink,
} = require("../modules/accountLinkage");
const redis = require("../modules/redis");
const roleIconCreditUtils = require("../modules/roleIconCreditUtils");
const githubContributions = require("../modules/githubContributions");
const { getBasicUserInfo } = require("../modules/redis");
const gameLoadBalancer = require("../modules/gameLoadBalancer");
const logger = require("../modules/logging")(".");
const fortunePoints = require("../modules/fortunePoints");
const errors = require("../lib/errors");
const skillRating = require("../modules/skillRating");
const blocks = require("../modules/blocks");
const banAppeals = require("../modules/banAppeals");
const plotArmor = require("../modules/plotArmor");
const {
  setSiteSetting,
  guestSignupsEnabled,
} = require("../modules/siteSettings");
const router = express.Router();

router.get("/groups", async function (req, res) {
  res.setHeader("Content-Type", "application/json");
  try {
    var visibleGroups = await models.Group.find({ visible: true }).select(
      "name rank badge badgeColor"
    );
    visibleGroups = visibleGroups.map((group) => group.toJSON());

    for (let group of visibleGroups) {
      group.members = await models.InGroup.find({ group: group._id })
        .select("user")
        .populate("user", "id name avatar -_id");
      group.members = group.members
        .map((member) => member.toJSON().user)
        .filter((member) => member !== null);

      for (let member of group.members)
        member.status = await redis.getUserStatus(member.id);

      if (group.rank == null) group.rank == Infinity;

      delete group._id;
    }

    res.send(visibleGroups);
  } catch (e) {
    logger.error(e);
    errors.serverError(res, "Could not load groups. Please refresh and try again.");
  }
});

router.get("/groupPerms", async function (req, res) {
  res.setHeader("Content-Type", "application/json");
  try {
    var userId = await routeUtils.verifyLoggedIn(req);
    var perm = "viewPerms";

    if (!(await routeUtils.verifyPermission(res, userId, perm))) return;

    var name = routeUtils.capitalizeWords(String(req.query.name));
    var group = await models.Group.findOne({ name: name }).select(
      "permissions"
    );

    if (!group) {
      errors.notFound(res, "Group does not exist.");
      return;
    }

    res.send(group.permissions);
  } catch (e) {
    logger.error(e);
    errors.serverError(res, "Could not load permissions. Please refresh and try again.");
  }
});

router.get("/userPerms", async function (req, res) {
  res.setHeader("Content-Type", "application/json");
  try {
    var userId = await routeUtils.verifyLoggedIn(req);
    var perm = "viewPerms";

    if (!(await routeUtils.verifyPermission(res, userId, perm))) return;

    var userIdToGet = String(req.query.userId);
    var permInfo = await redis.getUserPermissions(userIdToGet);

    if (permInfo.noUser) {
      errors.notFound(res, "User does not exist.");
      return;
    }

    res.send(Object.keys(permInfo.perms));
  } catch (e) {
    logger.error(e);
    errors.serverError(res, "Could not load permissions. Please refresh and try again.");
  }
});

router.post("/group", async function (req, res) {
  try {
    var userId = await routeUtils.verifyLoggedIn(req);
    var name = routeUtils.capitalizeWords(String(req.body.name));
    var rank = Number(req.body.rank);
    var badge = String(req.body.badge || "");
    var badgeColor = String(req.body.badgeColor || "");
    var perm = "createGroup";

    if (!(await routeUtils.verifyPermission(res, userId, perm, rank + 1)))
      return;

    var permissions = req.body.permissions || [];

    if (!name.match(/^([a-zA-Z]+)( [a-zA-Z]+)*$/)) {
      errors.badRequest(res, "Group names can only contain letters and spaces.");
      return;
    }

    if (!Array.isArray(permissions)) {
      errors.badRequest(res, "Bad permission format");
      return;
    }

    permissions = permissions.map((perm) => String(perm));

    for (let perm of permissions) {
      if (!constants.allPerms[perm]) {
        errors.badRequest(res, `"${perm}" is not a valid permission.`);
        return;
      }
    }

    var existingGroup = await models.Group.findOne({ name: name }).select(
      "_id"
    );

    if (existingGroup) {
      errors.conflict(res, "A group with this name already exists.");
      return;
    }

    var group = new models.Group({
      id: shortid.generate(),
      name,
      rank,
      badge,
      badgeColor,
      permissions,
    });
    await group.save();

    routeUtils.createModAction(userId, "Create Group", [
      name,
      String(rank),
      permissions.join(","),
    ]);
    res.sendStatus(200);
  } catch (e) {
    logger.error(e);
    errors.serverError(res, "Could not create group. Please try again.");
  }
});

router.post("/group/delete", async function (req, res) {
  try {
    var userId = await routeUtils.verifyLoggedIn(req);
    var name = routeUtils.capitalizeWords(String(req.body.name));
    var perm = "deleteGroup";

    var group = await models.Group.findOne({ name: name }).select("id rank");

    if (!group) {
      errors.notFound(res, "Group not found.");
      return;
    }

    if (!(await routeUtils.verifyPermission(res, userId, perm, group.rank + 1)))
      return;

    var members = await models.InGroup.find({ group: group._id })
      .select("user")
      .populate("user", "id");
    members = members.map((m) => m.user.id);

    await models.Group.deleteOne({ id: group.id }).exec();
    await models.InGroup.deleteMany({ group: group._id }).exec();

    for (let member of members) await redis.cacheUserPermissions(member);

    routeUtils.createModAction(userId, "Delete Group", [name]);
    res.sendStatus(200);
  } catch (e) {
    logger.error(e);
    errors.serverError(res, "Could not delete group. Please try again.");
  }
});

router.post("/groupPerms", async function (req, res) {
  try {
    var userId = await routeUtils.verifyLoggedIn(req);
    var groupName = routeUtils.capitalizeWords(String(req.body.groupName));
    var perm = "updateGroupPerms";

    var group = await models.Group.findOne({ name: groupName }).select("rank");

    if (!group) {
      errors.notFound(res, "Group does not exist.");
      return;
    }

    if (!(await routeUtils.verifyPermission(res, userId, perm, group.rank + 1)))
      return;

    var addPermissions = req.body.addPermissions || [];
    var removePermissions = req.body.removePermissions || [];

    if (!Array.isArray(addPermissions) || !Array.isArray(removePermissions)) {
      errors.badRequest(res, "Bad permission format");
      return;
    }

    addPermissions = addPermissions
      .map((perm) => String(perm))
      .filter((p) => p.length > 0);
    removePermissions = removePermissions
      .map((perm) => String(perm))
      .filter((p) => p.length > 0);

    var userPermissionInfo = await redis.getUserPermissions(userId);
    var userPermissions = userPermissionInfo.perms;
    var userRank = userPermissionInfo.rank;

    for (let perm of addPermissions.concat(removePermissions)) {
      if (
        userRank < Infinity &&
        (!userPermissions[perm] || constants.protectedPerms.indexOf(perm) != -1)
      ) {
        errors.forbidden(res, `You cannot grant the ${perm} permission.`);
        return;
      }

      if (!constants.allPerms[perm]) {
        errors.badRequest(res, `"${perm}" is not a valid permission.`);
        return;
      }
    }

    await models.Group.updateOne(
      { name: groupName },
      {
        $push: {
          permissions: {
            $each: addPermissions,
          },
        },
      }
    ).exec();

    await models.Group.updateOne(
      { name: groupName },
      {
        $pull: {
          permissions: {
            $in: removePermissions,
          },
        },
      }
    ).exec();
    await redis.cacheUserPermissions(userId);

    routeUtils.createModAction(userId, "Update Group Permissions", [
      groupName,
      addPermissions.join(","),
      removePermissions.join(","),
    ]);
    res.sendStatus(200);
  } catch (e) {
    logger.error(e);
    errors.serverError(res, "Could not update group permissions. Please try again.");
  }
});

function requiredGroupRank(groupName, groupRank) {
  return constants.ownerOnlyGroups.includes(groupName) ? Infinity : groupRank + 1;
}

router.post("/addToGroup", async function (req, res) {
  try {
    var userId = await routeUtils.verifyLoggedIn(req);
    var groupName = routeUtils.capitalizeWords(String(req.body.groupName));
    var userIdToAdd = String(req.body.userId);
    var perm = "giveGroup";

    var group = await models.Group.findOne({ name: groupName }).select("rank");

    if (!group) {
      errors.notFound(res, "Group does not exist.");
      return;
    }

    if (
      !(await routeUtils.verifyPermission(
        res,
        userId,
        perm,
        requiredGroupRank(groupName, group.rank)
      ))
    )
      return;

    var userToAdd = await models.User.findOne({
      id: userIdToAdd,
      deleted: false,
    }).select("_id");

    if (!userToAdd) {
      errors.notFound(res, "User does not exist.");
      return;
    }

    var inGroup = await models.InGroup.findOne({
      user: userToAdd._id,
      group: group._id,
    });

    if (inGroup) {
      errors.conflict(res, "User is already in this group.");
      return;
    }

    inGroup = new models.InGroup({
      user: userToAdd._id,
      group: group._id,
    });
    await inGroup.save();
    await redis.cacheUserInfo(userIdToAdd, true);
    await redis.cacheUserPermissions(userIdToAdd);

    routeUtils.createModAction(userId, "Add User to Group", [
      userIdToAdd,
      groupName,
    ]);
    res.sendStatus(200);
  } catch (e) {
    logger.error(e);
    errors.serverError(res, "Could not add user to group. Please try again.");
  }
});

router.post("/removeFromGroup", async function (req, res) {
  try {
    var userId = await routeUtils.verifyLoggedIn(req);
    var groupName = routeUtils.capitalizeWords(String(req.body.groupName));
    var userIdToRemove = String(req.body.userId);
    var perm = "giveGroup";

    var group = await models.Group.findOne({ name: groupName }).select("rank");

    if (!group) {
      errors.notFound(res, "Group does not exist.");
      return;
    }

    if (
      !(await routeUtils.verifyPermission(
        res,
        userId,
        perm,
        requiredGroupRank(groupName, group.rank)
      ))
    )
      return;

    var userToRemove = await models.User.findOne({
      id: userIdToRemove,
      deleted: false,
    }).select("_id");

    if (!userToRemove) {
      errors.notFound(res, "User does not exist.");
      return;
    }

    await models.InGroup.deleteOne({
      user: userToRemove._id,
      group: group._id,
    }).exec();
    if (groupName == "Developer")
      await devApiKeys.revokeKeys({ userId: userIdToRemove }, userId);
    await redis.cacheUserInfo(userIdToRemove, true);
    await redis.cacheUserPermissions(userIdToRemove);

    routeUtils.createModAction(userId, "Remove User from Group", [
      userIdToRemove,
      groupName,
    ]);
    res.sendStatus(200);
  } catch (e) {
    logger.error(e);
    errors.serverError(res, "Could not remove user from group. Please try again.");
  }
});

router.post("/assignCredit", async function (req, res) {
  try {
    var userId = await routeUtils.verifyLoggedIn(req);
    var userIdToCredit = String(req.body.userId);
    var contributorType = String(req.body.contributorType || "").trim();
    var perm = "changeUsersName";

    if (!(await routeUtils.verifyPermission(res, userId, perm))) return;

    const validTypes = ["code", "art", "music", "design"];
    if (!contributorType || !validTypes.includes(contributorType)) {
      errors.badRequest(
        res,
        `Invalid contributor type. Valid types: ${validTypes.join(", ")}`
      );
      return;
    }

    var userToUpdate = await models.User.findOne({
      id: userIdToCredit,
      deleted: false,
    });

    if (!userToUpdate) {
      errors.notFound(res, "User does not exist.");
      return;
    }

    // Toggle: if user already has this credit, remove it; otherwise add it
    const currentTypes = userToUpdate.contributorTypes || [];
    const hasType = currentTypes.includes(contributorType);
    if (hasType) {
      userToUpdate.contributorTypes = currentTypes.filter(
        (t) => t !== contributorType
      );
    } else {
      userToUpdate.contributorTypes = [...currentTypes, contributorType];
    }
    await userToUpdate.save();

    await redis.cacheUserInfo(userIdToCredit, true);

    routeUtils.createModAction(userId, "Manage Contributor Credit", [
      userIdToCredit,
      contributorType,
    ]);
    res.sendStatus(200);
  } catch (e) {
    logger.error(e);
    errors.serverError(res, "Could not update contributor credit. Please try again.");
  }
});

router.post("/roleIconCredit", async function (req, res) {
  try {
    var userId = await routeUtils.verifyLoggedIn(req);
    var userIdTarget = String(req.body.userId || "").trim();
    var roleInput = req.body.roleName ?? req.body.role;
    var styleInput = req.body.style ?? req.body.skin;
    var perm = "changeUsersName";

    if (!(await routeUtils.verifyPermission(res, userId, perm))) return;

    if (!userIdTarget) {
      res.status(400);
      res.send("User is required.");
      return;
    }

    const roleName = roleIconCreditUtils.canonicalRoleName(roleInput);
    if (!roleName) {
      res.status(400);
      res.send("Invalid or unknown Mafia role name.");
      return;
    }

    const skin = roleIconCreditUtils.normalizeSkinForRole(roleName, styleInput);
    if (!skin) {
      res.status(400);
      res.send(
        "Invalid style for this role. Use a skin that exists for the role (e.g. vivid), or check spelling."
      );
      return;
    }

    const key = roleIconCreditUtils.makeCreditKey(roleName, skin);

    var userToUpdate = await models.User.findOne({
      id: userIdTarget,
      deleted: false,
    });

    if (!userToUpdate) {
      errors.notFound(res, "User does not exist.");
      return;
    }

    const list = [...(userToUpdate.roleIconCredits || [])];
    const idx = list.findIndex((e) => {
      const i = String(e).lastIndexOf(":");
      if (i <= 0) return false;
      return (
        e.slice(0, i) === roleName &&
        e.slice(i + 1).toLowerCase() === skin
      );
    });

    let assigned;
    if (idx >= 0) {
      list.splice(idx, 1);
      assigned = false;
    } else {
      list.push(key);
      assigned = true;
    }

    list.sort((a, b) => String(a).localeCompare(String(b)));
    userToUpdate.roleIconCredits = list;
    await userToUpdate.save();

    await redis.cacheUserInfo(userIdTarget, true);

    routeUtils.createModAction(userId, "Manage Role Icon Credit", [
      userIdTarget,
      roleName,
      skin,
      assigned ? "assigned" : "revoked",
    ]);

    res.json({ assigned, roleIconCredits: list });
  } catch (e) {
    logger.error(e);
    errors.serverError(res, "Could not update role icon credit. Please try again.");
  }
});

// Ban/unban scope. "linked" (the default, also when the field is missing)
// applies the ban or unban to every account linked to the user by a shared IP
// or device fingerprint (routeUtils.getAltAccountIds), as it always has.
// "single" applies it to the chosen account only. Returns null for any other
// value.
const BAN_SCOPES = ["linked", "single"];
const BAN_SCOPE_LOG_LABELS = {
  linked: "All linked accounts",
  single: "This account only",
};

function parseBanScope(value) {
  if (value == null) return "linked";
  return typeof value === "string" && BAN_SCOPES.includes(value)
    ? value
    : null;
}

// The mod log text for a scope, e.g. "All linked accounts (3 accounts)",
// plus a Plot Armor note when armored linked accounts were skipped.
function banScopeLogLabel(scope, accountIds, armorSkipped = []) {
  const armorNote = plotArmor.plotArmorLogNote(armorSkipped);
  if (scope === "single") return BAN_SCOPE_LOG_LABELS.single;
  const count = accountIds.length;
  const label = `${BAN_SCOPE_LOG_LABELS.linked} (${count} account${
    count === 1 ? "" : "s"
  })`;
  return armorNote ? `${label}; ${armorNote}` : label;
}

const plotArmorWarning = plotArmor.plotArmorStartupWarning();
if (plotArmorWarning) logger.warn(plotArmorWarning);

// Unified ban endpoint
router.post("/ban", async (req, res) => {
  try {
    var userId = await routeUtils.verifyLoggedIn(req);
    var userIdToBan = String(req.body.userId);
    var lengthStr = String(req.body.length);
    var banType = String(req.body.banType);
    var perm = "ban";
    var banRank = await redis.getUserRank(userIdToBan);
    // Shown to the user on the ban page, so a site ban needs one.
    var reason = banAppeals.normalizeBanReason(req.body.reason);
    var scope = parseBanScope(req.body.scope);

    if (!scope) {
      errors.badRequest(
        res,
        "Invalid ban scope. Use 'single' (this account only) or 'linked' (all linked accounts)."
      );
      return;
    }

    if (req.body.reason != null && String(req.body.reason).trim() && !reason) {
      errors.badRequest(
        res,
        `The reason can be at most ${banAppeals.MAX_BAN_REASON_LENGTH} characters.`
      );
      return;
    }

    if (banType === "site" && !reason) {
      errors.badRequest(
        res,
        "A reason is required for a site ban. The user sees it on the ban page."
      );
      return;
    }

    if (banRank == null && banType !== "site") {
      errors.notFound(res, "User does not exist.");
      return;
    }

    if (banType === "site") {
      banRank = banRank || 0;
    }

    if (!(await routeUtils.verifyPermission(res, userId, perm, banRank + 1)))
      return;

    var length = routeUtils.parseTime(lengthStr);

    if (length == null) {
      errors.badRequest(
        res,
        "Invalid time string. Must have the format 'length unit', e.g. '1 hour'."
      );
      return;
    }

    if (length < 1000 * 60 * 60) {
      errors.badRequest(res, "Minimum ban time is 1 hour.");
      return;
    }

    const banExpires = new Date(Date.now() + length);

    // Whitelist of valid ban types to prevent prototype pollution
    const validBanTypes = [
      "forum",
      "chat",
      "game",
      "ranked",
      "competitive",
      "site",
    ];

    if (!validBanTypes.includes(banType)) {
      res.status(400);
      res.send("Invalid ban type.");
      return;
    }

    const banTypeLabels = {
      forum: "forum",
      chat: "chat",
      game: "game",
      ranked: "ranked",
      competitive: "competitive",
      site: "site",
    };

    const banPermissions = {
      forum: ["vote", "createThread", "postReply", "deleteOwnPost", "editPost"],
      chat: ["publicChat", "privateChat"],
      game: ["playGame"],
      ranked: ["playRanked", "playCompetitive"],
      competitive: ["playCompetitive"],
      site: ["signIn"],
    };

    const banDbTypes = {
      forum: "forum",
      chat: "chat",
      game: "game",
      ranked: "playRanked",
      competitive: "playCompetitive",
      site: "site",
    };

    // Get all alt account IDs (accounts sharing IPs or exact fingerprints).
    // With scope "single" only the chosen account is banned.
    const allAltAccountIds =
      scope === "single"
        ? [userIdToBan]
        : await routeUtils.getAltAccountIds(userIdToBan);

    // Get mod's rank to validate which alt accounts can be banned
    const modRank = await redis.getUserRank(userId);
    if (modRank == null) {
      errors.serverError(res, "Could not get moderator rank. Please try again.");
      return;
    }

    // Plot Armor (dev/QA): never ban an armored account just because it is
    // linked; the target itself is always kept.
    const armor = plotArmor.splitArmored(allAltAccountIds, userIdToBan);

    // Filter alt accounts to only include those the mod has permission to ban
    // (only ban accounts with same or lower rank)
    const altAccountIds = [];
    for (const altUserId of armor.kept) {
      const altRank = await redis.getUserRank(altUserId);
      // If alt account rank is null, treat it as 0 (lowest rank)
      const altRankValue = altRank == null ? 0 : altRank;
      // Only ban if mod rank >= alt account rank (same or lower rank)
      if (modRank >= altRankValue) {
        altAccountIds.push(altUserId);
      }
    }

    // Apply ban to filtered alt accounts only
    // Safe to use banType here since it's been validated against whitelist
    const banPromises = altAccountIds.map((altUserId) =>
      routeUtils.banUser(
        altUserId,
        length,
        banPermissions[banType],
        banDbTypes[banType],
        userId,
        reason,
        { scope }
      )
    );
    await Promise.all(banPromises);

    if (banType === "site") {
      await models.User.updateMany(
        { id: { $in: altAccountIds } },
        { $set: { banned: true } }
      ).exec();
      // Signed out, but a reload of an open tab shows the ban page.
      await banAppeals.signOutToBanPage(altAccountIds);
    }

    const warnings = [];
    try {
      await routeUtils.createNotification(
        {
          content: `You have received a violation. Your ${
            banTypeLabels[banType]
          } ban expires on ${banExpires.toLocaleString()}.${
            reason ? ` Reason: ${reason}` : ""
          }`,
          icon: "ban",
        },
        altAccountIds // Notify only banned alt accounts
      );
    } catch (e) {
      logger.error(e);
      warnings.push("notification");
    }

    const modActionNames = {
      forum: "Forum Ban",
      chat: "Chat Ban",
      game: "Game Ban",
      ranked: "Ranked Ban",
      competitive: "Competitive Ban",
      site: "Site Ban",
    };

    try {
      await routeUtils.createModAction(
        userId,
        modActionNames[banType],
        [
          userIdToBan,
          lengthStr,
          banScopeLogLabel(scope, altAccountIds, armor.skipped),
        ],
        reason
      );
    } catch (e) {
      logger.error(e);
      warnings.push("audit log");
    }
    if (warnings.length) {
      res.status(200).json({
        ok: true,
        warning: `The ban was applied, but ${warnings.join(" and ")} failed.`,
      });
    } else {
      res.sendStatus(200);
    }
  } catch (e) {
    logger.error(e);
    errors.serverError(res, "Could not ban user. Please try again.");
  }
});

router.post("/logout", async (req, res) => {
  try {
    var userId = await routeUtils.verifyLoggedIn(req);
    var userIdToActOn = String(req.body.userId);
    var perm = "forceSignOut";
    var rank = await redis.getUserRank(userIdToActOn);

    if (rank == null) {
      errors.notFound(res, "User does not exist.");
      return;
    }

    if (!(await routeUtils.verifyPermission(res, userId, perm, rank + 1)))
      return;

    await models.Session.deleteMany({
      "session.user.id": userIdToActOn,
    }).exec();

    routeUtils.createModAction(userId, "Force Sign Out", [userIdToActOn]);
    res.sendStatus(200);
  } catch (e) {
    logger.error(e);
    errors.serverError(res, "Could not sign user out. Please try again.");
  }
});

// Reset Birthday Limit: lets a user change their birthday once more.
router.post("/resetBirthdayLimit", async (req, res) => {
  try {
    var userId = await routeUtils.verifyLoggedIn(req);
    var userIdToActOn = String(req.body.userId);
    var perm = "resetBirthdayLimit";

    if (!(await routeUtils.verifyPermission(res, userId, perm))) return;

    const result = await models.User.updateOne(
      { id: userIdToActOn, deleted: false },
      { $set: { bdayChanged: false } }
    ).exec();

    if (!result.matchedCount && !result.n) {
      errors.notFound(res, "User does not exist.");
      return;
    }

    await redis.cacheUserInfo(userIdToActOn, true);
    await routeUtils.createModAction(userId, "Reset Birthday Limit", [
      userIdToActOn,
    ]);
    res.sendStatus(200);
  } catch (e) {
    logger.error(e);
    errors.serverError(res, "Could not reset birthday limit. Please try again.");
  }
});

//Clear Leave Penalty
router.post("/clearleavepenalty", async (req, res) => {
  try {
    var userId = await routeUtils.verifyLoggedIn(req);
    var userIdToActOn = String(req.body.userId);
    var perm = "unban";
    var rank = await redis.getUserRank(userIdToActOn);

    if (rank == null) {
      errors.notFound(res, "User does not exist.");
      return;
    }

    if (!(await routeUtils.verifyPermission(res, userId, perm, rank + 1)))
      return;

    await models.LeavePenalty.deleteMany({
      userId: userIdToActOn,
    }).exec();

    await redis.cacheUserPermissions(userIdToActOn);

    routeUtils.createModAction(userId, "Clear Leave Penalty", [userIdToActOn]);
    res.sendStatus(200);
  } catch (e) {
    logger.error(e);
    errors.serverError(res, "Could not remove leave penalty. Please try again.");
  }
});

// Ban-page appeals: admins vote; the appeal is decided at
// banAppeals.APPEAL_VOTES_REQUIRED votes for one side. Deciding never unbans;
// lifting the ban is a separate site /unban.
async function verifyAppealAdmin(req, res) {
  var userId = await routeUtils.verifyLoggedIn(req, true);
  if (!userId) {
    errors.unauthorized(res, "You must be signed in.");
    return null;
  }
  var userIdToActOn = String(req.body.userId || req.query.userId || "");
  var rank = await redis.getUserRank(userIdToActOn);

  if (rank == null) {
    errors.notFound(res, "User does not exist.");
    return null;
  }

  if (!(await routeUtils.verifyPermission(res, userId, "unban", rank + 1)))
    return null;

  // Appeals go to the admins (narrowed by BAN_APPEAL_VOTER_ALLOWLIST when it
  // is set), so only they vote on them.
  if (!(await banAppeals.getAdminIds()).includes(userId)) {
    errors.forbidden(res, "Only admins can vote on ban appeals.");
    return null;
  }

  return { userId, userIdToActOn };
}

// The public mod log never shows a ban appeal vote's justification.
function hideAppealVoteReason(action) {
  if (!action || !publicModLog.isReasonPrivate(action.name)) return action;
  const plain =
    typeof action.toJSON === "function" ? action.toJSON() : { ...action };
  delete plain.reason;
  return plain;
}

// The admins' Ban Appeals page. Only the admins who get appeals (Owner/Admin,
// narrowed by BAN_APPEAL_VOTER_ALLOWLIST) with the unban permission may use
// it; for one case they must also outrank the banned user, like the vote
// command.
async function verifyAppealPageAdmin(req, res) {
  var userId = await routeUtils.verifyLoggedIn(req, true);
  if (!userId) {
    errors.unauthorized(res, "You must be signed in.");
    return null;
  }
  if (!(await routeUtils.verifyPermission(res, userId, "unban"))) return null;
  if (!(await banAppeals.isAppealAdmin(userId))) {
    errors.forbidden(res, "Only admins can view ban appeals.");
    return null;
  }
  return userId;
}

async function verifyAppealCaseAdmin(req, res) {
  var userId = await verifyAppealPageAdmin(req, res);
  if (!userId) return null;
  var appeal = await models.SiteBanAppeal.findOne({
    id: String(req.params.appealId || ""),
  }).select("id userId");
  if (!appeal) {
    errors.notFound(res, "This appeal does not exist.");
    return null;
  }
  var rank = await redis.getUserRank(appeal.userId);
  if (
    !(await routeUtils.verifyPermission(
      res,
      userId,
      "unban",
      (rank == null ? 0 : rank) + 1
    ))
  )
    return null;
  return { userId, appeal };
}

// Whether to show the Ban Appeals tab. Never an error, so the client can ask
// for anyone.
router.get("/banAppeals/access", async (req, res) => {
  try {
    var userId = await routeUtils.verifyLoggedIn(req, true);
    var allowed =
      !!userId &&
      (await routeUtils.verifyPermission(userId, "unban")) &&
      (await banAppeals.isAppealAdmin(userId));
    res.send({ allowed: !!allowed });
  } catch (e) {
    logger.error(e);
    res.send({ allowed: false });
  }
});

router.get("/banAppeals", async (req, res) => {
  try {
    var userId = await verifyAppealPageAdmin(req, res);
    if (!userId) return;
    var filter = ["pending", "resolved", "all"].includes(req.query.filter)
      ? req.query.filter
      : "pending";
    res.send(
      await banAppeals.listAppealsForAdmins({ filter, viewerId: userId })
    );
  } catch (e) {
    logger.error(e);
    errors.serverError(res, "Could not load ban appeals. Please try again.");
  }
});

router.get("/banAppeals/:appealId", async (req, res) => {
  try {
    var ids = await verifyAppealCaseAdmin(req, res);
    if (!ids) return;
    res.send(
      await banAppeals.getAppealCaseForAdmins(ids.appeal.id, ids.userId)
    );
  } catch (e) {
    if (e instanceof banAppeals.AppealError) {
      res.status(e.status).send(e.message);
      return;
    }
    logger.error(e);
    errors.serverError(res, "Could not load the appeal. Please try again.");
  }
});

// Same vote model as /banAppeal/vote (and the DM / command path): one vote
// per admin, changeable while pending, with a required justification.
router.post("/banAppeals/:appealId/vote", async (req, res) => {
  try {
    var ids = await verifyAppealCaseAdmin(req, res);
    if (!ids) return;
    var vote = String(req.body.vote || "").toLowerCase();
    var result = await banAppeals.voteOnAppeal({
      modId: ids.userId,
      appealId: ids.appeal.id,
      vote,
      notes: req.body.justification,
    });
    await recordAppealVoteActions(ids.userId, ids.appeal.userId, result, vote);
    res.send(
      await banAppeals.getAppealCaseForAdmins(ids.appeal.id, ids.userId)
    );
  } catch (e) {
    if (e instanceof banAppeals.AppealError) {
      res.status(e.status).send(e.message);
      return;
    }
    logger.error(e);
    errors.serverError(res, "Could not record the vote. Please try again.");
  }
});

// No reason on the vote entry: the mod log is public and the justification
// is for the admins only. The outcome entry is stored as a system action so
// publishing it does not identify the decisive voter.
async function recordAppealVoteActions(modId, bannedUserId, result, vote) {
  await routeUtils.createModAction(modId, "Vote On Ban Appeal", [
    bannedUserId,
    result.appeal.id,
    vote,
  ]);
  if (result.decided)
    await routeUtils.createModAction(
      null,
      result.status === "accepted" ? "Accept Ban Appeal" : "Deny Ban Appeal",
      [bannedUserId, result.appeal.id]
    );
}

router.get("/banAppeal", async (req, res) => {
  try {
    var ids = await verifyAppealAdmin(req, res);
    if (!ids) return;
    res.send(await banAppeals.getAppealForAdmins(ids.userIdToActOn));
  } catch (e) {
    if (e instanceof banAppeals.AppealError) {
      res.status(e.status).send(e.message);
      return;
    }
    logger.error(e);
    errors.serverError(res, "Could not load the appeal. Please try again.");
  }
});

router.post("/banAppeal/vote", async (req, res) => {
  try {
    var ids = await verifyAppealAdmin(req, res);
    if (!ids) return;
    var vote = String(req.body.vote || "").toLowerCase();

    var result = await banAppeals.voteOnAppeal({
      modId: ids.userId,
      userId: ids.userIdToActOn,
      vote,
      notes: req.body.notes,
    });

    await recordAppealVoteActions(ids.userId, ids.userIdToActOn, result, vote);

    res.send({ status: result.status, tally: result.tally });
  } catch (e) {
    if (e instanceof banAppeals.AppealError) {
      res.status(e.status).send(e.message);
      return;
    }
    logger.error(e);
    errors.serverError(res, "Could not record the vote. Please try again.");
  }
});

// Unified unban endpoint
router.post("/unban", async (req, res) => {
  try {
    var userId = await routeUtils.verifyLoggedIn(req);
    var userIdToActOn = String(req.body.userId);
    var banType = String(req.body.banType);
    var perm = "unban";
    var scope = parseBanScope(req.body.scope);
    var rank = await redis.getUserRank(userIdToActOn);

    if (!scope) {
      errors.badRequest(
        res,
        "Invalid unban scope. Use 'single' (this account only) or 'linked' (all linked accounts)."
      );
      return;
    }

    if (rank == null) {
      errors.notFound(res, "User does not exist.");
      return;
    }

    if (!(await routeUtils.verifyPermission(res, userId, perm, rank + 1)))
      return;

    // Whitelist of valid ban types to prevent prototype pollution
    const validBanTypes = [
      "forum",
      "chat",
      "game",
      "ranked",
      "competitive",
      "site",
    ];

    if (!validBanTypes.includes(banType)) {
      res.status(400);
      res.send("Invalid ban type.");
      return;
    }

    const banDbTypes = {
      forum: "forum",
      chat: "chat",
      game: "game",
      ranked: "playRanked",
      competitive: "playCompetitive",
      site: "site",
    };

    // Plot Armor (dev/QA): a linked unban leaves armored accounts' own bans
    // alone; the target itself is always unbanned.
    const armor = plotArmor.splitArmored(
      scope === "single"
        ? [userIdToActOn]
        : await routeUtils.getAltAccountIds(userIdToActOn),
      userIdToActOn
    );
    const altAccountIds = armor.kept;

    await models.Ban.deleteMany({
      userId: { $in: altAccountIds },
      type: banDbTypes[banType],
      auto: false,
    }).exec();

    if (banType === "site") {
      await models.User.updateMany(
        { id: { $in: altAccountIds } },
        { $set: { banned: false } }
      ).exec();
    }

    for (const altUserId of altAccountIds) {
      await redis.cacheUserPermissions(altUserId);
    }

    const modActionNames = {
      forum: "Forum Unban",
      chat: "Chat Unban",
      game: "Game Unban",
      ranked: "Ranked Unban",
      competitive: "Competitive Unban",
      site: "Site Unban",
    };

    let auditLogged = true;
    try {
      await routeUtils.createModAction(userId, modActionNames[banType], [
        userIdToActOn,
        banScopeLogLabel(scope, altAccountIds, armor.skipped),
      ]);
    } catch (e) {
      logger.error(e);
      auditLogged = false;
    }
    if (auditLogged) res.sendStatus(200);
    else {
      res.status(200).json({
        ok: true,
        warning: "The unban was applied, but the audit log failed.",
      });
    }
  } catch (e) {
    logger.error(e);
    errors.serverError(res, "Could not unban user. Please try again.");
  }
});

router.get("/githubLinks", async (req, res) => {
  res.setHeader("Content-Type", "application/json");
  try {
    const userId = await routeUtils.verifyLoggedIn(req);
    if (!(await routeUtils.verifyPermission(res, userId, "approveGithubLinks"))) return;
    const status = githubContributions.statuses.includes(req.query.status) ? req.query.status : "pending";
    const users = await models.User.find({ "github.status": status, deleted: false })
      .select("id name avatar github -_id")
      .sort({ "github.requestedAt": 1 })
      .limit(100)
      .lean();
    res.send(users);
  } catch (e) {
    logger.error(e);
    errors.serverError(res, "Could not load GitHub links. Please try again.");
  }
});

router.post("/githubLinks", async (req, res) => {
  res.setHeader("Content-Type", "application/json");
  try {
    const userId = await routeUtils.verifyLoggedIn(req);
    if (!(await routeUtils.verifyPermission(res, userId, "approveGithubLinks"))) return;
    const userIdToActOn = String(req.body.userId || "").trim();
    const decision = String(req.body.decision || "");
    if (decision != "approved" && decision != "rejected") {
      errors.badRequest(res, "Decision must be approved or rejected.");
      return;
    }
    const target = await models.User.findOne({ id: userIdToActOn, deleted: false }).select("github").lean();
    if (!target || !target.github || !target.github.username) {
      errors.notFound(res, "That user has no GitHub username set.");
      return;
    }
    await models.User.updateOne(
      { id: userIdToActOn, "github.username": target.github.username },
      { $set: { "github.status": decision, "github.reviewedBy": userId, "github.reviewedAt": Date.now() } }
    );
    routeUtils.createModAction(userId, "Review GitHub Link", [userIdToActOn, target.github.username, decision]);
    res.sendStatus(200);
  } catch (e) {
    logger.error(e);
    errors.serverError(res, "Could not review GitHub link. Please try again.");
  }
});

router.post("/whitelist", async (req, res) => {
  try {
    var userId = await routeUtils.verifyLoggedIn(req);
    var userIdToActOn = String(req.body.userId || "").trim();
    var perm = "whitelist";

    if (!(await routeUtils.verifyPermission(res, userId, perm))) return;

    await models.Ban.deleteMany({
      userId: userIdToActOn,
      type: "ipFlag",
    }).exec();
    await models.User.updateOne(
      { id: userIdToActOn },
      { $set: { flagged: false } }
    ).exec();
    await redis.cacheUserPermissions(userIdToActOn);

    routeUtils.createModAction(userId, "Whitelist", [userIdToActOn]);
    res.sendStatus(200);
  } catch (e) {
    logger.error(e);
    errors.serverError(res, "Could not whitelist user. Please try again.");
  }
});

router.post("/givePerms", async (req, res) => {
  res.setHeader("Content-Type", "application/json");
  try {
    var userId = await routeUtils.verifyLoggedIn(req);
    var perm = "givePermissions";

    if (!(await routeUtils.verifyPermission(res, userId, perm))) return;

    var userIdToActOn = String(req.body.userId || "").trim();
    var permissionsInput = req.body.permissions;

    if (!userIdToActOn) {
      res.status(400);
      res.send("User is required.");
      return;
    }

    if (
      permissionsInput == null ||
      (typeof permissionsInput === "string" &&
        permissionsInput.trim().length === 0)
    ) {
      res.status(400);
      res.send("At least one permission is required.");
      return;
    }

    var permissionsList = [];

    if (Array.isArray(permissionsInput)) {
      permissionsList = permissionsInput
        .map((value) => String(value || "").trim())
        .filter((value) => value.length > 0);
    } else if (typeof permissionsInput === "string") {
      permissionsList = permissionsInput
        .split(",")
        .map((value) => value.trim())
        .filter((value) => value.length > 0);
    } else {
      res.status(400);
      res.send("Permissions must be a string or array.");
      return;
    }

    if (permissionsList.length === 0) {
      res.status(400);
      res.send("At least one permission is required.");
      return;
    }

    for (let permission of permissionsList) {
      if (!constants.allPerms[permission]) {
        res.status(400);
        res.send(`"${permission}" is not a valid permission.`);
        return;
      }
    }

    var userToActOn = await models.User.findOne({
      id: userIdToActOn,
      deleted: false,
    }).select("_id id");

    if (!userToActOn) {
      res.status(404);
      res.send("User does not exist.");
      return;
    }

    await models.User.updateOne(
      { _id: userToActOn._id },
      {
        $addToSet: {
          permissions: { $each: permissionsList },
        },
      }
    ).exec();

    await redis.cacheUserPermissions(userIdToActOn);
    await redis.cacheUserInfo(userIdToActOn, true);

    res.sendStatus(200);
  } catch (e) {
    logger.error(e);
    errors.serverError(res, "Could not give permissions. Please try again.");
  }
});

router.post("/blacklist", async (req, res) => {
  try {
    var userId = await routeUtils.verifyLoggedIn(req);
    var userIdToActOn = String(req.body.userId || "").trim();
    var perm = "whitelist";

    if (!(await routeUtils.verifyPermission(res, userId, perm))) return;

    await routeUtils.banUser(
      userIdToActOn,
      0,
      [
        "vote",
        "createThread",
        "postReply",
        "publicChat",
        "privateChat",
        "playGame",
        "editBio",
        "editPronouns",
        "changeName",
      ],
      "ipFlag"
    );
    await routeUtils.createNotification(
      {
        content: `Your IP address has been flagged as suspicious. Please message an admin or moderator in the chat panel to gain full access to the site. A list of moderators can be found by clicking on this message.`,
        icon: "flag",
        link: "/policy/moderation",
      },
      [userIdToActOn]
    );
    await redis.cacheUserInfo(userIdToActOn, true);
    await models.User.updateOne(
      { id: userIdToActOn },
      { $set: { flagged: true } }
    ).exec();
    await redis.cacheUserPermissions(userIdToActOn);

    routeUtils.createModAction(userId, "Blacklist", [userIdToActOn]);
    res.sendStatus(200);
  } catch (e) {
    logger.error(e);
    errors.serverError(res, "Could not blacklist user. Please try again.");
  }
});

router.get("/ips", async (req, res) => {
  res.setHeader("Content-Type", "application/json");
  try {
    var userId = await routeUtils.verifyLoggedIn(req);
    var userIdToActOn = String(req.query.userId);
    var perm = "viewIPs";

    if (!(await routeUtils.verifyPermission(res, userId, perm))) return;

    var user = await models.User.findOne({
      id: userIdToActOn /*, deleted: false*/,
    }).select("ip");

    if (!user) {
      errors.notFound(res, "User does not exist.");
      return;
    }
    res.send(user.ip || []);
  } catch (e) {
    logger.error(e);
    errors.serverError(res, "Could not load IPs. Please refresh and try again.");
  }
});

router.get("/alts", async (req, res) => {
  res.setHeader("Content-Type", "application/json");
  try {
    var userId = await routeUtils.verifyLoggedIn(req);
    var userIdToActOn = String(req.query.userId);
    var perm = "viewAlts";

    if (!(await routeUtils.verifyPermission(res, userId, perm))) return;

    var user = await models.User.findOne({
      id: userIdToActOn /*, deleted: false*/,
    }).select("id");

    if (!user) {
      errors.notFound(res, "User does not exist.");
      return;
    }

    const altAccountIds = await routeUtils.getAltAccountIds(userIdToActOn);
    var users = await models.User.find({ id: { $in: altAccountIds } }).select("id name -_id");

    res.send(users);
  } catch (e) {
    logger.error(e);
    errors.serverError(res, "Could not load alt accounts. Please refresh and try again.");
  }
});

router.get("/flagged", async (req, res) => {
  res.setHeader("Content-Type", "application/json");
  try {
    var userId = await routeUtils.verifyLoggedIn(req);
    var userIdToActOn = String(req.query.userId || "").trim();
    var perm = "viewFlagged";

    if (!(await routeUtils.verifyPermission(res, userId, perm))) return;

    var user = await models.User.findOne({
      id: userIdToActOn,
    }).select("flagged");

    if (!user) {
      errors.notFound(res, "User does not exist.");
      return;
    }

    var activeIpFlagBan = await models.Ban.findOne({
      userId: userIdToActOn,
      type: "ipFlag",
      $or: [{ expires: 0 }, { expires: { $gt: Date.now() } }],
    }).select("_id");

    res.send({ flagged: Boolean(user.flagged || activeIpFlagBan) });
  } catch (e) {
    logger.error(e);
    errors.serverError(res, "Could not load flagged status. Please refresh and try again.");
  }
});

router.get("/bans", async (req, res) => {
  res.setHeader("Content-Type", "application/json");
  try {
    var userId = await routeUtils.verifyLoggedIn(req);
    var userIdToActOn = String(req.query.userId || "").trim();
    var perm = "seeModPanel";

    if (!(await routeUtils.verifyPermission(res, userId, perm))) return;

    if (!userIdToActOn) {
      res.status(400);
      res.send("User ID is required.");
      return;
    }

    var user = await models.User.findOne({
      id: userIdToActOn,
    }).select("id");

    if (!user) {
      res.status(404);
      res.send("User does not exist.");
      return;
    }

    var activeBans = await models.Ban.find({
      userId: userIdToActOn,
      type: { $ne: "ipFlag" },
      $or: [{ expires: 0 }, { expires: { $gt: Date.now() } }],
    }).select("type expires -_id");

    var formattedBans = activeBans.map((ban) => ({
      type: ban.type,
      expires: ban.expires,
      permanent: ban.expires === 0,
    }));

    res.send(formattedBans);
  } catch (e) {
    logger.error(e);
    errors.serverError(res, "Could not load active bans. Please refresh and try again.");
  }
});

router.post("/clearSetupName", async (req, res) => {
  res.setHeader("Content-Type", "application/json");
  try {
    var userId = await routeUtils.verifyLoggedIn(req);
    var setupId = String(req.body.setupId);
    var perm = "clearSetupName";

    if (!(await routeUtils.verifyPermission(res, userId, perm))) return;

    await models.Setup.updateOne(
      { id: setupId },
      { $set: { name: `Setup ${setupId}` } }
    ).exec();

    routeUtils.createModAction(userId, "Clear Setup Name", [setupId]);
    res.sendStatus(200);
  } catch (e) {
    logger.error(e);
    errors.serverError(res, "Could not clear setup name. Please try again.");
  }
});

router.post("/clearSetupDescription", async (req, res) => {
  res.setHeader("Content-Type", "application/json");
  try {
    var userId = await routeUtils.verifyLoggedIn(req);
    var setupId = String(req.body.setupId);
    var perm = "clearSetupName";

    if (!(await routeUtils.verifyPermission(res, userId, perm))) return;

    await models.Setup.updateOne(
      { id: setupId },
      { $set: { description: "" } }
    ).exec();

    routeUtils.createModAction(userId, "Clear Setup Description", [setupId]);
    res.sendStatus(200);
  } catch (e) {
    logger.error(e);
    errors.serverError(res, "Could not clear setup description. Please try again.");
  }
});

router.post("/deleteStrategy", async (req, res) => {
  res.setHeader("Content-Type", "application/json");
  try {
    var userId = await routeUtils.verifyLoggedIn(req);
    var strategyId = String(req.body.strategyId || "").trim();
    var reason = String(req.body.reason || "").trim();
    var perm = "deleteStrategy";

    if (!(await routeUtils.verifyPermission(res, userId, perm))) return;

    if (!strategyId) {
      res.status(400);
      res.send("Strategy ID is required.");
      return;
    }

    var strategy = await models.Strategy.findOne({ id: strategyId }).select(
      "deleted"
    );

    if (!strategy) {
      res.status(404);
      res.send("Strategy not found.");
      return;
    }

    if (!strategy.deleted) {
      await models.Strategy.updateOne(
        { id: strategyId },
        { $set: { deleted: true } }
      ).exec();
    }

    const modArgs = [strategyId];
    if (reason) modArgs.push(reason);
    routeUtils.createModAction(userId, "Delete Strategy", modArgs);

    res.sendStatus(200);
  } catch (e) {
    logger.error(e);
    errors.serverError(res, "Could not delete strategy. Please try again.");
  }
});

// Unified route for clearing user content
// Block requests involving a user (as blocker or blocked), for staff review.
router.get("/blockRequests", async (req, res) => {
  res.setHeader("Content-Type", "application/json");
  try {
    const modId = await routeUtils.verifyLoggedIn(req);
    if (!(await routeUtils.verifyPermission(res, modId, "approveGameBlocks")))
      return;

    const userId = String(req.query.userId || "");
    const user = await models.User.findOne({ id: userId })
      .select("id name -_id")
      .lean();
    if (!user) {
      errors.notFound(res, "User not found.");
      return;
    }

    res.send({ user, requests: await blocks.requestsInvolving(userId) });
  } catch (e) {
    logger.error(e);
    errors.serverError(res, "Could not load block requests.");
  }
});

// Approving is the only action: from then on neither user can join a game
// the other hosts or is seated in. Only the blocker can undo it, by
// unblocking.
router.post("/blockRequests/approve", async (req, res) => {
  res.setHeader("Content-Type", "application/json");
  try {
    const modId = await routeUtils.verifyLoggedIn(req);
    if (!(await routeUtils.verifyPermission(res, modId, "approveGameBlocks")))
      return;

    const result = await blocks.approveRequest(
      String(req.body.requestId || ""),
      modId
    );
    if (result.error) {
      res.status(result.status);
      res.send(result.error);
      return;
    }

    await routeUtils.createModAction(modId, "Approve Game Block", [
      result.request.blockerId,
      result.request.blockedId,
    ]);
    res.send({ request: result.request });
  } catch (e) {
    logger.error(e);
    errors.serverError(res, "Could not approve the block request.");
  }
});

router.post("/clearUserContent", async (req, res) => {
  res.setHeader("Content-Type", "application/json");
  try {
    var userId = await routeUtils.verifyLoggedIn(req);
    var userIdToClear = String(req.body.userId);
    var contentType = String(req.body.contentType);
    var perm = "clearUserContent";

    if (!(await routeUtils.verifyPermission(res, userId, perm))) return;

    var user = await models.User.findOne({ id: userIdToClear }).select("_id");

    if (!user) {
      errors.notFound(res, "User not found.");
      return;
    }

    let modActionName = "";
    let updateQuery = {};
    let additionalOperations = [];

    switch (contentType) {
      case "avatar":
        updateQuery = { $set: { avatar: false } };
        modActionName = "Clear Avatar";
        break;

      case "bio":
        updateQuery = { $set: { bio: "" } };
        modActionName = "Clear Bio";
        break;

      case "customEmotes":
        updateQuery = { $set: { customEmotes: [] } };
        modActionName = "Clear Custom Emotes";
        additionalOperations.push(
          models.CustomEmote.updateMany(
            { creator: user._id },
            { $set: { deleted: true } }
          ).exec()
        );
        break;

      case "customStickers":
        updateQuery = { $set: { customStickers: [] } };
        modActionName = "Clear Custom Stickers";
        additionalOperations.push(
          models.CustomSticker.updateMany(
            { creator: user._id },
            { $set: { deleted: true } }
          ).exec()
        );
        break;

      case "name":
        // Get current user to record previous name
        const currentUserForClear = await models.User.findOne({
          id: userIdToClear,
        }).select("name");
        const oldNameForClear = currentUserForClear
          ? currentUserForClear.name
          : null;
        const newGeneratedName = routeUtils
          .nameGen()
          .slice(0, constants.maxUserNameLength);

        updateQuery = {
          $set: {
            name: newGeneratedName,
          },
        };

        // Add previous name to history if it exists and is different
        if (oldNameForClear && oldNameForClear !== newGeneratedName) {
          updateQuery.$push = {
            previousNames: {
              name: oldNameForClear,
              changedAt: Date.now(),
            },
          };
        }

        modActionName = "Clear Name";
        break;

      case "vanityUrl":
        updateQuery = { $unset: { "settings.vanityUrl": "" } };
        modActionName = "Clear Vanity URL";
        // Store the current vanity URL before deleting it
        const vanityUrlToDelete = await models.VanityUrl.findOne({
          userId: userIdToClear,
        }).select("url -_id");
        if (vanityUrlToDelete) {
          // Cache the deleted vanity URL -> user ID mapping for 7 days
          // This allows old links to still work temporarily
          await redis.cacheDeletedVanityUrl(
            vanityUrlToDelete.url,
            userIdToClear
          );
        }
        additionalOperations.push(
          models.VanityUrl.deleteMany({ userId: userIdToClear }).exec()
        );
        break;

      case "video":
        updateQuery = { $unset: { "settings.youtube": "" } };
        modActionName = "Clear Video";
        break;

      case "pronouns":
        updateQuery = { $set: { pronouns: "" } };
        modActionName = "Clear Pronouns";
        break;

      case "donorBio":
        updateQuery = { $set: { donorBio: "" } };
        modActionName = "Clear Donor Bio";
        break;

      case "accountDisplay":
        updateQuery = {};
        modActionName = "Clear Account Display";
        break;

      case "profileBackground":
        updateQuery = { $set: { profileBackground: false } };
        modActionName = "Clear Profile Background";
        // Delete the profile background file if it exists
        const profileBackgroundPath = `${process.env.UPLOAD_PATH}/${userIdToClear}_profileBackground.webp`;
        if (fs.existsSync(profileBackgroundPath)) {
          additionalOperations.push(
            new Promise((resolve, reject) => {
              fs.unlink(profileBackgroundPath, (err) => {
                if (err) reject(err);
                else resolve();
              });
            })
          );
        }
        break;

      case "deathSound":
        // Same effect as the user clicking Remove on their death sound
        updateQuery = {
          $set: {
            deathSound: false,
            deathSoundExt: "ogg",
          },
        };
        modActionName = "Clear Death Sound";
        {
          const uploadPath = process.env.UPLOAD_PATH;
          const exts =
            constants.deathSoundAllowedExts || ["mp3", "ogg", "wav", "webm"];
          for (const ext of exts) {
            const deathSoundPath = `${uploadPath}/${userIdToClear}_deathSound.${ext}`;
            if (fs.existsSync(deathSoundPath)) {
              additionalOperations.push(
                new Promise((resolve, reject) => {
                  fs.unlink(deathSoundPath, (err) => {
                    if (err) reject(err);
                    else resolve();
                  });
                })
              );
            }
          }
        }
        break;

      case "all":
        updateQuery = {
          $set: {
            name: routeUtils.nameGen().slice(0, constants.maxUserNameLength),
            avatar: false,
            bio: "",
            donorBio: "",
            customEmotes: [],
            customStickers: [],
            profileBackground: false,
            deathSound: false,
            deathSoundExt: "ogg",
          },
        };
        modActionName = "Clear All User Content";
        // Delete the profile background file if it exists when clearing all
        const profileBackgroundPathAll = `${process.env.UPLOAD_PATH}/${userIdToClear}_profileBackground.webp`;
        if (fs.existsSync(profileBackgroundPathAll)) {
          additionalOperations.push(
            new Promise((resolve, reject) => {
              fs.unlink(profileBackgroundPathAll, (err) => {
                if (err) reject(err);
                else resolve();
              });
            })
          );
        }
        {
          const uploadPathAll = process.env.UPLOAD_PATH;
          const deathExts =
            constants.deathSoundAllowedExts || ["mp3", "ogg", "wav", "webm"];
          for (const ext of deathExts) {
            const deathSoundPathAll = `${uploadPathAll}/${userIdToClear}_deathSound.${ext}`;
            if (fs.existsSync(deathSoundPathAll)) {
              additionalOperations.push(
                new Promise((resolve, reject) => {
                  fs.unlink(deathSoundPathAll, (err) => {
                    if (err) reject(err);
                    else resolve();
                  });
                })
              );
            }
          }
        }
        additionalOperations.push(
          models.CustomEmote.updateMany(
            { creator: user._id },
            { $set: { deleted: true } }
          ).exec(),
          models.CustomSticker.updateMany(
            { creator: user._id },
            { $set: { deleted: true } }
          ).exec(),
          models.Setup.updateMany(
            { creator: user._id },
            { $set: { name: "Unnamed setup" } }
          ).exec(),
          models.ForumThread.updateMany(
            { author: user._id },
            { $set: { deleted: true } }
          ).exec(),
          models.ForumReply.updateMany(
            { author: user._id },
            { $set: { deleted: true } }
          ).exec(),
          models.Comment.updateMany(
            { author: user._id },
            { $set: { deleted: true } }
          ).exec(),
          models.ChatMessage.deleteMany({ senderId: userIdToClear }).exec()
        );
        break;

      default:
        res.status(400);
        res.send("Invalid content type.");
        return;
    }

    // Execute the main update query
    if (Object.keys(updateQuery).length > 0) {
      await models.User.updateOne({ id: userIdToClear }, updateQuery).exec();
    }

    // Execute any additional operations
    await Promise.all(additionalOperations);

    await redis.cacheUserInfo(userIdToClear, true);

    routeUtils.createModAction(userId, modActionName, [userIdToClear]);
    res.sendStatus(200);
  } catch (e) {
    logger.error(e);
    errors.serverError(res, "Could not clear user content. Please try again.");
  }
});

router.post("/clearFamilyContent", async (req, res) => {
  res.setHeader("Content-Type", "application/json");
  try {
    var userId = await routeUtils.verifyLoggedIn(req);
    var familyId = String(req.body.familyId);
    var perm = "clearFamilyContent";

    if (!(await routeUtils.verifyPermission(res, userId, perm))) return;

    var family = await models.Family.findOne({ id: familyId }).populate(
      "leader",
      "id name"
    );

    if (!family) {
      errors.notFound(res, "Family not found.");
      return;
    }

    // Get leader name for default family name
    var leaderName = family.leader ? family.leader.name : "Unknown";
    var defaultName = `${leaderName}'s Family`;

    // Delete avatar file if it exists
    const avatarPath = `${process.env.UPLOAD_PATH}/${familyId}_family_avatar.webp`;
    if (fs.existsSync(avatarPath)) {
      fs.unlinkSync(avatarPath);
    }
    const avatarStaticPath = `${process.env.UPLOAD_PATH}/${familyId}_family_avatar_static.webp`;
    if (fs.existsSync(avatarStaticPath)) {
      fs.unlinkSync(avatarStaticPath);
    }

    // Delete background file if it exists
    const backgroundPath = `${process.env.UPLOAD_PATH}/${familyId}_familyBackground.webp`;
    if (fs.existsSync(backgroundPath)) {
      fs.unlinkSync(backgroundPath);
    }

    // Update family: clear name, bio, and avatar
    await models.Family.updateOne(
      { id: familyId },
      {
        $set: {
          name: defaultName,
          bio: "",
          avatar: false,
          background: false,
        },
      }
    );

    routeUtils.createModAction(userId, "Clear Family Content", [familyId]);
    res.sendStatus(200);
  } catch (e) {
    logger.error(e);
    errors.serverError(res, "Could not clear family content. Please try again.");
  }
});

router.post("/restoreDeletedUser", async (req, res) => {
  res.setHeader("Content-Type", "application/json");
  try {
    const requesterId = await routeUtils.verifyLoggedIn(req);

    if (!(await routeUtils.verifyPermission(res, requesterId, null, Infinity)))
      return;

    const rawEmail = String(req.body.email || "").trim();

    if (!rawEmail) {
      res.status(400);
      res.send("Email is required.");
      return;
    }

    const emailPattern = new RegExp(
      `^${rawEmail.replace(/[.*+?^${}()|[\\]\\\\]/g, "\\$&")}$`,
      "i"
    );

    const existingActiveUser = await models.User.findOne({
      email: { $elemMatch: { $regex: emailPattern } },
      deleted: false,
    })
      .select("id")
      .lean();

    if (existingActiveUser) {
      res.status(409);
      res.send("A non-deleted account already exists for this email.");
      return;
    }

    const userDoc = await models.User.findOne({
      email: { $elemMatch: { $regex: emailPattern } },
      deleted: true,
    });

    if (!userDoc) {
      res.status(404);
      res.send("No deleted account found for that email.");
      return;
    }

    if (userDoc.deleted === false) {
      res.status(409);
      res.send("Account is already active.");
      return;
    }

    let firebaseUser = null;
    let temporaryPassword = null;
    let passwordResetLink = null;

    try {
      firebaseUser = await fbAdmin.auth().getUserByEmail(rawEmail);
      if (firebaseUser.disabled) {
        firebaseUser = await fbAdmin
          .auth()
          .updateUser(firebaseUser.uid, { disabled: false });
      }
    } catch (err) {
      if (err.code === "auth/user-not-found") {
        temporaryPassword = crypto
          .randomBytes(18)
          .toString("base64")
          .replace(/[^a-zA-Z0-9]/g, "")
          .slice(0, 24);

        firebaseUser = await fbAdmin.auth().createUser({
          email: rawEmail,
          password: temporaryPassword,
          emailVerified: true,
          disabled: false,
        });

        try {
          passwordResetLink = await fbAdmin
            .auth()
            .generatePasswordResetLink(rawEmail);
        } catch (linkErr) {
          logger.warn(
            `Unable to generate password reset link for ${rawEmail}: ${linkErr}`
          );
        }
      } else {
        throw err;
      }
    }

    if (!firebaseUser) {
      errors.serverError(res, "Unable to provision Firebase account. Please try again.");
      return;
    }

    const defaultBio =
      "Click to edit your bio (ex. age, gender, location, interests, experience playing mafia)";
    const defaultItemsOwned = {
      customProfile: 0,
      avatarShape: 0,
      iconFilter: 0,
      customPrimaryColor: 0,
      nameChange: 1,
      emotes: 0,
      threeCharName: 0,
      twoCharName: 0,
      oneCharName: 0,
      textColors: 0,
      deathMessageEnabled: 0,
      deathMessageChange: 0,
      anonymousDeck: 0,
      customEmotes: 0,
      customEmotesExtra: 0,
      archivedGames: 0,
      archivedGamesMax: 0,
      vanityUrl: 0,
    };

    userDoc.deleted = false;
    userDoc.fbUid = firebaseUser.uid;
    userDoc.lastActive = Date.now();
    userDoc.bio = userDoc.bio || defaultBio;
    userDoc.pronouns = userDoc.pronouns || "";
    if (!Array.isArray(userDoc.email) || userDoc.email.length === 0) {
      userDoc.email = [rawEmail.toLowerCase()];
    } else if (
      !userDoc.email.some((value) => emailPattern.test(String(value || "")))
    ) {
      userDoc.email.push(rawEmail.toLowerCase());
    }
    userDoc.avatar = false;
    userDoc.banner = false;
    userDoc.settings = userDoc.settings || {};
    userDoc.permissions = userDoc.permissions || [];
    userDoc.rank = userDoc.rank || 0;
    userDoc.numFriends = userDoc.numFriends || 0;
    userDoc.coins = userDoc.coins || 0;
    userDoc.points = userDoc.points || 0;
    userDoc.pointsNegative = userDoc.pointsNegative || 0;
    userDoc.itemsOwned = {
      ...defaultItemsOwned,
      ...(userDoc.itemsOwned || {}),
    };
    userDoc.stats = userDoc.stats || {};
    userDoc.achievements = userDoc.achievements || [];
    userDoc.dailyChallenges = userDoc.dailyChallenges || [];
    userDoc.dailyChallengesCompleted = userDoc.dailyChallengesCompleted || 0;
    userDoc.globalNotifs = userDoc.globalNotifs || [];
    userDoc.games = userDoc.games || [];
    userDoc.setups = userDoc.setups || [];
    userDoc.favSetups = userDoc.favSetups || [];
    userDoc.blockedUsers = userDoc.blockedUsers || [];

    await userDoc.save();

    const rankedPlayerGroup = await models.Group.findOne({
      name: "Ranked Player",
    })
      .select("_id")
      .lean();

    if (rankedPlayerGroup) {
      await models.InGroup.updateOne(
        { user: userDoc._id, group: rankedPlayerGroup._id },
        { user: userDoc._id, group: rankedPlayerGroup._id },
        { upsert: true }
      ).exec();
    }

    await models.Ban.deleteMany({ userId: userDoc.id }).exec();

    await redis.deleteUserInfo(userDoc.id);
    await redis.cacheUserPermissions(userDoc.id);
    await redis.cacheUserInfo(userDoc.id, true);

    res.send({
      message: "User restored.",
      userId: userDoc.id,
      fbUid: firebaseUser.uid,
      temporaryPassword,
      passwordResetLink,
    });
  } catch (e) {
    logger.error(e);
    errors.serverError(res, "Could not restore deleted user. Please try again.");
  }
});

router.post("/awardTrophy", async (req, res) => {
  res.setHeader("Content-Type", "application/json");
  try {
    var userId = await routeUtils.verifyLoggedIn(req);
    var perm = "awardTrophy";

    if (!(await routeUtils.verifyPermission(res, userId, perm))) return;

    var userIdToAward = String(req.body.userId || "").trim();
    var trophyName = String(req.body.name || "").trim();
    var trophyType = String(req.body.type || trophyData.defaultTrophyType)
      .trim()
      .toLowerCase();

    if (!userIdToAward) {
      res.status(400);
      res.send("User is required.");
      return;
    }

    if (!trophyName) {
      res.status(400);
      res.send("Trophy name is required.");
      return;
    }

    if (trophyName.length > constants.maxTrophyNameLength) {
      res.status(400);
      res.send(
        `Trophy name must be ${constants.maxTrophyNameLength} characters or fewer.`
      );
      return;
    }

    if (!trophyData.trophyTypes.includes(trophyType)) {
      res.status(400);
      res.send(
        `Invalid trophy type. Must be one of: ${trophyData.trophyTypes.join(
          ", "
        )}`
      );
      return;
    }

    const userToAward = await models.User.findOne({
      id: userIdToAward,
      deleted: false,
    }).select("_id id name");

    if (!userToAward) {
      res.status(404);
      res.send("User does not exist.");
      return;
    }

    const trophy = new models.Trophy({
      id: shortid.generate(),
      name: trophyName,
      ownerId: userIdToAward,
      owner: userToAward._id,
      type: trophyType,
      createdBy: userId,
    });
    await trophy.save();

    await routeUtils.createNotification(
      {
        content: `You have been awarded the "${trophyName}" trophy!`,
        icon: "fas fa-trophy",
        link: `/user/${userIdToAward}`,
      },
      [userIdToAward]
    );

    routeUtils.createModAction(userId, "Award Trophy", [
      userIdToAward,
      trophyName,
    ]);

    res.send({
      id: trophy.id,
      name: trophy.name,
      ownerId: trophy.ownerId,
      type: trophy.type,
      createdAt: trophy.createdAt,
    });
  } catch (e) {
    logger.error(e);
    errors.serverError(res, "Could not award trophy. Please try again.");
  }
});

router.post("/awardStamp", async (req, res) => {
  res.setHeader("Content-Type", "application/json");
  try {
    var userId = await routeUtils.verifyLoggedIn(req);
    var perm = "awardStamp";

    if (!(await routeUtils.verifyPermission(res, userId, perm))) return;

    var userIdToAward = String(req.body.userId || "").trim();
    var gameType = String(req.body.gameType || "").trim();
    var role = String(req.body.role || "").trim();
    var quantity = parseInt(req.body.quantity, 10);
    if (!Number.isFinite(quantity) || quantity < 1) quantity = 1;
    if (quantity > 100) quantity = 100;

    if (!userIdToAward) {
      res.status(400);
      res.send("User is required.");
      return;
    }

    if (!gameType) {
      res.status(400);
      res.send("Game type is required.");
      return;
    }

    if (!role) {
      res.status(400);
      res.send("Role is required.");
      return;
    }

    const roleInfo = roleData?.[gameType]?.[role];
    if (!roleInfo) {
      res.status(400);
      res.send(`Unknown role "${role}" for game type "${gameType}".`);
      return;
    }
    if (roleInfo.alignment === "Event") {
      res.status(400);
      res.send("Stamps cannot be awarded for events.");
      return;
    }

    const userToAward = await models.User.findOne({
      id: userIdToAward,
      deleted: false,
    }).select("_id id name");

    if (!userToAward) {
      res.status(404);
      res.send("User does not exist.");
      return;
    }

    const now = Date.now();
    const stamps = [];
    for (let i = 0; i < quantity; i++) {
      stamps.push({
        user: userToAward._id,
        userId: userIdToAward,
        gameId: `admin-${shortid.generate()}`,
        gameType,
        role,
        hidden: false,
        createdAt: now + i,
      });
    }
    await models.Stamp.insertMany(stamps);

    await routeUtils.createNotification(
      {
        content: `You have been awarded ${quantity} ${gameType} ${role} stamp${quantity === 1 ? "" : "s"}!`,
        icon: "fas fa-stamp",
        link: `/user/${userIdToAward}`,
      },
      [userIdToAward]
    );

    routeUtils.createModAction(userId, "Award Stamp", [
      userIdToAward,
      `${gameType}:${role} x${quantity}`,
    ]);

    res.send({
      userId: userIdToAward,
      gameType,
      role,
      quantity,
    });
  } catch (e) {
    logger.error(e);
    errors.serverError(res, "Could not award stamp. Please try again.");
  }
});

router.post("/revokeTrophy", async (req, res) => {
  res.setHeader("Content-Type", "application/json");
  try {
    var userId = await routeUtils.verifyLoggedIn(req);
    var perm = "awardTrophy"; // Use same permission as awarding

    if (!(await routeUtils.verifyPermission(res, userId, perm))) return;

    var trophyId = String(req.body.trophyId || "").trim();

    if (!trophyId) {
      res.status(400);
      res.send("Trophy ID is required.");
      return;
    }

    const trophy = await models.Trophy.findOne({
      id: trophyId,
      revoked: { $ne: true },
    });

    if (!trophy) {
      res.status(404);
      res.send("Trophy not found or already revoked.");
      return;
    }

    await models.Trophy.updateOne(
      { id: trophyId },
      {
        $set: {
          revoked: true,
          revokedAt: new Date(),
          revokedBy: userId,
        },
      }
    );

    await routeUtils.createNotification(
      {
        content: `Your "${trophy.name}" trophy has been revoked.`,
        icon: "fas fa-trophy",
        link: `/user/${trophy.ownerId}`,
      },
      [trophy.ownerId]
    );

    routeUtils.createModAction(userId, "Revoke Trophy", [
      trophy.ownerId,
      trophy.name,
      trophyId,
    ]);

    res.send({
      id: trophy.id,
      name: trophy.name,
      ownerId: trophy.ownerId,
      revoked: true,
      revokedAt: new Date(),
    });
  } catch (e) {
    logger.error(e);
    errors.serverError(res, "Could not revoke trophy. Please try again.");
  }
});

router.post("/breakGame", async (req, res) => {
  try {
    var userId = await routeUtils.verifyLoggedIn(req);
    var gameToClear = String(req.body.gameId);
    var perm = "breakGame";

    if (!(await routeUtils.verifyPermission(res, userId, perm))) return;

    await redis.breakGame(gameToClear);

    routeUtils.createModAction(userId, "Break Game", [gameToClear]);
    res.sendStatus(200);
  } catch (e) {
    logger.error(e);
    errors.serverError(res, "Could not break game. Please try again.");
  }
});

router.post("/purgeGame", async (req, res) => {
  try {
    var userId = await routeUtils.verifyLoggedIn(req);
    var gameId = String(req.body.gameId);
    var perm = "purgeGame";

    if (!(await routeUtils.verifyPermission(res, userId, perm))) return;

    var game = await models.Game.findOne({ id: gameId })
      .select("_id id players")
      .exec();

    if (!game) {
      res.status(404);
      res.send("Game not found.");
      return;
    }

    // Same as expireGames in periodic.js: remove from users' games, then delete
    for (let player of game.players) {
      await models.User.updateOne(
        { id: player },
        { $pull: { games: game._id } }
      ).exec();
    }

    await models.ArchivedGame.deleteMany({ game: game._id }).exec();
    await models.Game.deleteOne({ _id: game._id }).exec();

    await routeUtils.createModAction(userId, "Purge Game", [gameId]);
    res.send("Game purged from database.");
  } catch (e) {
    logger.error(e);
    errors.serverError(res, "Could not purge game: " + e.message);
  }
});

router.post("/kick", async (req, res) => {
  try {
    var userId = await routeUtils.verifyLoggedIn(req);
    var userIdToKick = String(req.body.userId);
    var perm = "kick";

    if (!(await routeUtils.verifyPermission(res, userId, perm))) return;

    try {
      await gameLoadBalancer.leaveGame(userIdToKick);
    } catch (e) {
      await redis.leaveGame(userIdToKick);
    }
    gameLoadBalancer.kickSpectator(userIdToKick);

    routeUtils.createModAction(userId, "Kick Player", [userIdToKick]);
    res.sendStatus(200);
  } catch (e) {
    logger.error(e);
    errors.serverError(res, "Could not kick user. Please try again.");
  }
});

// Limited to staff who can administer site-wide device evidence.
router.get("/fingerprintDiagnostics", async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  try {
    const modId = await routeUtils.verifyLoggedIn(req, true);
    if (!modId) return res.sendStatus(401);
    if (!(await routeUtils.verifyPermission(res, modId, "clearAllIPs"))) return;
    const { userId, components } = req.query;
    if (typeof userId !== "string" || !/^[A-Za-z0-9_-]{1,64}$/.test(userId)) {
      return res.sendStatus(400);
    }
    // Token-authenticated external API callers cannot retrieve device records.
    if (req.devApi) return res.sendStatus(403);
    const includeComponents = components === "true";
    // Records are kept forever (no expiry filter).
    const rows = await models.FingerprintDiagnostic.find({ userId })
      .select(`-_id +checks +ip${includeComponents ? " +components" : ""}`)
      .sort({ at: -1 }).lean();
    res.json(rows);
  } catch (_) {
    errors.serverError(res, "Could not read fingerprint diagnostics.");
  }
});

router.post("/clearAllIPs", async (req, res) => {
  try {
    var userId = await routeUtils.verifyLoggedIn(req);
    var perm = "clearAllIPs";

    if (!(await routeUtils.verifyPermission(res, userId, perm))) return;

    await clearAllLinkEvidence();

    res.sendStatus(200);
  } catch (e) {
    logger.error(e);
    errors.serverError(res, "Could not clear IPs. Please try again.");
  }
});

// Admin switch: temporarily stop new guest sessions. Existing guest sessions
// keep playing. Requires the manageGuestSignups permission (Admin+).
router.get("/guestSignups", async (req, res) => {
  res.setHeader("Content-Type", "application/json");
  try {
    const userId = await routeUtils.verifyLoggedIn(req, true);
    if (!userId) return res.sendStatus(401);
    if (!(await routeUtils.verifyPermission(res, userId, "manageGuestSignups"))) return;
    res.send({ enabled: await guestSignupsEnabled() });
  } catch (e) {
    logger.error(e);
    errors.serverError(res, "Could not load the guest sign-up setting.");
  }
});

router.post("/guestSignups", async (req, res) => {
  res.setHeader("Content-Type", "application/json");
  try {
    const userId = await routeUtils.verifyLoggedIn(req);
    if (!(await routeUtils.verifyPermission(res, userId, "manageGuestSignups"))) return;
    const enabled = Boolean(req.body.enabled);
    await setSiteSetting("guestSignups", enabled, userId);
    await routeUtils.createModAction(userId, "Set Guest Signups", [
      enabled ? "enabled" : "disabled",
    ]);
    res.send({ enabled });
  } catch (e) {
    logger.error(e);
    errors.serverError(res, "Could not update the guest sign-up setting.");
  }
});

// Permanently separates a pair without deleting IP/device evidence or diagnostic
// history. Future shared evidence cannot link them again (Link Accounts reverses it).
router.post("/unlinkAccounts", async (req, res) => {
  res.setHeader("Content-Type", "application/json");
  try {
    var modId = await routeUtils.verifyLoggedIn(req);
    var perm = "viewAlts";

    if (!(await routeUtils.verifyPermission(res, modId, perm))) return;

    var userId1 = String(req.body.userId1 || "").trim();
    var userId2 = String(req.body.userId2 || "").trim();

    if (!userId1 || !userId2) {
      res.status(400);
      res.send("Both users are required.");
      return;
    }

    if (userId1 === userId2) {
      res.status(400);
      res.send("Users must be different.");
      return;
    }

    const users = await models.User.countDocuments({
      id: { $in: [userId1, userId2] },
      deleted: false,
    });
    // Soft deletion must not strand a manual pair.
    const separated = users === 2
      ? await separateAccounts(userId1, userId2, modId)
      : null;
    const unlinked = await removeAccountLink(userId1, userId2);
    if (!separated && !unlinked) {
      res.status(404);
      res.send("One or both users do not exist.");
      return;
    }
    // Even when one side is soft-deleted, a
    // successful manual unlink must stay permanent once the account returns.
    await recordAccountUnlink(userId1, userId2, modId);

    await routeUtils.createModAction(modId, "Unlink Accounts", [userId1, userId2]);
    res.send({
      // Retain zero counts for cached clients; unlinking never removes evidence.
      removedIpCount: 0,
      removedFingerprintCount: 0,
      evidencePreserved: true,
      message: "Accounts separated. IP addresses, device fingerprints, and diagnostic history were preserved. These accounts will not be treated as each other's alts unless staff link them again.",
    });
  } catch (e) {
    logger.error(e);
    errors.serverError(res, "Could not unlink accounts. Please try again.");
  }
});

router.post("/linkAccounts", async (req, res) => {
  res.setHeader("Content-Type", "application/json");
  try {
    var modId = await routeUtils.verifyLoggedIn(req);
    var perm = "viewAlts";

    if (!(await routeUtils.verifyPermission(res, modId, perm))) return;

    var userId1 = String(req.body.userId1 || "").trim();
    var userId2 = String(req.body.userId2 || "").trim();

    if (!userId1 || !userId2) {
      res.status(400);
      res.send("Both users are required.");
      return;
    }

    if (userId1 === userId2) {
      res.status(400);
      res.send("Users must be different.");
      return;
    }

    const users = await models.User.countDocuments({
      id: { $in: [userId1, userId2] },
      deleted: false,
    });
    if (users !== 2) {
      res.status(404);
      res.send("One or both users do not exist.");
      return;
    }

    await addAccountLink(userId1, userId2);
    await routeUtils.createModAction(modId, "Link Accounts", [userId1, userId2]);
    res.send({ message: "Linked the accounts." });
  } catch (e) {
    logger.error(e);
    errors.serverError(res, "Could not link accounts. Please try again.");
  }
});

router.post("/refundGame", async (req, res) => {
  try {
    var userId = await routeUtils.verifyLoggedIn(req);
    var gameId = String(req.body.gameId);
    var perm = "refundGame";

    if (!(await routeUtils.verifyPermission(res, userId, perm))) return;

    // Fetch all game documents with this id (duplicates share the string id)
    var games = await models.Game.find({ id: gameId }).populate("users").exec();

    if (!games.length) {
      res.status(404);
      res.send("Game not found.");
      return;
    }

    // Load game-specific data for calculations
    const gameAchievements = require("../data/Achievements");

    // Helper function to get achievement reward
    function getAchievementReward(gameType, achievementId) {
      for (let achievement of Object.entries(
        gameAchievements[gameType] || {}
      ).filter((achievementData) => achievementId == achievementData[1].ID)) {
        return achievement[1].reward || 0;
      }
      return 0;
    }

    // Helper function to revert stats
    function revertStats(
      stats,
      gameType,
      setupId,
      role,
      alignment,
      won,
      abandoned
    ) {
      if (!stats[gameType]) return;

      const gameStats = stats[gameType];

      // Helper to update a stats object
      function updateStatsObj(statsObj, stat, inc) {
        if (stat !== "totalGames") {
          if (statsObj[stat]) {
            statsObj[stat].total = Math.max(0, statsObj[stat].total - 1);
            if (inc && statsObj[stat].count > 0) {
              statsObj[stat].count = Math.max(0, statsObj[stat].count - 1);
            }
          }
        } else if (statsObj.totalGames) {
          statsObj.totalGames = Math.max(0, statsObj.totalGames - 1);
        }
      }

      // Revert all stats
      if (gameStats.all) {
        if (won) updateStatsObj(gameStats.all, "wins", true);
        else updateStatsObj(gameStats.all, "wins", false);

        if (abandoned) updateStatsObj(gameStats.all, "abandons", true);
      }

      // Revert bySetup stats
      if (gameStats.bySetup && gameStats.bySetup[setupId]) {
        if (won) updateStatsObj(gameStats.bySetup[setupId], "wins", true);
        else updateStatsObj(gameStats.bySetup[setupId], "wins", false);

        if (abandoned)
          updateStatsObj(gameStats.bySetup[setupId], "abandons", true);
      }

      // Revert byRole stats
      if (role && gameStats.byRole && gameStats.byRole[role]) {
        if (won) updateStatsObj(gameStats.byRole[role], "wins", true);
        else updateStatsObj(gameStats.byRole[role], "wins", false);

        if (abandoned) updateStatsObj(gameStats.byRole[role], "abandons", true);
      }

      // Revert byAlignment stats
      if (
        alignment &&
        gameStats.byAlignment &&
        gameStats.byAlignment[alignment]
      ) {
        if (won) updateStatsObj(gameStats.byAlignment[alignment], "wins", true);
        else updateStatsObj(gameStats.byAlignment[alignment], "wins", false);

        if (abandoned)
          updateStatsObj(gameStats.byAlignment[alignment], "abandons", true);
      }

      return stats;
    }

    let refundedCount = 0;
    let skippedCount = 0;
    let lastPlayerCount = 0;
    const goldHeartsRefundedUsers = new Set();

    for (const game of games) {
      if (!game.endTime) {
        logger.warn(
          `Skipping refund for game ${gameId} (_id ${game._id}): not ended`
        );
        skippedCount++;
        continue;
      }

      if (!game.ranked && !game.competitive) {
        logger.warn(
          `Skipping refund for game ${gameId} (_id ${game._id}): not ranked or competitive`
        );
        skippedCount++;
        continue;
      }

      // Refund skill ratings if applicable
      try {
        await skillRating.refundGameRatings(game);
      } catch (e) {
        logger.error(
          `Error refunding skill ratings for game ${gameId} (_id ${game._id}):`,
          e
        );
      }

      // Parse player maps
      const playerIdMap = JSON.parse(game.playerIdMap || "{}");
      const playerAlignmentMap = JSON.parse(game.playerAlignmentMap || "{}");

      // Get all user IDs from the game
      const userIds = Object.keys(playerIdMap);

      if (userIds.length === 0) {
        logger.warn(
          `Skipping refund for game ${gameId} (_id ${game._id}): no players`
        );
        skippedCount++;
        continue;
      }

      let precomputedFortune = null;
      if (game.history && game.setup) {
        try {
          const history = JSON.parse(game.history);
          const originalRoles = history.originalRoles || {};
          const memberFactionsByPlayerId = {};
          for (let uid in playerIdMap) {
            const pid = playerIdMap[uid];
            if (!originalRoles[pid]) continue;
            const roleName = originalRoles[pid].split(":")[0];
            const alignment = playerAlignmentMap[uid] || "";
            const alignmentIsFaction =
              alignment === "Village" ||
              alignment === "Mafia" ||
              alignment === "Cult";
            let factionName = alignmentIsFaction ? alignment : roleName;
            if (factionName === "Traitor") {
              factionName = "Mafia";
            }
            memberFactionsByPlayerId[pid] = factionName;
          }
          const factionNames = [
            ...new Set(Object.values(memberFactionsByPlayerId)),
          ].sort();
          const winnerPids = new Set(
            (game.winners || []).map((p) => String(p))
          );
          const winningFactions = [
            ...new Set(
              Object.entries(memberFactionsByPlayerId)
                .filter(([pid]) => winnerPids.has(String(pid)))
                .map(([, faction]) => faction)
            ),
          ];
          const setupDoc = await models.Setup.findOne({ _id: game.setup })
            .select("version")
            .lean();
          const sv =
            setupDoc &&
            (await models.SetupVersion.findOne({
              setup: game.setup,
              version: setupDoc.version || 0,
            })
              .select("setupStats")
              .lean());
          const alignmentWinRates = fortunePoints.alignmentRowsToWinRateMap(
            sv && sv.setupStats
          );
          const { pointsWonByFactions, pointsLostByFactions } =
            fortunePoints.computeFactionFortunePoints({
              factionNames,
              winningFactions,
              alignmentWinRates,
              K: constants.fortunePointsNominalK,
            });
          precomputedFortune = {
            memberFactionsByPlayerId,
            pointsWonByFactions,
            pointsLostByFactions,
          };
        } catch (e) {
          logger.error(
            `Error precomputing fortune for refund game ${gameId} (_id ${game._id}):`,
            e
          );
        }
      }

      // Process each player
      for (let userIdToRefund of userIds) {
        try {
          const playerId = playerIdMap[userIdToRefund];
          const alignment = playerAlignmentMap[userIdToRefund];

          // Fetch user data
          var user = await models.User.findOne({ id: userIdToRefund }).exec();

          if (!user) continue;

          // Determine if player won
          const won =
            game.winners.includes(playerId) ||
            (game.winnersInfo &&
              game.winnersInfo.players &&
              game.winnersInfo.players.includes(playerId));

          // Determine if player abandoned
          const abandoned = game.left && game.left.includes(playerId);

          // Determine if player got kudos
          const gotKudos =
            game.kudosReceiver === playerId ||
            (game.kudosReceivers || []).includes(userIdToRefund);

          // Calculate coins to revert
          let coinsToRevert = 0;

          // Revert win coins (only for ranked games)
          if (game.ranked && won) {
            coinsToRevert += 1;
          }

          // Calculate fortune/misfortune to revert
          // We need to recalculate the same way the game did
          let pointsToRevert = 0;
          let pointsNegativeToRevert = 0;

          if (precomputedFortune) {
            const playerFaction =
              precomputedFortune.memberFactionsByPlayerId[playerId];
            if (playerFaction) {
              const maxEarnedPoints = constants.fortunePointsNominalK * 20;
              let pointsEarned = won
                ? precomputedFortune.pointsWonByFactions[playerFaction]
                : precomputedFortune.pointsLostByFactions[playerFaction];

              if (pointsEarned > maxEarnedPoints) {
                pointsEarned = maxEarnedPoints;
              }

              if (won) {
                pointsToRevert = pointsEarned;
              } else {
                pointsNegativeToRevert = pointsEarned;
              }
            }
          }

          // Extract role from history for stats reversion
          const roleFromHistory = null; // Simplified - would need more complex parsing

          const setupId = game.setup ? String(game.setup) : null;

          // Update user stats (for ranked/competitive games only)
          user.stats = revertStats(
            user.stats,
            game.type,
            setupId,
            roleFromHistory,
            alignment,
            won,
            abandoned
          );

          // Build update operations
          const updateOps = {
            $pull: { games: game._id },
            $set: {
              stats: user.stats,
            },
          };

          const incOps = {};

          // Revert kudos
          if (gotKudos) {
            incOps.kudos = -1;
          }

          // Revert coins
          if (coinsToRevert > 0) {
            incOps.coins = -coinsToRevert;
          }

          // Restore the 1 gold heart charged at start, without wiping leftovers.
          if (game.competitive && !goldHeartsRefundedUsers.has(userIdToRefund)) {
            incOps.goldHearts = 1;
            goldHeartsRefundedUsers.add(userIdToRefund);
          }

          // Revert fortune/misfortune points
          if (pointsToRevert > 0) {
            incOps.points = -pointsToRevert;
          }
          if (pointsNegativeToRevert > 0) {
            incOps.pointsNegative = -pointsNegativeToRevert;
          }

          if (Object.keys(incOps).length > 0) {
            updateOps.$inc = incOps;
          }

          // Calculate new win rate
          const newWinRate =
            (user.stats[game.type]?.all?.wins?.count || 0) /
            (user.stats[game.type]?.all?.wins?.total || 1);
          updateOps.$set.winRate = newWinRate;

          // Apply the update
          await models.User.updateOne({ id: userIdToRefund }, updateOps).exec();

          // Clear user cache
          await redis.cacheUserInfo(userIdToRefund, true);
        } catch (e) {
          logger.error(
            `Error refunding game ${gameId} (_id ${game._id}) for user ${userIdToRefund}:`,
            e
          );
          // Continue processing other users
        }
      }
      // Invalidate competitive completions for this game document
      if (game.competitive) {
        try {
          await models.CompetitiveGameCompletion.updateMany(
            { game: game._id },
            { $set: { valid: false } }
          );
        } catch (e) {
          logger.error(
            `Error invalidating competitive completions for game ${gameId} (_id ${game._id}):`,
            e
          );
        }
      }

      refundedCount++;
      lastPlayerCount = userIds.length;
    }

    if (refundedCount === 0) {
      res.status(400);
      res.send(
        `No refundable ranked/competitive game documents found for id ${gameId}` +
          (skippedCount ? ` (${skippedCount} skipped).` : ".")
      );
      return;
    }

    // Log the mod action
    await routeUtils.createModAction(userId, "Refund Game", [
      gameId,
      String(refundedCount),
    ]);

    res.send(
      `Successfully refunded ${refundedCount} game document(s) for id ${gameId}` +
        (games.length > 1 ? ` (${games.length} matches found)` : "") +
        ` covering ${lastPlayerCount} player(s)` +
        (skippedCount ? `; skipped ${skippedCount}` : "") +
        `. Reverted: win/loss/abandonment statistics, kudos, coins from wins,${goldHeartsRefundedUsers.size ? " gold hearts," : ""} skill ratings, and fortune/misfortune points.`
    );
  } catch (e) {
    logger.error(e);
    errors.serverError(res, "Could not refund game: " + e.message);
  }
});

router.post("/changeName", async (req, res) => {
  try {
    var userId = await routeUtils.verifyLoggedIn(req);
    var userIdToChange = String(req.body.userId);
    var name = String(req.body.name);
    var perm = "changeUsersName";

    if (!(await routeUtils.verifyPermission(res, userId, perm))) return;

    // Get current user to record previous name
    const currentUser = await models.User.findOne({
      id: userIdToChange,
    }).select("name");
    const oldName = currentUser ? currentUser.name : null;

    // Update name and record previous name
    const updateQuery = { $set: { name: name } };

    // Add previous name to history if it exists and is different
    if (oldName && oldName !== name) {
      updateQuery.$push = {
        previousNames: {
          name: oldName,
          changedAt: Date.now(),
        },
      };
    }

    await models.User.updateOne({ id: userIdToChange }, updateQuery).exec();

    await redis.cacheUserInfo(userIdToChange, true);
    res.sendStatus(200);
  } catch (e) {
    logger.error(e);
    errors.serverError(res, "Could not change name. Please try again.");
  }
});

router.post("/setProfileLock", async function (req, res) {
  res.setHeader("Content-Type", "application/json");
  try {
    const userId = await routeUtils.verifyLoggedIn(req);
    if (!(await routeUtils.verifyPermission(res, userId, "lockUserProfile")))
      return;

    const userIdToLock = String(req.body.userId || "").trim();
    const requestedContentTypes = Array.isArray(req.body.contentTypes)
      ? req.body.contentTypes
      : [req.body.contentType];
    const contentTypes = [
      ...new Set(requestedContentTypes.map((contentType) => String(contentType || ""))),
    ];
    const locked = req.body.locked === true || req.body.locked === "true";

    if (!userIdToLock) {
      errors.badRequest(res, "User is required.");
      return;
    }
    if (
      contentTypes.length === 0 ||
      contentTypes.some(
        (contentType) => !["name", "avatar", "banner"].includes(contentType)
      )
    ) {
      errors.badRequest(res, "Select at least one valid content type.");
      return;
    }
    if (
      req.body.locked !== true &&
      req.body.locked !== false &&
      req.body.locked !== "true" &&
      req.body.locked !== "false"
    ) {
      errors.badRequest(res, "Locked must be true or false.");
      return;
    }

    const userToLock = await models.User.findOne({
      id: userIdToLock,
      deleted: false,
    }).select("_id");
    if (!userToLock) {
      errors.notFound(res, "User does not exist.");
      return;
    }

    const lockUpdate = {};
    for (const contentType of contentTypes)
      lockUpdate[`${contentType}Locked`] = locked;

    await models.User.updateOne(
      { id: userIdToLock },
      { $set: lockUpdate }
    ).exec();
    await redis.cacheUserInfo(userIdToLock, true);
    await routeUtils.createModAction(userId, "Set Profile Lock", [
      userIdToLock,
      contentTypes.join(","),
      locked ? "locked" : "unlocked",
    ]);

    res.send({ contentTypes, locked });
  } catch (e) {
    logger.error(e);
    errors.serverError(res, "Could not update the profile lock. Please try again.");
  }
});

router.get("/actions", async function (req, res) {
  res.setHeader("Content-Type", "application/json");
  try {
    var last = Number(req.query.last);
    var first = Number(req.query.first);
    var staffName = req.query.staffName ? String(req.query.staffName).trim() : "";
    var actionType = req.query.actionType ? String(req.query.actionType).trim() : "";

    // Apply the public allowlist before pagination, including filtered requests.
    // A label the client offers can stand for a differently named stored
    // action, so resolve it through the alias map instead of trusting it.
    var query = { name: { $in: publicModLog.publicStoredNames() } };

    if (actionType) {
      var storedNames = publicModLog.storedNamesForActionType(actionType);

      if (!storedNames) {
        res.send([]);
        return;
      }
      query.name = { $in: storedNames };
    }

    if (staffName) {
      const staffUsers = await models.User.find({
        name: { $regex: staffName, $options: "i" },
      }).select("id");
      const staffIds = staffUsers.map((u) => u.id);
      if (staffIds.length > 0) {
        query.modId = { $in: staffIds };
        // Appeal decisions are system-attributed; historical rows retain the
        // decisive voter's modId, so a staff-name filter must exclude them.
        const names = (query.name && query.name.$in) || publicModLog.publicStoredNames();
        const staffVisible = names.filter((name) => !publicModLog.isSystemAction(name));
        if (!staffVisible.length) {
          res.send([]);
          return;
        }
        query.name = { $in: staffVisible };
      } else {
        res.send([]);
        return;
      }
    }

    var actions = await routeUtils.modelPageQuery(
      models.ModAction,
      query,
      "date",
      last,
      first,
      "id modId mod name args reason date -_id",
      constants.modActionPageSize,
      ["mod", "id name avatar -_id"]
    );

    // The mod log is public. hideAppealVoteReason and toPublicAction remove
    // private reasons and strip the actor from system-attributed decisions
    // (including historical rows stored with the decisive voter's modId).
    res.send(
      actions.map(hideAppealVoteReason).map(publicModLog.toPublicAction)
    );
  } catch (e) {
    logger.error(e);
    errors.serverError(res, "Could not load mod actions. Please refresh and try again.");
  }
});

router.get("/announcements", async function (req, res) {
  res.setHeader("Content-Type", "application/json");
  try {
    var last = Number(req.query.last);
    var first = Number(req.query.first);

    var announcements = await routeUtils.modelPageQuery(
      models.Announcement,
      {},
      "date",
      last,
      first,
      "id modId mod content date -_id",
      5,
      ["mod", "id name avatar -_id"]
    );

    res.send(announcements);
  } catch (e) {
    logger.error(e);
    errors.serverError(res, "Could not load announcements. Please refresh and try again.");
  }
});

router.post("/lobbyWall/lock", async function (req, res) {
  res.setHeader("Content-Type", "application/json");
  try {
    var userId = await routeUtils.verifyLoggedIn(req);
    if (!(await routeUtils.verifyPermission(res, userId, "lockLobbyWall")))
      return;

    const locked = !(await redis.getLobbyWallLocked());
    await redis.setLobbyWallLocked(locked);
    await routeUtils.createModAction(
      userId,
      locked ? "Lock Lobby Wall" : "Unlock Lobby Wall",
      []
    );
    res.send({ locked });
  } catch (e) {
    logger.error(e);
    errors.serverError(
      res,
      "Could not update the lobby wall lock. Please try again."
    );
  }
});

router.post("/announcement", async function (req, res) {
  res.setHeader("Content-Type", "application/json");
  try {
    var userId = await routeUtils.verifyLoggedIn(req);
    var content = String(req.body.content);
    var perm = "announce";

    if (!(await routeUtils.verifyPermission(res, userId, perm))) return;

    if (content.length > constants.maxAnnouncementLength) {
      errors.unprocessable(res, "Announcement is too long.");
      return;
    }

    var announcement = new models.Announcement({
      id: shortid.generate(),
      modId: userId,
      content,
      date: Date.now(),
    });
    await announcement.save();

    res.sendStatus(200);
  } catch (e) {
    logger.error(e);
    errors.serverError(res, "Could not create announcement. Please try again.");
  }
});

router.post("/rankedApprove", async function (req, res) {
  res.setHeader("Content-Type", "application/json");
  try {
    var userId = await routeUtils.verifyLoggedIn(req);
    var userIdToApprove = String(req.body.userId);
    var perm = "approveRanked";

    if (!(await routeUtils.verifyPermission(res, userId, perm))) return;

    var userToApprove = await models.User.findOne({
      id: userIdToApprove,
      deleted: false,
    }).select("_id");

    if (!userToApprove) {
      errors.notFound(res, "User does not exist.");
      return;
    }

    var group = await models.Group.findOne({ name: "Ranked Player" }).select(
      "_id"
    );
    var inGroup = await models.InGroup.findOne({
      user: userToApprove._id,
      group: group._id,
    });

    if (inGroup) {
      errors.conflict(res, "User is already approved for ranked.");
      return;
    }

    inGroup = new models.InGroup({
      user: userToApprove._id,
      group: group._id,
    });
    await inGroup.save();
    await redis.cacheUserInfo(userIdToApprove, true);
    await redis.cacheUserPermissions(userIdToApprove);

    routeUtils.createModAction(userId, "Ranked Approve", [userIdToApprove]);
    res.sendStatus(200);
  } catch (e) {
    logger.error(e);
    errors.serverError(res, "Could not approve user. Please try again.");
  }
});

// Fix ranked/competitive access for returning approved players (e.g. stale cache after long inactivity)
router.post("/fixAccess", async function (req, res) {
  res.setHeader("Content-Type", "application/json");
  try {
    var userId = await routeUtils.verifyLoggedIn(req);
    var userIdToFix = String(req.body.userId);

    const canApproveRanked = await routeUtils.verifyPermission(
      userId,
      "approveRanked"
    );
    const canApproveCompetitive = await routeUtils.verifyPermission(
      userId,
      "approveCompetitive"
    );

    if (!canApproveRanked && !canApproveCompetitive) {
      errors.forbidden(res, "You do not have the required permissions.");
      return;
    }

    var userToFix = await models.User.findOne({
      id: userIdToFix,
      deleted: false,
    }).select("_id");

    if (!userToFix) {
      errors.notFound(res, "User does not exist.");
      return;
    }

    const groups = await models.Group.find({
      name: { $in: ["Ranked Player", "Competitive Player"] },
    }).select("_id name");
    const rankedGroup = groups.find((group) => group.name === "Ranked Player");
    const competitiveGroup = groups.find(
      (group) => group.name === "Competitive Player"
    );

    const inGroups = await models.InGroup.find({
      user: userToFix._id,
      group: { $in: groups.map((group) => group._id) },
    }).select("group");

    const inRankedGroup = inGroups.some(
      (entry) => rankedGroup && String(entry.group) === String(rankedGroup._id)
    );
    const inCompetitiveGroup = inGroups.some(
      (entry) =>
        competitiveGroup && String(entry.group) === String(competitiveGroup._id)
    );

    if (!inRankedGroup && !inCompetitiveGroup) {
      res.status(400);
      res.send(
        "User is not in Ranked Player or Competitive Player group. Approve them first, then use this if they still cannot play."
      );
      return;
    }

    await redis.cacheUserInfo(userIdToFix, true);
    await redis.cacheUserPermissions(userIdToFix);

    const approvedGroups = [];
    if (inRankedGroup) approvedGroups.push("Ranked Player");
    if (inCompetitiveGroup) approvedGroups.push("Competitive Player");

    routeUtils.createModAction(userId, "Fix Access", [
      userIdToFix,
      approvedGroups.join(", "),
    ]);
    res.send(
      `Access cache refreshed for user (${approvedGroups.join(", ")}). They should be able to join those game modes now.`
    );
  } catch (e) {
    logger.error(e);
    errors.serverError(res, "Could not fix access: " + e.message);
  }
});

router.post("/competitiveApprove", async function (req, res) {
  res.setHeader("Content-Type", "application/json");
  try {
    var userId = await routeUtils.verifyLoggedIn(req);
    var userIdToApprove = String(req.body.userId);
    var perm = "approveCompetitive";

    if (!(await routeUtils.verifyPermission(res, userId, perm))) return;

    var userToApprove = await models.User.findOne({
      id: userIdToApprove,
      deleted: false,
    }).select("_id");

    if (!userToApprove) {
      errors.notFound(res, "User does not exist.");
      return;
    }

    var group = await models.Group.findOne({
      name: "Competitive Player",
    }).select("_id");
    var inGroup = await models.InGroup.findOne({
      user: userToApprove._id,
      group: group._id,
    });

    if (inGroup) {
      errors.conflict(res, "User is already approved for Competitive.");
      return;
    }

    inGroup = new models.InGroup({
      user: userToApprove._id,
      group: group._id,
    });
    await inGroup.save();
    await redis.cacheUserInfo(userIdToApprove, true);
    await redis.cacheUserPermissions(userIdToApprove);

    routeUtils.createModAction(userId, "Competitive Approve", [
      userIdToApprove,
    ]);
    res.sendStatus(200);
  } catch (e) {
    logger.error(e);
    errors.serverError(res, "Could not approve user. Please try again.");
  }
});

// Report Management Routes

router.get("/reports", async (req, res) => {
  res.setHeader("Content-Type", "application/json");
  try {
    const userId = await routeUtils.verifyLoggedIn(req);
    if (!(await routeUtils.verifyPermission(res, userId, "seeModPanel")))
      return;

    const status = req.query.status;
    const assignee = req.query.assignee;
    const reportedUser = req.query.reportedUser;
    const page = parseInt(req.query.page) || 1;
    const limit = parseInt(req.query.limit) || 50;

    let filter = {};
    if (status && ["open", "in-progress", "complete"].includes(status)) {
      filter.status = status;
    }
    if (assignee) {
      filter.assignees = { $in: [assignee] };
    }
    if (reportedUser) {
      filter.reportedUserId = reportedUser;
    }

    const reports = await models.Report.find(filter)
      .sort({ createdAt: -1 })
      .limit(limit)
      .skip((page - 1) * limit)
      .lean();

    const total = await models.Report.countDocuments(filter);

    // Populate user information for reporter(s), reported user, and assignees
    for (const report of reports) {
      try {
        // Get reporter info - support multiple reporters via getReportReporters
        const reporters = routeUtils.getReportReporters(report);
        report.reporterInfo = [];
        for (const r of reporters) {
          const info = await getBasicUserInfo(r.userId);
          report.reporterInfo.push({
            id: r.userId,
            name: info?.name || r.userId,
            avatar: info?.avatar || false,
            guest: info?.guest === true,
          });
        }
        // Backwards compat: first reporter as reporterId/reporterName/reporterAvatar
        if (report.reporterInfo.length > 0) {
          report.reporterId = report.reporterInfo[0].id;
          report.reporterName = report.reporterInfo[0].name;
          report.reporterAvatar = report.reporterInfo[0].avatar;
          report.reporterGuest = report.reporterInfo[0].guest;
        } else if (report.reporterId) {
          const reporterInfo = await getBasicUserInfo(report.reporterId);
          if (reporterInfo) {
            report.reporterName = reporterInfo.name;
            report.reporterAvatar = reporterInfo.avatar;
            report.reporterGuest = reporterInfo.guest === true;
          }
        }

        // Get reported user info
        const reportedUserInfo = await getBasicUserInfo(report.reportedUserId);
        if (reportedUserInfo) {
          report.reportedUserName = reportedUserInfo.name;
          report.reportedUserAvatar = reportedUserInfo.avatar;
          report.reportedUserGuest = reportedUserInfo.guest === true;
        }

        // Get assignee info
        if (report.assignees && report.assignees.length > 0) {
          report.assigneeInfo = [];
          for (const assigneeId of report.assignees) {
            const assigneeInfo = await getBasicUserInfo(assigneeId);
            if (assigneeInfo) {
              report.assigneeInfo.push({
                id: assigneeId,
                name: assigneeInfo.name,
                avatar: assigneeInfo.avatar,
                guest: assigneeInfo.guest === true,
              });
            } else {
              report.assigneeInfo.push({
                id: assigneeId,
                name: assigneeId,
                avatar: false,
              });
            }
          }
        }

        // Populate appeal info if this is an appeal report
        if (report.linkedAppealId) {
          const appeal = await models.Appeal.findOne({
            id: report.linkedAppealId,
          }).lean();
          if (appeal) {
            report.appeal = appeal;
            // Get original report info
            const originalReport = await models.Report.findOne({
              id: appeal.reportId,
            }).lean();
            if (originalReport) {
              report.originalReport = {
                id: originalReport.id,
                rule: originalReport.rule,
                finalRuling: originalReport.finalRuling,
              };
            }
          }
        }
      } catch (e) {
        logger.warn(`Error populating user info for report ${report.id}:`, e);
      }
    }

    res.send({
      reports,
      total,
      page,
      totalPages: Math.ceil(total / limit),
    });
  } catch (e) {
    logger.error(e);
    errors.serverError(res, "Could not load reports. Please refresh and try again.");
  }
});

async function populateReportHistoryActorNames(report, reportedUserName = report.reportedUserName) {
  const userNameById = new Map();
  if (report.reportedUserId && reportedUserName) {
    userNameById.set(report.reportedUserId, reportedUserName);
  }
  for (const person of [...(report.reporterInfo || []), ...(report.assigneeInfo || [])]) {
    if (person?.id && person?.name) userNameById.set(person.id, person.name);
  }

  for (const entry of report.history || []) {
    const actorId = entry?.changedBy;
    if (!actorId || actorId === "system") continue;
    if (!userNameById.has(actorId)) {
      try {
        const actorInfo = await getBasicUserInfo(actorId);
        userNameById.set(actorId, actorInfo?.name || actorId);
      } catch (e) {
        logger.warn(`Error looking up history actor ${actorId} for report ${report.id}:`, e);
        userNameById.set(actorId, actorId);
      }
    }
    entry.changedByName = userNameById.get(actorId);
  }
}

router.get("/reports/:id", async (req, res) => {
  res.setHeader("Content-Type", "application/json");
  try {
    const userId = await routeUtils.verifyLoggedIn(req);
    if (!(await routeUtils.verifyPermission(res, userId, "seeModPanel")))
      return;

    const report = await models.Report.findOne({ id: req.params.id }).lean();

    if (!report) {
      res.status(404).send("Report not found.");
      return;
    }

    // Populate linked violation ticket if exists
    if (report.linkedViolationTicketId) {
      report.violationTicket = await models.ViolationTicket.findOne({
        id: report.linkedViolationTicketId,
      }).lean();
    }

    // Populate appeal info if this is an appeal report
    if (report.linkedAppealId) {
      const appeal = await models.Appeal.findOne({
        id: report.linkedAppealId,
      }).lean();
      if (appeal) {
        report.appeal = appeal;
        // Get original report info
        const originalReport = await models.Report.findOne({
          id: appeal.reportId,
        }).lean();
        if (originalReport) {
          report.originalReport = {
            id: originalReport.id,
            rule: originalReport.rule,
            finalRuling: originalReport.finalRuling,
          };
        }
      }
    }

    // Populate user information for reporter(s), reported user, and assignees
    try {
      // Get reporter info - support multiple reporters via getReportReporters
      const reporters = routeUtils.getReportReporters(report);
      report.reporterInfo = [];
      for (const r of reporters) {
        const info = await getBasicUserInfo(r.userId);
        report.reporterInfo.push({
          id: r.userId,
          name: info?.name || r.userId,
          avatar: info?.avatar || false,
          guest: info?.guest === true,
          rule: r.rule,
          description: r.description,
          submittedAt: r.submittedAt,
        });
      }
      // Backwards compat: first reporter
      if (report.reporterInfo.length > 0) {
        report.reporterId = report.reporterInfo[0].id;
        report.reporterName = report.reporterInfo[0].name;
        report.reporterAvatar = report.reporterInfo[0].avatar;
        report.reporterGuest = report.reporterInfo[0].guest;
      } else if (report.reporterId) {
        const reporterInfo = await getBasicUserInfo(report.reporterId);
        if (reporterInfo) {
          report.reporterName = reporterInfo.name;
          report.reporterAvatar = reporterInfo.avatar;
          report.reporterGuest = reporterInfo.guest === true;
        }
      }

      // Get reported user info
      const reportedUserInfo = await getBasicUserInfo(report.reportedUserId);
      if (reportedUserInfo) {
        report.reportedUserName = reportedUserInfo.name;
        report.reportedUserAvatar = reportedUserInfo.avatar;
        report.reportedUserGuest = reportedUserInfo.guest === true;
      }

      // Get assignee info
      if (report.assignees && report.assignees.length > 0) {
        report.assigneeInfo = [];
        for (const assigneeId of report.assignees) {
          const assigneeInfo = await getBasicUserInfo(assigneeId);
          if (assigneeInfo) {
            report.assigneeInfo.push({
              id: assigneeId,
              name: assigneeInfo.name,
              avatar: assigneeInfo.avatar,
              guest: assigneeInfo.guest === true,
            });
          } else {
            report.assigneeInfo.push({
              id: assigneeId,
              name: assigneeId,
              avatar: false,
            });
          }
        }
      }
    } catch (e) {
      logger.warn(`Error populating user info for report ${report.id}:`, e);
    }

    await populateReportHistoryActorNames(report);
    res.send(report);
  } catch (e) {
    logger.error(e);
    errors.serverError(res, "Could not load report. Please refresh and try again.");
  }
});

function autoAssignReportToAdmin(report, userId, status) {
  if (!Array.isArray(report.assignees)) {
    report.assignees = [];
  }
  const previousAssignees = [...report.assignees];
  const hasOtherAssignees = report.assignees.some((id) => id !== userId);

  if (hasOtherAssignees) {
    report.assignees = [userId];
    report.history.push({
      status: status,
      changedBy: userId,
      timestamp: Date.now(),
      action: "assignment",
      assigneesAdded: [userId],
      assigneesRemoved: previousAssignees.filter((id) => id !== userId),
    });
  } else if (!report.assignees.includes(userId)) {
    report.assignees.push(userId);
    report.history.push({
      status: status,
      changedBy: userId,
      timestamp: Date.now(),
      action: "assignment",
      assigneesAdded: [userId],
      assigneesRemoved: [],
    });
  }
}

router.post("/reports/:id/assign", async (req, res) => {
  try {
    const userId = await routeUtils.verifyLoggedIn(req);
    if (!(await routeUtils.verifyPermission(res, userId, "seeModPanel")))
      return;

    const reportId = req.params.id;
    const { assignees } = req.body;

    if (!Array.isArray(assignees)) {
      res.status(400).send("Assignees must be an array.");
      return;
    }

    const report = await models.Report.findOne({ id: reportId });
    if (!report) {
      res.status(404).send("Report not found.");
      return;
    }

    // Validate all assignees exist and have seeModPanel permission
    const currentRank = await redis.getUserRank(userId);

    for (const assigneeId of assignees) {
      const assigneeExists = await models.User.findOne({
        id: assigneeId,
        deleted: false,
      }).select("id");

      if (!assigneeExists) {
        res.status(400).send(`User ${assigneeId} does not exist.`);
        return;
      }

      // Check if assigner can assign to this user (must have higher or equal rank)
      if (assigneeId !== userId) {
        const assigneeRank = await redis.getUserRank(assigneeId);
        if (
          assigneeRank === null ||
          currentRank === null ||
          currentRank < assigneeRank
        ) {
          res
            .status(403)
            .send(
              `You cannot assign users with rank ${
                assigneeRank || 0
              } or higher.`
            );
          return;
        }
      }

      // Verify assignee has seeModPanel permission
      const hasPermission = await routeUtils.verifyPermission(
        assigneeId,
        "seeModPanel"
      );
      if (!hasPermission) {
        res
          .status(400)
          .send(`User ${assigneeId} does not have permission to view reports.`);
        return;
      }
    }

    // Track changes
    const added = assignees.filter((a) => !report.assignees.includes(a));
    const removed = report.assignees.filter((a) => !assignees.includes(a));

    // Update assignees
    report.assignees = [...new Set(assignees)];
    report.updatedAt = Date.now();

    // Update status if needed
    if (report.status === "open" && assignees.length > 0) {
      report.status = "in-progress";
    }

    // Add history entry
    report.history.push({
      status: report.status,
      changedBy: userId,
      timestamp: Date.now(),
      action: "assignment",
      assigneesAdded: added,
      assigneesRemoved: removed,
    });

    await report.save();

    // Send notifications to new assignees
    for (const assigneeId of added) {
      await routeUtils.createNotification(
        {
          content: `You have been assigned to report #${report.id}`,
          icon: "flag",
          link: `/mod/reports/${report.id}`,
        },
        [assigneeId]
      );
    }

    res.sendStatus(200);
  } catch (e) {
    logger.error(e);
    errors.serverError(res, "Could not assign report. Please try again.");
  }
});

router.post("/reports/:id/status", async (req, res) => {
  try {
    const userId = await routeUtils.verifyLoggedIn(req);
    if (!(await routeUtils.verifyPermission(res, userId, "seeModPanel")))
      return;

    const reportId = req.params.id;
    const { status } = req.body;

    if (!["open", "in-progress", "complete"].includes(status)) {
      res.status(400).send("Invalid status.");
      return;
    }

    const report = await models.Report.findOne({ id: reportId });
    if (!report) {
      res.status(404).send("Report not found.");
      return;
    }

    // Validate status transitions
    if (status === "complete" && report.status !== "complete") {
      res.status(400).send("Use /complete endpoint to mark as complete.");
      return;
    }

    const oldStatus = report.status;
    report.status = status;
    report.updatedAt = Date.now();

    // Auto-assign when changing to in-progress
    if (status === "in-progress") {
      autoAssignReportToAdmin(report, userId, status);
    }

    report.history.push({
      status: status,
      changedBy: userId,
      timestamp: Date.now(),
      action: "status_change",
      note: `Changed from ${oldStatus} to ${status}`,
    });

    await report.save();

    // Notify all reporters when status changes to in-progress (do not notify when reverting to open)
    if (status === "in-progress" && oldStatus !== "in-progress") {
      const reportedUserInfo = await getBasicUserInfo(report.reportedUserId);
      const reportedName = reportedUserInfo?.name || "a user";
      const reporterIds = routeUtils
        .getReportReporters(report)
        .map((r) => r.userId)
        .filter((id, i, arr) => arr.indexOf(id) === i);
      await routeUtils.createNotification(
        {
          content: `Your report on ${reportedName} is being processed by moderators now.`,
          icon: "flag",
        },
        reporterIds
      );
    }

    res.sendStatus(200);
  } catch (e) {
    logger.error(e);
    errors.serverError(res, "Could not update status. Please try again.");
  }
});

router.post("/reports/:id/complete", async (req, res) => {
  try {
    const userId = await routeUtils.verifyLoggedIn(req);
    if (!(await routeUtils.verifyPermission(res, userId, "seeModPanel")))
      return;

    const reportId = req.params.id;
    const { finalRuling, dismissed, warning, notes } = req.body;

    const report = await models.Report.findOne({ id: reportId });
    if (!report) {
      res.status(404).send("Report not found.");
      return;
    }

    if (report.status === "complete") {
      res.status(400).send("Report is already complete.");
      return;
    }

    let violationTicket = null;
    let ban = null;
    let bans = null; // Array of bans for all alt accounts
    let violationId = null;
    let violationName = null;
    let banLengthStr = null;
    let banLengthMs;
    let violationDef = null;

    // If not dismissed and not warning, create violation ticket and ban
    if (!dismissed && !warning && finalRuling) {
      // Validate required fields
      if (!finalRuling.banType) {
        res.status(400).send("Ban type is required.");
        return;
      }
      if (!finalRuling.rule) {
        res.status(400).send("Rule (violation type) is required.");
        return;
      }
      if (!finalRuling.offenseNumber || finalRuling.offenseNumber < 1) {
        res.status(400).send("Violation rating (1st, 2nd, 3rd, etc.) is required.");
        return;
      }
      // Notes are required for violations
      if (!finalRuling.notes || !finalRuling.notes.trim()) {
        res.status(400).send("Decision summary is required.");
        return;
      }

      // Get violation definition from selected rule
      const { violationDefinitions } = require("../data/violations");
      violationDef = violationDefinitions.find((v) => v.name === finalRuling.rule);

      if (!violationDef) {
        res.status(400).send("Invalid rule - violation definition not found.");
        return;
      }

      // Get all alt account IDs (accounts sharing IPs or exact fingerprints).
      // Plot Armor (dev/QA) skips armored linked accounts (no ban, ticket or
      // notification); the reported user is always kept.
      const rulingArmor = plotArmor.splitArmored(
        await routeUtils.getAltAccountIds(report.reportedUserId),
        report.reportedUserId
      );
      const altAccountIds = rulingArmor.kept;
      // Promise.all preserves account order, which need not start with the target.
      const reportedIndex = altAccountIds.indexOf(report.reportedUserId);

      const offenseNumber = finalRuling.offenseNumber;

      // Generate violation name: rule name + offense number
      const ordinalSuffixes = ["th", "st", "nd", "rd"];
      const getOrdinal = (n) => {
        const v = n % 100;
        return (
          n +
          (ordinalSuffixes[(v - 20) % 10] ||
            ordinalSuffixes[v] ||
            ordinalSuffixes[0])
        );
      };
      violationName = `${finalRuling.rule} (${getOrdinal(offenseNumber)} Offense)`;

      // Generate random violation ID
      violationId = shortid.generate();

      // Get ban length from violations.js based on offense number
      const offenseIndex = Math.min(
        offenseNumber - 1,
        violationDef.offenses.length - 1
      );
      banLengthStr = violationDef.offenses[offenseIndex];

      // Parse ban length
      if (
        banLengthStr.toLowerCase() === "permaban" ||
        banLengthStr.toLowerCase() === "permanent" ||
        banLengthStr.toLowerCase() === "loss of privilege" ||
        banLengthStr === "-"
      ) {
        banLengthMs = Infinity;
      } else {
        banLengthMs = routeUtils.parseTime(banLengthStr);
        if (isNaN(banLengthMs)) {
          res.status(400).send(`Invalid ban length format: ${banLengthStr}`);
          return;
        }
      }

      // Handle permanent bans
      if (banLengthMs === Infinity || banLengthMs === 0) {
        banLengthMs = 0; // 0 means permanent in banUser function
      }

      // Whitelist of valid ban types to prevent prototype pollution
      const validBanTypes = [
        "forum",
        "chat",
        "game",
        "ranked",
        "competitive",
        "site",
      ];

      if (!validBanTypes.includes(finalRuling.banType)) {
        res.status(400).send("Invalid ban type.");
        return;
      }

      // Determine permissions to ban based on banType (matching existing /ban endpoint)
      const banPermissions = {
        forum: [
          "vote",
          "createThread",
          "postReply",
          "deleteOwnPost",
          "editPost",
        ],
        chat: ["publicChat", "privateChat"],
        game: ["playGame"],
        ranked: ["playRanked", "playCompetitive"],
        competitive: ["playCompetitive"],
        site: ["signIn"],
      };

      const banDbTypes = {
        forum: "forum",
        chat: "chat",
        game: "game",
        ranked: "playRanked",
        competitive: "playCompetitive",
        site: "site",
      };

      // Safe to use finalRuling.banType here since it's been validated against whitelist
      const permissions = banPermissions[finalRuling.banType];
      const banDbType = banDbTypes[finalRuling.banType];

      // Check if admin has permission to ban this user
      const targetRank = await redis.getUserRank(report.reportedUserId);
      if (targetRank === null) {
        res.status(400).send("Reported user does not exist.");
        return;
      }

      const adminRank = await redis.getUserRank(userId);
      if (adminRank === null || adminRank <= targetRank) {
        res
          .status(403)
          .send("You do not have sufficient rank to ban this user.");
        return;
      }

      // The violation's justification is the ban's reason (shown on the ban
      // page for site bans).
      const violationBanReason = `${violationName}: ${finalRuling.notes.trim()}`.slice(
        0,
        banAppeals.MAX_BAN_REASON_LENGTH
      );

      // Get all alt account IDs (accounts sharing IPs or exact fingerprints) - already fetched above
      // Create ban for all alt accounts if ban length > 0 (or permanent)
      if (banLengthMs >= 0 && permissions.length > 0) {
        // Apply ban to all alt accounts
        const banPromises = altAccountIds.map((altUserId) =>
          routeUtils.banUser(
            altUserId,
            banLengthMs,
            permissions,
            banDbType,
            userId,
            violationBanReason,
            { scope: "linked", reportIds: [report.id] }
          )
        );
        bans = await Promise.all(banPromises);
        ban = bans[reportedIndex];

        // Create mod action for the ban (same as ban command)
        const modActionNames = {
          forum: "Forum Ban",
          chat: "Chat Ban",
          game: "Game Ban",
          ranked: "Ranked Ban",
          competitive: "Competitive Ban",
          site: "Site Ban",
        };

        await routeUtils.createModAction(
          userId,
          modActionNames[finalRuling.banType],
          [
            report.reportedUserId,
            banLengthStr,
            banScopeLogLabel("linked", altAccountIds, rulingArmor.skipped),
          ]
        );

        // Update user banned flag for site bans on all alt accounts
        if (finalRuling.banType === "site") {
          await models.User.updateMany(
            { id: { $in: altAccountIds } },
            { $set: { banned: true } }
          ).exec();
          // Signed out, but a reload of an open tab shows the ban page.
          await banAppeals.signOutToBanPage(altAccountIds);
        }
      }

      // Calculate activeUntil based on violation category
      // Community violations: 6 months, Game violations: 3 months
      const category = violationDef.category || "Community";
      const activityPeriodMs =
        category === "Game"
          ? 3 * 30 * 24 * 60 * 60 * 1000 // 3 months
          : 6 * 30 * 24 * 60 * 60 * 1000; // 6 months
      const activeUntil = Date.now() + activityPeriodMs;

      // Get all alt account IDs (accounts sharing IPs or exact fingerprints) - already fetched above
      // Create violation tickets for all alt accounts (even if no ban was created)
      const violationTicketPromises = altAccountIds.map((altUserId, index) => {
        // Link to the corresponding ban if it exists
        const linkedBan = bans && index < bans.length ? bans[index] : ban;
        return routeUtils.createViolationTicket({
          userId: altUserId,
          modId: userId,
          banType: finalRuling.banType,
          violationId: violationId, // Same violation ID for all alt accounts
          violationName: violationName,
          violationCategory: category,
          notes: finalRuling.notes || "",
          length: banLengthMs === 0 ? Infinity : banLengthMs,
          expiresAt: linkedBan ? linkedBan.expires : null,
          activeUntil: activeUntil,
          linkedBanId: linkedBan ? linkedBan.id : null,
        });
      });
      const violationTickets = await Promise.all(violationTicketPromises);
      violationTicket = violationTickets[reportedIndex];

      // Send notification to all alt accounts
      if (banLengthMs >= 0) {
        const banExpires =
          ban && ban.expires > 0 ? new Date(ban.expires) : null;
        const banMessage =
          banLengthMs === 0 || banLengthMs === Infinity
            ? "You have been permanently banned."
            : `Ban expires on ${
                banExpires ? banExpires.toLocaleString() : "N/A"
              }.`;

        await routeUtils.createNotification(
          {
            content: `You have received a ${violationName} violation. ${banMessage}`,
            icon: "ban",
            link: `/user/${report.reportedUserId}`,
          },
          altAccountIds // Notify all alt accounts
        );
      }

      report.finalRuling = {
        violationId: violationId,
        violationName: violationName,
        violationCategory: violationDef.category || "Community",
        banType: finalRuling.banType,
        banLength: banLengthStr,
        banLengthMs: banLengthMs === 0 ? Infinity : banLengthMs,
        notes: finalRuling.notes || "",
      };
      report.linkedViolationTicketId = violationTicket
        ? violationTicket.id
        : null;
      report.linkedBanId = ban ? ban.id : null;
    } else if (warning) {
      if (!notes || !notes.trim()) {
        res.status(400).send("Decision summary is required.");
        return;
      }
      report.finalRuling = {
        warning: true,
        notes: notes.trim(),
      };
    } else {
      if (!notes || !notes.trim()) {
        res.status(400).send("Decision summary is required.");
        return;
      }
      report.finalRuling = {
        notes: notes.trim(),
      };
    }

    report.status = "complete";
    report.completedAt = Date.now();
    report.completedBy = userId;
    report.updatedAt = Date.now();

    // Auto-assign completing admin (reassign if assigned to different admin)
    autoAssignReportToAdmin(report, userId, "complete");

    report.history.push({
      status: "complete",
      changedBy: userId,
      timestamp: Date.now(),
      action: "completed",
      note: dismissed
        ? notes
          ? `Report dismissed - no violation. Notes: ${notes}`
          : "Report dismissed - no violation"
        : warning
        ? `Warning issued. Notes: ${notes}`
        : `Violation: ${violationName}`,
    });

    await report.save();

    // Create mod action
    await routeUtils.createModAction(
      userId,
      dismissed
        ? "Complete Report (Dismissed)"
        : warning
        ? "Complete Report (Warning)"
        : "Complete Report",
      [
        reportId,
        report.reportedUserId,
        report.finalRuling?.violationId || (warning ? "warning" : "dismissed"),
      ]
    );

    // Notify all reporters that their report has been completed (no link - reports are private)
    const reportedUserInfo = await getBasicUserInfo(report.reportedUserId);
    const reportedName = reportedUserInfo?.name || "a user";
    const reporterIds = routeUtils
      .getReportReporters(report)
      .map((r) => r.userId)
      .filter((id, i, arr) => arr.indexOf(id) === i);

    let verdictSentence;
    if (dismissed) {
      verdictSentence = "No violation was issued.";
    } else if (warning) {
      verdictSentence = "A warning was issued.";
    } else {
      const isPermanent = banLengthMs === 0;
      const banDuration = isPermanent
        ? "permanently"
        : `for ${banLengthStr}`;
      verdictSentence = `A violation was issued and the user has been ${finalRuling.banType} banned ${banDuration}.`;
    }

    await routeUtils.createNotification(
      {
        content: `Your report on ${reportedName} has been completed. ${verdictSentence}`,
        icon: "flag",
      },
      reporterIds
    );

    const completedReport = report.toJSON();
    await populateReportHistoryActorNames(completedReport, reportedUserInfo?.name);
    res.send({
      report: completedReport,
      violationTicket: violationTicket ? violationTicket.toJSON() : null,
      ban: ban ? ban.toJSON() : null,
    });
  } catch (e) {
    logger.error(e);
    errors.serverError(res, "Could not complete report. Please try again.");
  }
});

router.post("/reports/:id/reopen", async (req, res) => {
  try {
    const userId = await routeUtils.verifyLoggedIn(req);
    if (!(await routeUtils.verifyPermission(res, userId, "seeModPanel")))
      return;

    const reportId = req.params.id;
    const { newStatus } = req.body;

    const report = await models.Report.findOne({ id: reportId });
    if (!report) {
      res.status(404).send("Report not found.");
      return;
    }

    if (report.status !== "complete") {
      res.status(400).send("Only completed reports can be reopened.");
      return;
    }

    // Prevent reopening appealed reports
    if (report.status === "appealed") {
      res.status(400).send("Appealed reports cannot be reopened.");
      return;
    }

    const targetStatus = newStatus || "in-progress";
    if (!["open", "in-progress"].includes(targetStatus)) {
      res.status(400).send("New status must be 'open' or 'in-progress'.");
      return;
    }

    // If the report has a violation (not dismissed), remove the violation tickets and bans
    if (report.finalRuling && report.finalRuling.violationId) {
      const violationId = report.finalRuling.violationId;
      const banType = report.finalRuling.banType;

      // Find all violation tickets with this violationId
      const violationTickets = await models.ViolationTicket.find({
        violationId: violationId,
      });

      if (violationTickets.length > 0) {
        // Collect all linked ban IDs
        const linkedBanIds = violationTickets
          .map((ticket) => ticket.linkedBanId)
          .filter((id) => id != null);

        // Collect all user IDs (for site ban handling)
        const affectedUserIds = violationTickets
          .map((ticket) => ticket.userId)
          .filter((id, index, self) => self.indexOf(id) === index); // Unique

        // Unban: Delete the linked bans if they exist
        // This applies the same type of unban that was applied when the report was completed
        if (linkedBanIds.length > 0) {
          // Map ban type to database ban type (for reference)
          const banDbTypes = {
            forum: "forum",
            chat: "chat",
            game: "game",
            ranked: "playRanked",
            competitive: "playCompetitive",
            site: "site",
          };

          // Delete the linked bans by ID (more precise than deleting by type and userId)
          await models.Ban.deleteMany({
            id: { $in: linkedBanIds },
          }).exec();

          // Handle site bans - update User.banned flag (sessions were already cleared when banned)
          if (banType === "site") {
            await models.User.updateMany(
              { id: { $in: affectedUserIds } },
              { $set: { banned: false } }
            ).exec();
          }

          // Refresh user permissions cache for all affected users
          // This ensures permissions are updated after the unban
          for (const affectedUserId of affectedUserIds) {
            await redis.cacheUserPermissions(affectedUserId);
          }
        }

        // Delete the violation tickets
        await models.ViolationTicket.deleteMany({
          violationId: violationId,
        }).exec();
      }

      // Clear the linked violation ticket and ban IDs from the report
      report.linkedViolationTicketId = null;
      report.linkedBanId = null;
    }

    report.status = targetStatus;
    report.reopenedAt = Date.now();
    report.reopenedBy = userId;
    report.reopenedCount = (report.reopenedCount || 0) + 1;
    report.updatedAt = Date.now();

    // Auto-assign when reopening (unless reopening to "open")
    if (targetStatus === "open") {
      report.assignees = [];
    } else {
      // Auto-assign reopening admin (reassign if assigned to different admin)
      const previousAssignees = [...report.assignees];
      const hasOtherAssignees = report.assignees.some((id) => id !== userId);
      
      if (hasOtherAssignees) {
        // Reassign to current admin if assigned to different admin
        report.assignees = [userId];
        report.history.push({
          status: targetStatus,
          changedBy: userId,
          timestamp: Date.now(),
          action: "assignment",
          assigneesAdded: [userId],
          assigneesRemoved: previousAssignees.filter((id) => id !== userId),
        });
      } else if (!report.assignees.includes(userId)) {
        // Add current admin if not already assigned
        report.assignees = [userId];
        report.history.push({
          status: targetStatus,
          changedBy: userId,
          timestamp: Date.now(),
          action: "assignment",
          assigneesAdded: [userId],
          assigneesRemoved: [],
        });
      }
    }

    report.history.push({
      status: targetStatus,
      changedBy: userId,
      timestamp: Date.now(),
      action: "reopened",
      note: `Reopened from complete. Previous ruling: ${
        report.finalRuling ? report.finalRuling.violationName : "Dismissed"
      }`,
    });

    await report.save();

    // Notify previous assignees
    const previousAssignees = report.history
      .filter((h) => h.action === "assignment")
      .flatMap((h) => h.assigneesAdded || [])
      .filter((id, index, self) => self.indexOf(id) === index); // Unique

    for (const assigneeId of previousAssignees) {
      if (assigneeId !== userId) {
        await routeUtils.createNotification(
          {
            content: `Report #${report.id} has been reopened`,
            icon: "flag",
            link: `/mod/reports/${report.id}`,
          },
          [assigneeId]
        );
      }
    }

    res.sendStatus(200);
  } catch (e) {
    logger.error(e);
    errors.serverError(res, "Could not reopen report. Please try again.");
  }
});

router.post("/appeals/:id/approve", async (req, res) => {
  try {
    const userId = await routeUtils.verifyLoggedIn(req);
    if (!(await routeUtils.verifyPermission(res, userId, "seeModPanel")))
      return;

    const appealId = req.params.id;
    const { notes } = req.body;

    const appeal = await models.Appeal.findOne({ id: appealId });
    if (!appeal) {
      res.status(404).send("Appeal not found.");
      return;
    }

    if (appeal.status !== "pending") {
      res.status(400).send("Appeal has already been reviewed.");
      return;
    }

    // Get the violation ticket
    const violationTicket = await models.ViolationTicket.findOne({
      id: appeal.violationTicketId,
    });

    if (!violationTicket) {
      res.status(404).send("Violation ticket not found.");
      return;
    }

    // Get the original report being appealed
    const originalReport = await models.Report.findOne({
      id: appeal.reportId,
    });

    if (!originalReport) {
      res.status(404).send("Original report not found.");
      return;
    }

    // Mark violation ticket as appealed (this removes it from rap sheet)
    violationTicket.appealed = true;
    violationTicket.appealedAt = Date.now();
    violationTicket.appealedBy = userId;
    await violationTicket.save();

    // Remove the active ban associated with this violation
    if (violationTicket.linkedBanId) {
      await models.Ban.deleteMany({
        id: violationTicket.linkedBanId,
      }).exec();

      // Handle site bans - update User.banned flag
      if (violationTicket.banType === "site") {
        await models.User.updateOne(
          { id: violationTicket.userId },
          { $set: { banned: false } }
        ).exec();
      }

      // Refresh user permissions cache
      await redis.cacheUserPermissions(violationTicket.userId);
    }

    // Update appeal
    appeal.status = "approved";
    appeal.reviewedBy = userId;
    appeal.reviewedAt = Date.now();
    appeal.reviewNotes = notes || "";
    appeal.updatedAt = Date.now();
    await appeal.save();

    // Change original report status to "appealed"
    originalReport.status = "appealed";
    originalReport.updatedAt = Date.now();
    originalReport.history.push({
      status: "appealed",
      changedBy: userId,
      timestamp: Date.now(),
      action: "appealed",
      note: notes || "Appeal approved - violation removed",
    });
    await originalReport.save();

    // Complete the appeal report (the report created for the appeal)
    const appealReport = await models.Report.findOne({
      linkedAppealId: appealId,
    });

    if (appealReport) {
      autoAssignReportToAdmin(appealReport, userId, "complete");
      appealReport.status = "complete";
      appealReport.completedAt = Date.now();
      appealReport.completedBy = userId;
      appealReport.updatedAt = Date.now();
      appealReport.finalRuling = {
        notes: notes || "Appeal approved - violation removed",
      };
      appealReport.history.push({
        status: "complete",
        changedBy: userId,
        timestamp: Date.now(),
        action: "completed",
        note: "Appeal approved - violation removed",
      });
      await appealReport.save();
    }

    // Send notification to user
    await routeUtils.createNotification(
      {
        content: `Your appeal has been approved. ${notes ? `Notes: ${notes}` : "The violation has been removed from your record."}`,
        icon: "check-circle",
        link: `/user/${appeal.userId}`,
      },
      [appeal.userId]
    );

    // Create mod action
    await routeUtils.createModAction(userId, "Approve Appeal", [
      appealId,
      appeal.reportId,
      appeal.violationTicketId,
    ]);

    res.send({ appeal, violationTicket, originalReport });
  } catch (e) {
    logger.error(e);
    errors.serverError(res, "Could not approve appeal. Please try again.");
  }
});

router.post("/appeals/:id/reject", async (req, res) => {
  try {
    const userId = await routeUtils.verifyLoggedIn(req);
    if (!(await routeUtils.verifyPermission(res, userId, "seeModPanel")))
      return;

    const appealId = req.params.id;
    const { notes } = req.body;

    const appeal = await models.Appeal.findOne({ id: appealId });
    if (!appeal) {
      res.status(404).send("Appeal not found.");
      return;
    }

    if (appeal.status !== "pending") {
      res.status(400).send("Appeal has already been reviewed.");
      return;
    }

    // Update appeal
    appeal.status = "rejected";
    appeal.reviewedBy = userId;
    appeal.reviewedAt = Date.now();
    appeal.reviewNotes = notes || "";
    appeal.updatedAt = Date.now();
    await appeal.save();

    // Complete the appeal report (the report created for the appeal)
    const appealReport = await models.Report.findOne({
      linkedAppealId: appealId,
    });

    if (appealReport) {
      autoAssignReportToAdmin(appealReport, userId, "complete");
      appealReport.status = "complete";
      appealReport.completedAt = Date.now();
      appealReport.completedBy = userId;
      appealReport.updatedAt = Date.now();
      appealReport.finalRuling = {
        notes: notes || "Appeal rejected - violation upheld",
      };
      appealReport.history.push({
        status: "complete",
        changedBy: userId,
        timestamp: Date.now(),
        action: "completed",
        note: "Appeal rejected - violation upheld",
      });
      await appealReport.save();
    }

    // Send notification to user
    await routeUtils.createNotification(
      {
        content: `Your appeal has been rejected. ${notes ? `Notes: ${notes}` : "The violation remains on your record."}`,
        icon: "times-circle",
        link: `/user/${appeal.userId}`,
      },
      [appeal.userId]
    );

    // Create mod action
    await routeUtils.createModAction(userId, "Reject Appeal", [
      appealId,
      appeal.reportId,
      appeal.violationTicketId,
    ]);

    res.send({ appeal });
  } catch (e) {
    logger.error(e);
    errors.serverError(res, "Could not reject appeal. Please try again.");
  }
});

router.post("/reports/:id/rule", async (req, res) => {
  try {
    const userId = await routeUtils.verifyLoggedIn(req);
    if (!(await routeUtils.verifyPermission(res, userId, "seeModPanel")))
      return;

    const reportId = req.params.id;
    const { rule } = req.body;

    if (!rule) {
      res.status(400).send("Rule is required.");
      return;
    }

    // Validate rule exists
    try {
      const { violationDefinitions } = require("../data/violations");
      const validRule = violationDefinitions.find((r) => r.name === rule);
      if (!validRule) {
        res.status(400).send("Invalid rule selected.");
        return;
      }
    } catch (e) {
      // If rules file doesn't exist, skip validation
      logger.warn("Could not validate rule:", e);
    }

    const report = await models.Report.findOne({ id: reportId });
    if (!report) {
      res.status(404).send("Report not found.");
      return;
    }

    // Don't allow changing rule if report is already complete
    if (report.status === "complete") {
      res.status(400).send("Cannot change rule on completed reports.");
      return;
    }

    const oldRule = report.rule;
    report.rule = rule;
    report.updatedAt = Date.now();

    report.history.push({
      status: report.status,
      changedBy: userId,
      timestamp: Date.now(),
      action: "rule_change",
      note: `Changed rule from "${oldRule}" to "${rule}"`,
    });

    await report.save();

    // Create mod action
    await routeUtils.createModAction(userId, "Update Report Rule", [
      reportId,
      oldRule,
      rule,
    ]);

    res.send({ report });
  } catch (e) {
    logger.error(e);
    errors.serverError(res, "Could not update rule. Please try again.");
  }
});

router.post("/awardHearts", async (req, res) => {
  try {
    var userId = await routeUtils.verifyLoggedIn(req);
    var userIdToAward = String(req.body.userId);
    var quantity = Number(req.body.quantity);
    var heartType = String(req.body.heartType);
    var perm = "awardTrophy";

    if (!(await routeUtils.verifyPermission(res, userId, perm))) return;

    if (!userIdToAward) {
      errors.badRequest(res, "User is required.");
      return;
    }

    if (isNaN(quantity) || quantity < 1) {
      errors.badRequest(res, "Quantity must be a positive number.");
      return;
    }

    if (heartType !== "gold") {
      errors.badRequest(res, "Only gold hearts can be adjusted.");
      return;
    }

    var userToAward = await models.User.findOne({
      id: userIdToAward,
      deleted: false,
    }).select("_id");

    if (!userToAward) {
      errors.notFound(res, "User does not exist.");
      return;
    }

    await models.User.updateOne(
      { id: userIdToAward },
      { $inc: { goldHearts: quantity } }
    ).exec();

    await redis.cacheUserInfo(userIdToAward, true);

    routeUtils.createModAction(userId, "Award Hearts", [
      userIdToAward,
      heartType,
      String(quantity),
    ]);
    res.sendStatus(200);
  } catch (e) {
    logger.error(e);
    errors.serverError(res, "Could not award hearts. Please try again.");
  }
});

router.post("/revokeHearts", async (req, res) => {
  try {
    var userId = await routeUtils.verifyLoggedIn(req);
    var userIdToRevoke = String(req.body.userId);
    var quantity = Number(req.body.quantity);
    var heartType = String(req.body.heartType);
    var perm = "awardTrophy";

    if (!(await routeUtils.verifyPermission(res, userId, perm))) return;

    if (!userIdToRevoke) {
      errors.badRequest(res, "User is required.");
      return;
    }

    if (isNaN(quantity) || quantity < 1) {
      errors.badRequest(res, "Quantity must be a positive number.");
      return;
    }

    if (heartType !== "gold") {
      errors.badRequest(res, "Only gold hearts can be adjusted.");
      return;
    }

    var userToRevoke = await models.User.findOne({
      id: userIdToRevoke,
      deleted: false,
    }).select("_id");

    if (!userToRevoke) {
      errors.notFound(res, "User does not exist.");
      return;
    }

    // Get current heart count to prevent negative values
    const currentHearts = await models.User.findOne({
      id: userIdToRevoke,
    }).select("goldHearts");
    
    const currentValue = currentHearts.goldHearts || 0;
    const newValue = Math.max(0, currentValue - quantity);
    
    await models.User.updateOne(
      { id: userIdToRevoke },
      { $set: { goldHearts: newValue } }
    ).exec();

    await redis.cacheUserInfo(userIdToRevoke, true);

    routeUtils.createModAction(userId, "Revoke Hearts", [
      userIdToRevoke,
      heartType,
      String(quantity),
    ]);
    res.sendStatus(200);
  } catch (e) {
    logger.error(e);
    errors.serverError(res, "Could not revoke hearts. Please try again.");
  }
});

module.exports = router;
