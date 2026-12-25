const models = require("../db/models");

// Pair exceptions belong to authenticated accounts, not to an IP or device.
// Never apply one to an anonymous observation or suppress the account itself.
async function getUnlinkedAccountIds(userId) {
  if (!userId) return [];
  const [unlinks, links] = await Promise.all([
    models.AccountUnlink.find({ members: userId }).select("members -_id").lean(),
    models.ManualAccountLink.find({ members: userId }).select("members -_id").lean(),
  ]);
  // Explicit manual links take precedence if both records temporarily exist.
  const linkedIds = new Set(links.flatMap((link) => link.members));
  return [...new Set(unlinks.flatMap((link) => link.members))]
    .filter((id) => id !== userId && !linkedIds.has(id));
}

module.exports = { getUnlinkedAccountIds };
