const axios = require("axios");
const fs = require("fs");
const path = require("path");
const Random = require("../lib/Random");
const constants = require("../data/constants");
const DailyChallengeData = require("../data/DailyChallenge");
const roleData = require("../data/roles");
const models = require("../db/models");
const redis = require("./redis");
const competitive = require("./competitive");
const logger = require("./logging")(".");
const routeUtils = require("../routes/utils");

function createJobs() {
  let competitiveTickRunning = false;
  const jobs = {
    recordLastActive: {
      run: async function () {
        try {
          var lastActive = await redis.getAllLastActive();

          for (let userId in lastActive) {
            await models.User.updateOne(
              { id: userId },
              { $set: { lastActive: lastActive[userId] } }
            ).exec();

            await models.Friend.updateMany(
              { friendId: userId },
              { $set: { lastActive: lastActive[userId] } }
            ).exec();
          }

          await redis.removeStaleUsers();
        } catch (e) {
          logger.error(e);
        }
      },
      interval: 1000 * 60 * 5,
    },
    expireBans: {
      run: async function () {
        try {
          var now = Date.now();
          var bans = await models.Ban.find({
            expires: { $lt: now },
            auto: false,
          }).select("userId auto type");
          var unbanUserIds = bans.map((b) => b.userId);

          if (unbanUserIds.length == 0) return;

          // Clear users.banned only when no other site ban outlives this
          // run: a user can have an earlier site ban end while a later one is
          // still running. (Bans matched above are deleted below.)
          for (let ban of bans)
            if (
              ban.type == "site" &&
              !(await models.Ban.exists({
                userId: ban.userId,
                type: "site",
                $or: [{ expires: { $gte: now } }, { expires: 0, auto: { $ne: false } }],
              }))
            )
              await models.User.updateOne(
                { id: ban.userId },
                { banned: false }
              ).exec();

          await models.Ban.deleteMany({
            expires: { $lt: now },
            auto: false,
          }).exec();
          await routeUtils.createNotification(
            {
              content: "Your ban has expired.",
              icon: "ban",
            },
            unbanUserIds
          );

          for (let userId of unbanUserIds)
            await redis.cacheUserPermissions(userId);
        } catch (e) {
          logger.error(e);
        }
      },
      interval: 1000 * 60 * 5,
    },
    expireGames: {
      run: async function () {
        try {
          let oldGames = await models.Game.find({
            endTime: { $lt: Date.now() - 1000 * 60 * 60 * 24 * 30 },
          }).select("_id id players");

          for (let game of oldGames) {
            var archivedGame = await models.ArchivedGame.findOne({
              game: game._id,
            }).select("user game");
            if (archivedGame) {
              // Don't expire games that have been archived by someone
              continue;
            }

            for (let player of game.players)
              models.User.updateOne(
                { id: player },
                { $pull: { games: game._id } }
              ).exec();

            models.Game.deleteOne({ _id: game._id }).exec();
          }
        } catch (e) {
          logger.error(e);
        }
      },
      interval: 1000 * 60 * 10,
    },
    refreshDailyChallenges: {
      run: async function () {
        const now = Date.now();

        let refreshes = await models.DailyChallengeRefresh.find({
          when: { $lt: now },
        });
        for (let refresh of refreshes) {
          //let  Object.entries(DailyChallengeData);

          let tierOne = Random.randArrayVal(
            Object.entries(DailyChallengeData)
              .filter((c) => c[1].tier == 1)
              .map((c) => [c[1].ID, 0, c[1].extraData || null])
          );
          let tierTwo = Random.randArrayVal(
            Object.entries(DailyChallengeData)
              .filter((c) => c[1].tier == 2)
              .map((c) => [c[1].ID, 0, c[1].extraData || null])
          );
          let tierThree = Random.randArrayVal(
            Object.entries(DailyChallengeData)
              .filter((c) => c[1].tier == 3)
              .map((c) => [c[1].ID, 0, c[1].extraData || null])
          );
          //let tierFour = Random.randArrayVal(Object.entries(DailyChallengeData).filter((c) => c[1].tier == 4));
          //Format is [ID, progress, extraData]
          let Challenges = [tierOne, tierTwo, tierThree];
          for (let c of Challenges) {
            if (c[2] != null) {
              if (c[2] == "Game Type") {
                c[2] = Random.randArrayVal(constants.gameTypes);
              } else if (c[2] == "Role Name") {
                c[2] = Random.randArrayVal(
                  Object.entries(roleData.Mafia)
                    .filter(
                      (role) =>
                        role[1].alignment != "Event" && role[0] != "Host"
                    )
                    .map((role) => role[0])
                );
              }
            }
          }
          Challenges = Challenges.map((p) => `${p[0]}:${p[1]}:${p[2]}`);

          let users = await models.User.find({ deleted: false }).select(
            "id -_id"
          );

          for (let userId of users) {
            let result1 = await models.User.updateOne(
              { id: userId.id },
              {
                $set: {
                  dailyChallenges: Challenges,
                },
              }
            ).exec();

            if (result1.modifiedCount === 0) {
              console.warn(
                `Failed to refresh daily challenges for userId[${userId.id}]`
              );
            }
            await redis.cacheUserInfo(userId.id, true);
          }
          const result2 = await models.DailyChallengeRefresh.deleteOne({
            when: { $lt: now },
          }).exec();
          if (result2.deletedCount === 0) {
            console.warn(
              `Failed to delete daily Challenge refresh for userId[]`
            );
          }
          /*
          let dailyRefreshNew = await models.DailyChallengeRefresh.select("_id");
          if (!dailyRefreshNew) {
            dailyRefreshNew = new models.DailyChallengeRefresh({
              when: Date.now() + constants.dailyChallengesRefreshIntervalMillis,
            });
            await dailyRefreshNew.save();
          }
          */
        }
      },
      interval: 1000 * 60,
    },
    expireLeavePenalties: {
      run: async function () {
        const now = Date.now();

        let leavePenalties = await models.LeavePenalty.find({
          expiresOn: { $lt: now },
        }).select("userId type");
        for (let leavePenalty of leavePenalties) {
          const userId = leavePenalty.userId;

          // Remove the penalty, thereby resetting the penalty level back to default
          const result2 = await models.LeavePenalty.deleteOne({
            userId: userId,
          }).exec();
          if (result2.deletedCount === 0) {
            console.warn(
              `Failed to delete leave penalty for userId[${userId}]`
            );
          }
        }
      },
      interval: 1000 * 60 * 10,
    },
    gamesWebhook: {
      run: async function () {
        try {
          if (process.env.WEBHOOK_URL == null) return;

          var games = await redis.getOpenPublicGames();

          for (let game of games) {
            if (!game.webhookPublished) {
              await redis.gameWebhookPublished(game.id);
              await axios.post(process.env.WEBHOOK_URL, {
                username: "EpicMafia",
                content: `New ${game.type} game created: https://epicmafia.org/game/${game.id}`,
              });
            }
          }
        } catch (e) {
          logger.error(e);
        }
      },
      interval: 1000 * 10,
    },
    cryptoInvoicePoll: {
      run: async function () {
        const cryptoPayments = require("./cryptoPayments");
        await cryptoPayments.pollPendingInvoices();
      },
      interval: 1000 * 60,
    },
    githubContributions: {
      run: async function () {
        await require("./githubContributions").syncIfDue();
      },
      interval: 1000 * 60 * 60,
    },
    competitivePeriodic: {
      run: async function () {
        // Only the www process accounts rounds; never overlap two ticks.
        if (competitiveTickRunning) return;
        competitiveTickRunning = true;
        try {
          await competitive.progressCompetitive();
          await competitive.accountCompetitiveRounds();
        } catch (e) {
          logger.error(e);
        } finally {
          competitiveTickRunning = false;
        }
      },
      interval: 1000 * 300,
    },
  };
  return jobs;
}

module.exports = function () {
  const jobs = createJobs();
  for (let jobName in jobs) {
    jobs[jobName].run();
    setInterval(jobs[jobName].run, jobs[jobName].interval);
  }
};
module.exports.createJobs = createJobs;
