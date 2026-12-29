const fs = require("node:fs/promises");

let snapshot;

function recap({ players, ...coverage }, id) {
  return Object.hasOwn(players, id) ? { ...coverage, ...players[id] } : null;
}

// A case may combine several submissions, even across a year boundary.
function countReports(reports, id, start, end) {
  let filed = 0;
  let received = 0;
  for (const report of reports) {
    const submissions = report.reporters?.length
      ? report.reporters
      : [{ userId: report.reporterId, submittedAt: report.createdAt }];
    for (const { userId, submittedAt } of submissions) {
      if (!(submittedAt >= start && submittedAt < end)) continue;
      if (userId === id) filed++;
      if (report.reportedUserId === id) received++;
    }
  }
  return { filed, received };
}

async function load(id, models) {
  if (!process.env.WRAPPED_PATH) return null;
  snapshot ??= JSON.parse(await fs.readFile(process.env.WRAPPED_PATH, "utf8"));
  const data = recap(snapshot, id);
  if (!data) return null;
  const start = Date.UTC(data.year, 0, 1);
  const end = Date.UTC(data.year + 1, 0, 1);
  const [reports, violations] = await Promise.all([
    models.Report.find({
      createdAt: { $lt: end },
      $or: [{ reporterId: id }, { reportedUserId: id }, { "reporters.userId": id }],
    }).select("reporterId reportedUserId reporters.userId reporters.submittedAt createdAt -_id").lean(),
    models.ViolationTicket.countDocuments({ userId: id, createdAt: { $gte: start, $lt: end } }),
  ]);
  return { ...data, moderation: { violations, ...countReports(reports, id, start, end) } };
}

module.exports = { load, recap, countReports };
