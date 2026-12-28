// Permissions on visible mod commands that take a userId argument. These are
// the commands ModerationSideDrawer offers on a user profile. Keep in sync
// with commands.js; this lets the profile show the drawer trigger without
// loading commands.js until the trigger is used.
export const PROFILE_MOD_COMMAND_PERMS = [
  "giveGroup",
  "viewPerms",
  "resetBirthdayLimit",
  "ban",
  "unban",
  "givePermissions",
  "forceSignOut",
  "clearUserContent",
  "approveGameBlocks",
  "changeUsersName",
  "lockUserProfile",
  "awardTrophy",
  "awardStamp",
  "whitelist",
  "kick",
  "approveRanked",
  "approveCompetitive",
  "manageCompetitive",
  "approveGithubLinks",
];

export function hasProfileModCommands(perms) {
  return PROFILE_MOD_COMMAND_PERMS.some((perm) => perms?.[perm]);
}
