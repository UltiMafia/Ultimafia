const dotenv = require("dotenv").config();
const shortid = require("shortid");
const models = require("../db/models");
const sockets = require("../lib/sockets");
const utils = require("../lib/Utils");
const db = require("../db/db");
const redis = require("../modules/redis");
const routeUtils = require("../routes/utils");
const constants = require("../data/constants");
const logger = require("../modules/logging")("games");
const User = require("./core/User");
const { removeSpaces } = require("./core/Utils");
const publisher = redis.client.duplicate();
const axios = require("axios");
const gameContext = require("../modules/gameContext");
const pushNotifications = require("../modules/pushNotifications");
const gameEventLog = require("../modules/gameEventLog");
const { devApiEnabled } = require("../modules/devApi/policy");
const guestPolicy = require("../modules/guestPolicy");
const { isBlockedIP } = require("../modules/blockedIpRange");

const serverId = Number(process.env.NODE_APP_INSTANCE) || 0;
const port = Number(process.env.GAME_PORT || "3010") + serverId;
const server = new sockets.SocketServer(port);

var games = {};
var deprecated = false;
var retiring = false;

const postgameChannel = `postgameLeave:${process.env.REDIS_DB || 0}`;

async function leavePreviousPostgame(gameId, userId) {
  const game = games[gameId];
  if (!game) {
    await publisher.publishAsync(postgameChannel, JSON.stringify({ gameId, userId }));
    return;
  }
  const player = game.findJoinedPlayer({ id: userId });
  if (!game.finished || game.postgameOver || !player || player.left) return;
  player.transferredSeat = true;
  await game.userLeave(userId);
}

(async function () {
  try {
    const subscriber = redis.client.duplicate();
    subscriber.on("message", async (_, message) => {
      try {
        const { gameId, userId } = JSON.parse(message);
        if (games[gameId]) await leavePreviousPostgame(gameId, userId);
      } catch (error) {
        logger.error(error);
      }
    });
    subscriber.subscribe(postgameChannel);
    await redis.registerGameServer(port);
    await publisher.publish("gamePorts", port);
    await db.promise;

    const wrapOnClose = (msg) => {
      console.log(`Calling *onClose* with msg: ${msg}`);
      onClose();
    };

    const handleError = async (e) => {
      var stack = e.stack.split("\n").slice(0, 6).join("\n");

      if (process.env.DISCORD_ERROR_HOOK === undefined) {
        console.log("Error: " + e);
        return;
      }

      const store = gameContext.getStore();
      const gameId = store?.gameId;
      const game = gameId ? games[gameId] : null;
      const setupBlock = game?.setup?.id
        ? `\nSetup: ${game.setup.name} (${game.setup.id})`
        : "";
      const gameLink = gameId
        ? `\nGame Link: ${process.env.BASE_URL}/game/${gameId}/review`
        : "";
      const playerSummary = game?.getPlayerSummary?.();
      const playerBlock = playerSummary
        ? `\nState: ${game.getStateName()}\nPlayers:\n\`\`\`\n${playerSummary}\n\`\`\``
        : "";

      const discordAlert = JSON.parse(process.env.DISCORD_ERROR_HOOK);
      try {
        await axios({
          method: "post",
          url: discordAlert.hook,
          data: {
            content: `Error stack: \`\`\` ${stack}\`\`\`${setupBlock}${gameLink}${playerBlock}`,
            username: "Errorbot",
            thread_name: `Game Error! ${e.message.split("'", "\n")[0]}`,
          },
        });
      } catch (e) {
        console.log("Error throwing error! " + e);
      }
    };

    const errorHandle = (e) => {
      logger.error(e);
      handleError(e);
    };

    process
      .on("unhandledRejection", (err) => errorHandle(err))
      .on("uncaughtException", (err) => errorHandle(err))
      .on("exit", () => wrapOnClose("exit"))
      .on("SIGINT", () => wrapOnClose("SIGINT"))
      .on("SIGUSR1", () => wrapOnClose("SIGUSR1"))
      .on("SIGUSR2", () => wrapOnClose("SIGUSR2"));

    clearBrokenGames();

    sockets.setFrameHook((frameInfo) => {
      const game = games[frameInfo.socket.gameId];
      if (game) gameEventLog.frame(game, frameInfo);
    });

    server.on("connection", (socket) => {
      try {
        var user;

        socket.logId = shortid.generate();
        socket.send("connected", { serverAuthentication: true, leaveRequestIds: true });

        socket.on("auth", async (token) => {
          try {
            if (user) return;

            const userId = await redis.authenticateToken(String(token));
            if (!userId) return;
            const evidence = (await redis.getAuthTokenEvidence(String(token))) || {};

            const maxOwnedCustomEmotes =
              constants.maxOwnedCustomEmotes +
              constants.maxOwnedCustomEmotesExtra;
            const maxOwnedCustomStickers = constants.maxOwnedCustomStickers;

            user = await models.User.findOne({
              id: userId,
              deleted: false,
            })
              .select(
                "id name avatar deathSound deathSoundExt settings customEmotes customStickers dev itemsOwned rankedCount competitiveCount stats achievements playedGame birthday referrer dailyChallenges dailyChallengesCompleted guest"
              )
              .populate([
                {
                  path: "customEmotes",
                  select: "id extension name -_id",
                  options: { limit: maxOwnedCustomEmotes },
                },
                {
                  path: "customStickers",
                  select: "id extension name -_id",
                  options: { limit: maxOwnedCustomStickers },
                },
              ]);

            if (!user) {
              user = null;
              return;
            }

            if (!(await routeUtils.verifyPermission(userId, "playGame"))) {
              socket.send("banned");
              socket.terminate();
              return;
            }

            user = user.toObject();
            user.dev =
              user.dev ||
              (devApiEnabled() &&
                (await routeUtils.verifyPermission(userId, "devApi")));
            user.socket = socket;
            user.settings = user.settings || {};
            // Connection evidence comes from the HTTP /connect call that minted
            // this token. It drives the guest-vs-account seat priority rule and
            // binds this token to the one game/mode that /connect authorized.
            user.guest = !!user.guest;
            user.ip = evidence.ip || null;
            user.fingerprint = evidence.fingerprint || null;
            user.restrictDigest = typeof evidence.restrictDigest === "string" ? evidence.restrictDigest : null;
            user.authGameId = typeof evidence.gameId === "string" ? evidence.gameId : null;
            user.joinMode = typeof evidence.joinMode === "string" ? evidence.joinMode : null;
            utils.remapCustomEmotes(user, userId);
            utils.remapCustomStickers(user, userId);

            // Load vanity URL
            const vanityUrl = await models.VanityUrl.findOne({
              userId: userId,
            }).select("url -_id");
            user.vanityUrl = vanityUrl?.url;

            user = new User(user);

            socket.send("authSuccess");
          } catch (e) {
            logger.error(e);
          }
        });

        socket.on("join", async (info) => {
          try {
            const gameId = String(info.gameId);
            const game = games[gameId];

            if (!game || !(await redis.gameExists(gameId))) {
              socket.send("error", "Unable to join game.");
              return;
            }

            // Guests are persistent guest accounts (created by /api/auth/guest)
            // and authenticate with a token exactly like full accounts, so the
            // old unauthenticated guest-id join path is gone.
            if (!user || !user.id) return;
            const wantsSpectate = info.spectate === true || info.spectate === "true";
            const wantsBot = !!(user.dev && info.isBot);
            const allowedModes = ["play", "spectate", "reconnect", "bot"];
            if (user.authGameId !== gameId || !allowedModes.includes(user.joinMode)) {
              socket.send("error", "Unable to join game.");
              return;
            }
            if (wantsBot) {
              if (user.joinMode !== "bot") {
                socket.send("error", "Unable to join game.");
                return;
              }
            } else if (user.joinMode === "play" && wantsSpectate) {
              socket.send("error", "Unable to join game.");
              return;
            } else if (user.joinMode === "spectate" && !wantsSpectate) {
              socket.send("error", "Unable to join game.");
              return;
            }
            var isBot = wantsBot;

            if (isBot) {
              user.id = shortid.generate();
              user.name = null;
              user.avatar = false;
            }

            if (user.guest && !isBot) {
              const currentGameId = await redis.inGame(user.id);
              const rejoiningSameGame = currentGameId === gameId;
              if (!rejoiningSameGame && user.joinMode !== "spectate" && !guestPolicy.guestsAllowedInGame(game)) {
                socket.send(
                  "error",
                  game.competitive
                    ? "Competitive games require an account. Sign in to play."
                    : "You cannot join this game as a guest."
                );
                return;
              }
              if (!rejoiningSameGame) {
                const guestDoc = await models.User.findOne({
                  id: user.id,
                  deleted: false,
                })
                  .select("guestGamesPlayed")
                  .lean();
                if (
                  guestDoc &&
                  user.joinMode !== "spectate" &&
                  !game.isTutorial() &&
                  Number(guestDoc.guestGamesPlayed || 0) >= constants.guestGameLimit
                ) {
                  socket.send("error", guestPolicy.guestLimitMessage());
                  return;
                }
              }
              // VPN/hosting refusal always applies; the blocked mobile carrier
              // range only blocks new joins, not a guest already in this game.
              const network = await guestPolicy.checkGuestNetwork(user.ip);
              if (network.blocked) {
                socket.send("error", guestPolicy.guestNetworkBlockMessage(network));
                return;
              }
              if (!rejoiningSameGame && user.ip && isBlockedIP(user.ip)) {
                socket.send("error", "Guest play is not available from this network. Please sign in.");
                return;
              }
            }

            if (game.scheduled) {
              if (Date.now() < game.scheduled) {
                socket.send("error", "Scheduled game has not started yet.");
                return;
              } else if (
                Date.now() <
                game.scheduled + constants.gameReserveTime
              ) {
                var reservations = await redis.getGameReservations(
                  gameId,
                  0,
                  game.setup.total - game.players.length
                );

                if (reservations.indexOf(user.id) == -1) {
                  socket.send(
                    "error",
                    `All spots are currently filled or reserved. If the game does not fill soon then reservations will be released.`
                  );
                  return;
                } else await redis.unreserveGame(user.id, gameId);
              }
            }

            socket.gameId = gameId;
            socket.logUserId = user.id;
            game.userJoin(user, {
              isBot: isBot,
              spectate: wantsSpectate,
            });
          } catch (e) {
            logger.error(e);
          }
        });

        // Push subscription for the "game is starting" notification. It rides the
        // game socket rather than an HTTP route because the notification is sent
        // from this process, so the subscription may as well live here -- no
        // cross-process lookup, nothing to persist.
        socket.on("pushSubscribe", (subscription) => {
          try {
            if (!user || !user.id || user.guestId) return;

            const accepted = pushNotifications.register(user.id, subscription);
            socket.send("pushSubscribeResult", { accepted });
          } catch (e) {
            logger.error(e);
          }
        });

        socket.on("pushUnsubscribe", (info) => {
          try {
            if (!user || !user.id) return;

            pushNotifications.unregister(user.id, info && info.endpoint);
          } catch (e) {
            logger.error(e);
          }
        });

        // The main server authenticating as a server
        socket.on("authAsServer", async (token) => {
          try {
            if (token == process.env.LOAD_BALANCER_KEY) {
              socket.isServer = true;
              socket.send("serverAuthenticated");
            }
          } catch (e) {
            logger.error(e);
          }
        });

        // The main server attempting to create a game
        socket.on("createGame", async (data) => {
          try {
            if (!socket.isServer)
              throw new Error("Not authenticated as server");

            const Game = require(`./types/${removeSpaces(data.gameType)}/Game`);

            games[data.gameId] = new Game({
              id: data.gameId,
              hostId: data.hostId,
              port: port,
              settings: data.settings,
            });
            await games[data.gameId].init();

            socket.send("gameCreated", data.gameId);
          } catch (e) {
            logger.error(e);
            socket.send("gameCreateError", {
              gameId: data.gameId,
              error: e.message,
            });
          }
        });

        // The main server making a player leave a game
        socket.on("leaveGame", async (data) => {
          try {
            if (!socket.isServer)
              throw new Error("Not authenticated as server.");

            const gameId = await redis.inGame(data.userId);
            if (data.gameId && gameId !== data.gameId) {
              socket.send("gameLeft", data.requestId || data.userId);
              return;
            }
            const game = games[gameId];

            if (!game)
              throw new Error(
                `User ${data.userId} unable to leave game ${gameId}.`
              );

            // Reply once the leave is done, so the site never sees the
            // player still in this game right after "left" (Play again).
            await game.userLeave(data.userId);
            // userLeave can be a no-op when Redis still lists a player that
            // the in-memory game no longer knows about.
            await redis.leaveGame(data.userId, gameId);
            socket.send("gameLeft", data.requestId || data.userId);
          } catch (e) {
            logger.error(e);
            socket.send("gameLeaveError", {
              requestId: data.requestId,
              userId: data.userId,
              error: e.message,
            });
          }
        });

        // The main server removing a user from every game they spectate
        socket.on("kickSpectator", (data) => {
          try {
            if (!socket.isServer)
              throw new Error("Not authenticated as server.");

            for (const game of Object.values(games))
              for (const spectator of [...game.spectators])
                if (spectator.user.id === data.userId)
                  game.kickSpectator(spectator);
          } catch (e) {
            logger.error(e);
          }
        });

        socket.on("devControl", async (data) => {
          const reply = (result) =>
            socket.send("devControlResult", { requestId: data.requestId, ...result });
          try {
            if (!socket.isServer)
              throw new Error("Not authenticated as server.");

            const game = games[String(data.gameId)];
            if (!game) throw new Error("Game not found.");

            reply({ ok: true, result: game.runDevControl(String(data.command), data.args) });
          } catch (e) {
            reply({ ok: false, error: e.message });
          }
        });

        // The main server canceling a game
        socket.on("cancelGame", async (data) => {
          try {
            if (!socket.isServer)
              throw new Error("Not authenticated as server.");

            const game = games[data.gameId];

            if (!game) throw new Error(`Unable to cancel game ${data.gameId}.`);

            await game.cancel();
            socket.send("gameLeft", data.userId);
          } catch (e) {
            logger.error(e);
            socket.send("gameLeaveError", {
              userId: data.userId,
              error: e.message,
            });
          }
        });

        // The main server telling us a finished game was rehosted
        socket.on("gameRehosted", async (data) => {
          try {
            if (!socket.isServer)
              throw new Error("Not authenticated as server.");

            const game = games[String(data.gameId)];
            if (!game) return; // everyone already left

            game.announceRehost({
              gameId: String(data.newGameId),
              hostId: data.hostId ? String(data.hostId) : null,
              hostName: data.hostName ? String(data.hostName) : null,
              setup: data.setup && typeof data.setup == "object" ? data.setup : null,
            });
          } catch (e) {
            logger.error(e);
          }
        });

        // The main server marking deprecating this process
        socket.on("deprecated", async (data) => {
          try {
            if (!socket.isServer)
              throw new Error("Not authenticated as server.");

            deprecated = true;
            await deprecationCheck();
          } catch (e) {
            logger.error(e);
          }
        });
      } catch (e) {
        logger.error(e);
      }
    });
  } catch (e) {
    logger.error(e);
  }
})();

async function onClose() {
  try {
    await redis.removeGameServer(port);
    await clearBrokenGames();
    await redis.client.quitAsync();
    process.exit();
  } catch (e) {
    logger.error(e);
  }
}

async function clearBrokenGames() {
  try {
    var existingGames = await redis.getAllGames();

    for (let game of existingGames) {
      if (game.port != port) continue;
      if (game.settings.scheduled > Date.now()) continue;

      if (game.settings.tutorial || game.status == "Open")
        await redis.deleteGame(game.id);
      else await redis.breakGame(game.id);
    }
  } catch (e) {
    logger.error(e);
  }
}

async function deprecationCheck() {
  if (deprecated && !retiring && Object.keys(games).length == 0) {
    retiring = true;
    console.log("The Game Service is deprecated… Closing it!");
    await onClose();
  }
}

module.exports = { games, deprecationCheck, leavePreviousPostgame };
