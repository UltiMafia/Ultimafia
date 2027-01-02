require("dotenv").config();
const { parseArgs, backfillSkillRatings } = require("./backfillSkillRatings");

// One-off migration for removing inactivity decay from skill ratings.
// A full replay is required because decay was baked into stored ratings at
// every game update, and production MongoDB no longer holds every old game.
// Export the SQLite archive first:
//
//   python3 scripts/export_skill_rating_archive.py /path/to/mafia.db \
//       -o skill-rating-archive.jsonl.gz
//
// Then preview and run this migration:
//
//   node migrations/recalculateSkillRatingsNoDecay.js \
//       --archive=skill-rating-archive.jsonl.gz --dry-run
//   node migrations/recalculateSkillRatingsNoDecay.js \
//       --archive=skill-rating-archive.jsonl.gz
async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.error) {
    console.error(options.error);
    process.exitCode = 1;
    return;
  }
  if (options.help) {
    console.log(
      "Usage: node migrations/recalculateSkillRatingsNoDecay.js --archive=<file.jsonl[.gz]> [--dry-run]\n" +
        "Replays every rated Mafia game from the SQLite archive export (plus surviving Mongo games) " +
        "chronologically without inactivity decay, rebuilding skill ratings, rating history, " +
        "faction priors, and game deltas."
    );
    return;
  }
  if (!options.archive) {
    console.error(
      "Missing --archive=<file.jsonl[.gz]>. Production prunes old games, so the SQLite archive " +
        "export is required for a complete recalculation. See scripts/export_skill_rating_archive.py."
    );
    process.exit(1);
  }
  const fs = require("fs");
  if (!fs.existsSync(options.archive) || fs.statSync(options.archive).size === 0) {
    console.error(
      `Archive file ${options.archive} does not exist or is empty; refusing to recalculate ratings.`
    );
    process.exit(1);
  }

  const db = require("../db/db");
  await db.promise;
  try {
    await backfillSkillRatings(options);
  } finally {
    const mongoose = require("mongoose");
    await mongoose.disconnect();
  }
}

if (require.main === module) {
  main().catch((err) => {
    console.error("Skill-rating recalculation failed:", err);
    process.exit(1);
  });
}

module.exports = { main };
