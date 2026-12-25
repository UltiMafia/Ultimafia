const path = require("path");
const dotenv = require("dotenv").config({ path: path.join(__dirname, ".env") });
const createError = require("http-errors");
const express = require("express");
const cookieParser = require("cookie-parser");
const bodyParser = require("body-parser");
const morgan = require("morgan");
const logger = require("./modules/logging")(".");

const indexRouter = require("./routes/index");
const authRouter = require("./routes/auth");
const appleNotificationsRouter = require("./routes/appleNotifications");
const banPageRouter = require("./routes/banPage");
const gameRouter = require("./routes/game");
const setupRouter = require("./routes/setup");
const deckRouter = require("./routes/anonymousDeck");
const wordDeckRouter = require("./routes/wordDeck");
const bounceMapRouter = require("./routes/bounceMap");
const roleRouter = require("./routes/roles");
const achievementsRouter = require("./routes/achievements");
const userRouter = require("./routes/user");
const forumsRouter = require("./routes/forums");
const votesRouter = require("./routes/votes");
const reactionsRouter = require("./routes/reactions");
const commentRouter = require("./routes/comment");
const strategyRouter = require("./routes/strategy");
const modRouter = require("./routes/mod");
const chatRouter = require("./routes/chat");
const notifsRouter = require("./routes/notifs");
const shopRouter = require("./routes/shop");
const cryptoRouter = require("./routes/crypto");
const stampTradesRouter = require("./routes/stampTrades");
const reportRouter = require("./routes/report");
const feedbackRouter = require("./routes/feedback");
const siteRouter = require("./routes/site");
const pollRouter = require("./routes/poll");
const competitiveRouter = require("./routes/competitive");
const hallOfFameRouter = require("./routes/hallOfFame");
const vanityUrlRouter = require("./routes/vanityUrl");
const familyRouter = require("./routes/family");
const fanartRouter = require("./routes/fanart");
const siteActivityRouter = require("./routes/siteActivity");
const compression = require("compression");
const cors = require("cors");
const itemsRouter = require("./routes/items");
const stockMarketRouter = require("./routes/stockMarket");
const { seedDefaultWordDecks } = require("./modules/seed");
const db = require("./db/db");

const session = require("./modules/session");
const csrf = require("./modules/csrf");
const { banSessionGate } = require("./modules/banSessionGate");
const devApiBearer = require("./modules/devApi/bearer");
const devApiRouter = require("./routes/devApi");
const { devApiEnabled } = require("./modules/devApi/policy");
const passport = require("passport");

const app = express();

app.use(morgan("combined", { stream: logger.stream }));
// Sign-in may carry an optional device-snapshot payload for fingerprint diagnostics
// (the canvas data URL alone is tens of kilobytes). Scope the larger limit to auth so
// every other endpoint keeps the default 100 kb body cap.
app.use("/api/auth", express.json({ limit: "256kb" }));
// Game connect and logout also submit the optional device snapshot (the
// canvas data URL alone is tens of kilobytes); keep their larger caps scoped.
app.use("/api/game", express.json({ limit: "256kb" }));
app.use("/api/user/logout", express.json({ limit: "256kb" }));
app.use(express.json());
app.use(cookieParser());
app.use(bodyParser.urlencoded({ extended: true }));
app.use(cors());
app.use(session);
app.use(passport.initialize());
app.use(passport.session());
if (devApiEnabled()) app.use(devApiBearer);
app.use(csrf);
app.use(
  compression({
    filter: (req, res) => {
      return req.headers["x-no-compression"]
        ? false
        : compression.filter(req, res);
    },
  })
);
app.use(
  "/uploads",
  express.static(path.join(__dirname, process.env.UPLOAD_PATH), {
    maxAge: "1h",
  })
);

const apiRouter = express.Router();

// A site-banned user's ban page session reaches only the ban page's APIs.
apiRouter.use(banSessionGate);
apiRouter.use("/", indexRouter);
apiRouter.use("/auth/apple", appleNotificationsRouter);
apiRouter.use("/auth/ban", banPageRouter);
apiRouter.use("/auth", authRouter);
apiRouter.use("/game", gameRouter);
apiRouter.use(
  "/dev",
  devApiEnabled()
    ? devApiRouter
    : (req, res) =>
        res.status(404).send({
          error: { status: 404, code: "disabled", message: "The developer API is turned off." },
        })
);
apiRouter.use("/setup", setupRouter);
apiRouter.use("/deck", deckRouter);
apiRouter.use("/wordDeck", wordDeckRouter);
apiRouter.use("/bounceMap", bounceMapRouter);
apiRouter.use("/roles", roleRouter);
apiRouter.use("/achievements", achievementsRouter);
apiRouter.use("/user", userRouter);
apiRouter.use("/forums", forumsRouter);
apiRouter.use("/votes", votesRouter);
apiRouter.use("/reactions", reactionsRouter);
apiRouter.use("/comment", commentRouter);
apiRouter.use("/strategy", strategyRouter);
apiRouter.use("/mod", modRouter);
apiRouter.use("/chat", chatRouter);
apiRouter.use("/notifs", notifsRouter);
apiRouter.use("/shop", shopRouter);
apiRouter.use("/crypto", cryptoRouter);
apiRouter.use("/stampTrades", stampTradesRouter);
apiRouter.use("/report", reportRouter);
apiRouter.use("/feedback", feedbackRouter);
apiRouter.use("/site", siteRouter);
apiRouter.use("/poll", pollRouter);
apiRouter.use("/competitive", competitiveRouter);
apiRouter.use("/hall-of-fame", hallOfFameRouter);
apiRouter.use("/vanityUrl", vanityUrlRouter);
apiRouter.use("/family", familyRouter);
apiRouter.use("/items", itemsRouter);
apiRouter.use("/site-activity", siteActivityRouter);
apiRouter.use("/fanart", fanartRouter);
apiRouter.use("/stocks", stockMarketRouter);

app.use("/api", apiRouter);

// Seed default word decks once the mongoose connection is established.
db.promise
  .then(() => seedDefaultWordDecks())
  .catch((e) => console.error("Default deck seeding failed", e));

app.get("/.well-known/apple-app-site-association", (req, res) => {
  res.type("application/json");
  res.sendFile(
    path.join(__dirname, "react_main/public/.well-known/apple-app-site-association")
  );
});

app.get("*", (req, res) => {
  res.sendFile(path.join(__dirname, "react_main/build_public/index.html"));
});

app.all("/*", function (req, res, next) {
  res.header("Access-Control-Allow-Origin", "*");
  next();
});

// catch 404 and forward to error handler
app.use(function (req, res, next) {
  next(createError(404));
});

// error handler
app.use(function (err, req, res, next) {
  // set locals, only providing error in development
  if (err.status == 404) {
    res.status(404);
    res.send("404");
  } else {
    res.locals.message = err.message;
    res.locals.error = req.app.get("env") == "development" ? err : {};

    // render the error page
    res.status(err.status || 500);
    res.send("Error");
  }
});

module.exports = app;
