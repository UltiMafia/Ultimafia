const express = require("express");
const fbAdmin = require("firebase-admin");
const shortid = require("shortid");
const axios = require("axios");
const crypto = require("crypto");
const constants = require("../data/constants");
const routeUtils = require("../routes/utils");
const models = require("../db/models");
const redis = require("../modules/redis");
const fbServiceAccount = require("../" + process.env.FIREBASE_JSON_FILE);
const logger = require("../modules/logging")(".");
const {
  syncRankedCompetitiveAccess,
} = require("../modules/userEligibility");
const { sendFlaggedUserDiscordAlert } = require("./report");
const { normalizeFingerprint, checkFingerprintBan } = require("../modules/fingerprintBan");
const { getUnlinkedAccountIds } = require("../modules/accountUnlink");
const { prepareFingerprint, recordFromPrepared, storeFingerprintRecord } = require("../modules/fingerprintRecords");
const { recordLoginFingerprint } = require("../modules/fingerprintLogin");
const { recordUserEvidence } = require("../modules/userEvidence");
const { guestSignupsEnabled } = require("../modules/siteSettings");
const {
  checkGuestNetwork,
  guestNetworkBlockMessage,
} = require("../modules/guestPolicy");
const Random = require("../lib/Random");
const {
  prepareFingerprintDiagnostic,
  recordFingerprintDiagnostic,
} = require("../modules/fingerprintDiagnostics");
const { isBlockedIP, BLOCKED_IPV4_RANGES } = require("../modules/blockedIpRange");
const {
  isArmored,
  sharesSignupEvidenceWithArmor,
} = require("../modules/plotArmor");
const router = express.Router();
const passport = require("passport");
const DiscordStrategy = require("passport-discord").Strategy;
const errors = require("../lib/errors");
const { findAliasAccount } = require("../modules/emailAlias");
const {
  signInProvider,
  isAllowedSignupEmail,
} = require("../modules/authProviders");
const { emailTakenByOther, planEmailSync } = require("../modules/accountEmail");
const { resolveDiscordCallbackUrl } = require("../modules/discordCallback");
const { authReturnPath } = require("../react_main/src/shared/authReturnPath");

const callbackUrl = resolveDiscordCallbackUrl();
const DISCORD_FINGERPRINT_TTL_MS = 15 * 60 * 1000;
const DISCORD_ATTEMPT_PATTERN = /^[a-f0-9]{24}$/;
const DISCORD_ATTEMPT_LIMIT = 5;

// OAuth attempts are keyed by a random attempt id sent as OAuth `state`, so
// overlapping or cancelled Discord logins cannot consume another attempt's
// device snapshot.
function discordAttempts(req) {
  const now = Date.now();
  const existing = req.session && req.session.discordFingerprints;
  const kept = {};
  if (existing && typeof existing === "object" && !Array.isArray(existing)) {
    const entries = Object.entries(existing)
      .filter(([id, value]) =>
        DISCORD_ATTEMPT_PATTERN.test(id) &&
        value && typeof value === "object" &&
        Number.isFinite(value.createdAt) &&
        now - value.createdAt < DISCORD_FINGERPRINT_TTL_MS
      )
      .sort((a, b) => b[1].createdAt - a[1].createdAt)
      .slice(0, DISCORD_ATTEMPT_LIMIT);
    for (const [id, value] of entries) kept[id] = value;
  }
  if (req.session) req.session.discordFingerprints = kept;
  return kept;
}

function takeDiscordAttempt(req) {
  const state = req.query && typeof req.query.state === "string" ? req.query.state : null;
  if (!state || !DISCORD_ATTEMPT_PATTERN.test(state)) return null;
  const stash = req.session && req.session.discordFingerprints;
  if (!stash || typeof stash !== "object" || !Object.prototype.hasOwnProperty.call(stash, state)) {
    return null;
  }
  const entry = stash[state];
  delete stash[state];
  if (!entry || !Number.isFinite(entry.createdAt) ||
      Date.now() - entry.createdAt >= DISCORD_FINGERPRINT_TTL_MS) return null;
  return entry;
}

passport.use(
  new DiscordStrategy(
    {
      passReqToCallback: true,
      clientID: process.env.DISCORD_CLIENT_ID ?? "disabled hehe",
      clientSecret: process.env.DISCORD_CLIENT_SECRET ?? "disabled hehe",
      callbackURL: callbackUrl,
      scope: ["identify", "email"],
    },
    async (req, accessToken, refreshToken, profile, done) => {
      try {
        if (profile) {
          if (profile.email) {
            delete req.session.pendingSignup;
            const attempt = takeDiscordAttempt(req);
            req.discordReturnTo = attempt?.returnTo;
            const result = await authSuccess(
              req, null, profile.email, profile,
              attempt?.fingerprint || null, null, undefined, attempt
            );
            if (result?.signupToken) return done(null, result);
            // Verify that authSuccess actually created a session (and not just
            // left the previous guest session in place).
            const stillGuest = await guestSessionUserId(req.session.user);
            if (req.session.user && !stillGuest) {
              done(null, profile);
            } else {
              // authSuccess silently failed (banned IP, invalid domain, etc.)
              done(new Error("Authentication failed"), null);
            }
          } else {
            done(new Error("No email in Discord profile"), null);
          }
        } else {
          done(new Error("No Discord profile"), null);
        }
      } catch (err) {
        console.log(err);
        done(err, null);
      }
    }
  )
);

passport.serializeUser((user, done) => {
  console.log("Serializing");
  done(null, user.id);
});

passport.deserializeUser(async (id, done) => {
  console.log("Deserializing");
  const user = await models.User.findOne({ discordId: id });
  if (user) {
    done(null, user);
  }
});

const allowedEmailDomans = JSON.parse(process.env.EMAIL_DOMAINS);

fbAdmin.initializeApp({
  credential: fbAdmin.credential.cert(fbServiceAccount),
});

function signupKey(token) {
  return crypto.createHash("sha256").update(token).digest("hex");
}

async function removePendingSignup(key) {
  try {
    await models.PendingSignup.deleteOne({ _id: key });
  } catch {
    // The TTL index is the fallback. Cleanup must not change the auth result.
    logger.warn("Pending signup cleanup failed; leaving removal to the TTL index.");
  }
}

// Returns the session's user id when that session is a guest account.
async function guestSessionUserId(sessionUser) {
  if (!sessionUser || !sessionUser.id) return null;
  const isGuest = await models.User.exists({
    id: sessionUser.id,
    guest: true,
    deleted: false,
  });
  return isGuest ? sessionUser.id : null;
}

async function generateGuestName() {
  for (let i = 0; i < 30; i++) {
    const name = "Guest" + Random.randInt(1000, 9999);
    if (!(await models.User.exists({ name: new RegExp("^" + name + "$", "i") }))) {
      return name;
    }
  }
  return "Guest" + shortid.generate().replace(/[^a-zA-Z0-9]/g, "").slice(0, 8);
}

// A guest may pick a display name. Same rules as registration: 4..max
// characters, letters/numbers/single separators, unique case-insensitively
// across accounts and guests. Returns {} when no name was supplied (a
// generated Guest#### is used), { error } for a rejected choice, or { name }.
async function resolveGuestName(rawName) {
  const name = typeof rawName === "string" ? rawName.trim() : "";
  if (!name) return {};
  if (
    name.length < 4 ||
    name.length > constants.maxUserNameLength ||
    !routeUtils.usernameRegex.test(name)
  ) {
    return {
      error:
        "Choose a valid name: 4 to " +
        constants.maxUserNameLength +
        " letters, numbers, or single underscores/hyphens.",
    };
  }
  const existing = await models.User.exists({
    name: new RegExp("^" + routeUtils.escapeRegExp(name) + "$", "i"),
  });
  if (existing) return { error: "That name is taken. Try another one." };
  return { name };
}

// A guest must not be an alias for an existing account or guest. This checks
// exact triples and the locale-bound restrict digest (the same fingerprint
// definitions used for bans), plus any active user sharing the IP.
async function guestMatchesExistingUser({ ip, fingerprint, restrictDigest }) {
  if (ip && (await models.User.exists({ ip, banned: true }))) return "network";
  if (fingerprint && (await checkFingerprintBan(fingerprint, restrictDigest))) return "device";
  if (ip && (await models.User.exists({ ip, deleted: { $ne: true } }))) return "network";
  if (fingerprint) {
    const clauses = [];
    if (fingerprint.unstable) {
      clauses.push({
        fingerprints: {
          $elemMatch: {
            platform: fingerprint.platform,
            stable: fingerprint.stable,
            unstable: fingerprint.unstable,
          },
        },
      });
    }
    if (restrictDigest) {
      clauses.push({ fingerprints: { $elemMatch: { platform: fingerprint.platform, restrictDigest } } });
    }
    if (clauses.length && (await models.User.exists({ deleted: { $ne: true }, $or: clauses }))) {
      return "device";
    }
  }
  return null;
}

// Serialize guest creation for overlapping IP/fingerprint/name keys in the
// single www process; concurrent requests must not both pass eligibility.
const guestSignupLocks = new Map();
async function withGuestLocks(keys, fn) {
  const unique = [...new Set(keys.filter(Boolean))].sort();
  const held = [];
  for (const key of unique) {
    while (guestSignupLocks.has(key)) {
      try { await guestSignupLocks.get(key); } catch (_) {}
    }
    let release;
    const gate = new Promise((resolve) => { release = resolve; });
    guestSignupLocks.set(key, gate);
    held.push([key, release]);
  }
  try {
    return await fn();
  } finally {
    for (const [key, release] of held.reverse()) {
      guestSignupLocks.delete(key);
      release();
    }
  }
}

// Guest play: a real User document created without any sign-up. Guests can
// play every ranked and unranked game (never competitive) and are blocked
// from banned/existing networks/devices, VPNs and the admin's guest-signup switch.
router.post("/guest", async function (req, res) {
  res.setHeader("Content-Type", "application/json");
  try {
    const rawFingerprint = req.body && req.body.fingerprint;
    const preparedFingerprint = prepareFingerprint(rawFingerprint);
    const fingerprint = preparedFingerprint?.fingerprint || null;
    const restrictDigest = preparedFingerprint?.restrictDigest || null;
    const ip = routeUtils.getIP(req);
    const recordGuest = (outcome, checks) => recordFingerprintDiagnostic({
      source: "guest",
      raw: rawFingerprint,
      fp: fingerprint,
      checks,
      outcome,
      ip,
    }).catch(() => null);

    const sessionId = routeUtils.getUserId(req);
    if (sessionId) {
      const sessionUser = await models.User.findOne({
        id: sessionId,
        deleted: false,
      })
        .select("id name guest")
        .lean();
      if (sessionUser) {
        // Already signed in (guest or full account): keep the current identity.
        res.send({ id: sessionUser.id, name: sessionUser.name });
        return;
      }
    }

    const rawName = req.body && typeof req.body.name === "string" ? req.body.name.trim() : "";
    const lockKeys = [];
    if (ip) lockKeys.push("ip:" + ip);
    if (fingerprint) lockKeys.push("fp:" + JSON.stringify([fingerprint.platform, fingerprint.stable, fingerprint.unstable]));
    if (restrictDigest) lockKeys.push("digest:" + restrictDigest);
    if (rawName) lockKeys.push("name:" + rawName.toLowerCase());

    await withGuestLocks(lockKeys, async () => {
      if (!(await guestSignupsEnabled())) {
        await recordGuest("blocked-guest-signups", { guestSignups: false });
        res.status(403);
        res.send(JSON.stringify({ guestSignupsDisabled: true }));
        return;
      }

      if (!preparedFingerprint || preparedFingerprint.componentStatus !== "verified") {
        const missing = rawFingerprint == null || rawFingerprint === "";
        await recordGuest("blocked-fingerprint", {
          fingerprint: !preparedFingerprint
            ? (missing ? "absent" : "invalid")
            : "unverified",
        });
        res.status(400);
        res.send("Could not verify this device. Refresh the page and try again.");
        return;
      }

      if (isBlockedIP(ip)) {
        await recordGuest("blocked-ip", { blockedRange: "match" });
        res.status(403);
        res.send("Guest play is not available from this network. Please sign in.");
        return;
      }

      const network = await checkGuestNetwork(ip);
      if (network.blocked) {
        if (network.unavailable) {
          logger.warn("Guest sign-up refused: local IP reputation data is unavailable");
        }
        await recordGuest("blocked-network", { network: network.unavailable ? "unavailable" : "vpn" });
        res.status(403);
        res.send(guestNetworkBlockMessage(network));
        return;
      }

      const armored = await sharesSignupEvidenceWithArmor({ ip, fingerprint, restrictDigest });
      if (!armored) {
        const match = await guestMatchesExistingUser({ ip, fingerprint, restrictDigest });
        if (match === "network") {
          await recordGuest("blocked-ip", { match: "ip" });
          res.status(403);
          res.send("Guest play is not available from this network. Please sign in.");
          return;
        }
        if (match === "device") {
          await recordGuest("blocked-fingerprint", { match: "fingerprint" });
          res.status(403);
          res.send("Guest play is not available on this device. Please sign in.");
          return;
        }
      }

      const chosen = await resolveGuestName(rawName);
      if (chosen.error) {
        await recordGuest("name-rejected", { nameError: "invalid" });
        res.status(422);
        res.send({ nameError: chosen.error });
        return;
      }

      if (typeof models.User.ensureAccountIndexes === "function") {
        await models.User.ensureAccountIndexes();
      }
      let id = shortid.generate();
      let name = chosen.name || (await generateGuestName());
      let user = null;
      for (let attempt = 0; attempt < 4 && !user; attempt++) {
        try {
          const candidate = new models.User({
            id,
            name,
            nameChanged: true,
            accountClaims: ["name"],
            guest: true,
            guestCreatedAt: Date.now(),
            joined: Date.now(),
            lastActive: Date.now(),
            tutorialCompleted: false,
            ip: ip ? [ip] : [],
            fingerprints: [preparedFingerprint.record],
          });
          await candidate.save();
          user = candidate;
        } catch (err) {
          const duplicateName = err && err.code === 11000 && (
            (err.keyPattern && err.keyPattern.name) ||
            (err.keyValue && Object.prototype.hasOwnProperty.call(err.keyValue, "name"))
          );
          if (duplicateName) {
            if (chosen.name) {
              await recordGuest("name-taken", { nameConflict: true });
              res.status(422);
              res.send({ nameError: "That name is taken. Try another one." });
              return;
            }
            name = await generateGuestName();
            id = shortid.generate();
            continue;
          }
          throw err;
        }
      }
      if (!user) throw new Error("Could not allocate a guest name");

      await recordUserEvidence(id, {
        source: "guest",
        ip,
        rawFingerprint: rawFingerprint || fingerprint || undefined,
        fingerprint: fingerprint || undefined,
        outcome: "allowed",
      }).catch(() => null);

      req.session.user = {
        id,
        fbUid: null,
        _id: user._id,
        csrf: crypto.randomInt(2 ** 48 - 1),
      };

      res.send({ id, name });
    });
  } catch (e) {
    logger.error(e);
    errors.serverError(res, "Could not start a guest session. Please try again.");
  }
});

router.post("/", async function (req, res) {
  try {
    if (req.body.signupToken) {
      const key = req.session.pendingSignup;
      const sessionIsGuest = await guestSessionUserId(req.session.user);
      if (!key || (req.session.user && !sessionIsGuest) || typeof req.body.signupToken !== "string" ||
          key !== signupKey(req.body.signupToken)) {
        return res.status(403).send("Sign in again to finish creating your account.");
      }
      // TTL cleanup is asynchronous; never accept an expired record.
      const pending = await models.PendingSignup.findById(key).lean();
      if (!pending || pending.expiresAt <= Date.now()) {
        if (pending) await removePendingSignup(key);
        return res.status(403).send("Sign in again to finish creating your account.");
      }
      let result;
      try {
        result = await authSuccess(
          req, pending.uid, pending.email, pending.discord, pending.fingerprint,
          pending.provider, req.body.name ?? "", pending
        );
      } finally {
        if (!result?.nameError) await removePendingSignup(key);
      }
      if (result?.nameError) return res.status(422).send(result);
      if (!req.session.user || (await guestSessionUserId(req.session.user))) {
        return res.status(403).send("Authentication failed.");
      }
      return res.send({ csrf: req.session.user.csrf });
    }

    // Validate idToken is present and not empty
    var idToken = req.body.idToken;
    if (!idToken || typeof idToken !== 'string' || idToken.trim().length === 0) {
      res.status(403);
      res.send("Authentication failed.");
      return;
    }

    // Verify Firebase ID token - this will throw if invalid
    var userData = await fbAdmin.auth().verifyIdToken(idToken);
    // Google and Apple (apple.com) sign-ins carry a provider-verified email;
    // email/password accounts must verify theirs first. A token without an
    // email is refused: accounts are matched by email.
    var verified = userData.email_verified;

    if (verified && userData.email) {
      delete req.session.pendingSignup;
      const result = await authSuccess(
        req,
        userData.uid,
        userData.email,
        null,
        req.body.fingerprint,
        signInProvider(userData)
      );
      if (result?.signupToken) return res.send(result);
      // Check if authSuccess actually created a session (not just leaving the
      // browser's guest session in place after a silent failure).
      const stillGuest = await guestSessionUserId(req.session.user);
      if (req.session.user && !stillGuest) {
        res.sendStatus(200);
      } else {
        // authSuccess silently failed (banned IP, invalid domain, etc.)
        res.status(403);
        res.send("Authentication failed.");
      }
    } else {
      res.status(403);
      res.send("Authentication failed.");
    }
  } catch (e) {
    if (e.siteBanned) {
      res.status(403);
      res.send(
        JSON.stringify({
          siteBanned: true,
          banExpires: e.banExpires,
          banPage: "/banned",
        })
      );
    } else if (e.banEvasion) {
      res.status(403);
      // Deliberately method-agnostic: never tell the client which signal matched.
      res.send(JSON.stringify({ signupBlocked: true }));
    } else if (e.deleted) {
      res.status(403);
      res.send(
        JSON.stringify({
          deleted: true,
        })
      );
    } else if (e.emailAliasInUse) {
      res.status(403);
      res.send(JSON.stringify({ emailAliasInUse: true }));
    } else {
      logger.error(e);
      res.status(403);
      res.send("Authentication failed.");
    }
  }
});

// Bind the clicked return path and optional device evidence to the same
// short-lived, single-use OAuth attempt.
router.post("/discord/fingerprint", async (req, res) => {
  try {
    const rawFingerprint = req.body && req.body.fingerprint;
    const returnTo = authReturnPath(req.body?.returnTo);
    if (!rawFingerprint && !returnTo) {
      res.send({ attemptId: null });
      return;
    }
    const prepared = rawFingerprint ? prepareFingerprint(rawFingerprint) : null;
    if (rawFingerprint && !prepared) {
      res.status(400).send({ error: "Invalid fingerprint." });
      return;
    }
    const attemptId = crypto.randomBytes(12).toString("hex");
    const stash = discordAttempts(req);
    stash[attemptId] = {
      returnTo,
      ...(prepared && {
        fingerprint: prepared.fingerprint,
        restrictDigest: prepared.restrictDigest || null,
        diagnostic: prepareFingerprintDiagnostic(rawFingerprint, prepared.fingerprint),
      }),
      createdAt: Date.now(),
    };
    discordAttempts(req);
    res.send({ attemptId });
  } catch (e) {
    logger.error(e);
    errors.serverError(res, "Could not prepare Discord sign-in. Please try again.");
  }
});

router.get("/discord", (req, res, next) => {
  const requested = req.query && typeof req.query.attempt === "string" ? req.query.attempt : null;
  const stash = req.session && req.session.discordFingerprints;
  const attemptId = requested && DISCORD_ATTEMPT_PATTERN.test(requested) &&
    stash && Object.prototype.hasOwnProperty.call(stash, requested) ? requested : null;
  passport.authenticate("discord", attemptId ? { state: attemptId } : {})(req, res, next);
});

router.get("/discord/redirect", (req, res, next) => {
  passport.authenticate("discord", { session: false }, (err, user, info) => {
    if (err && err.siteBanned && req.session.siteBan) {
      res.redirect("/banned");
      return;
    }
    if (err) {
      logger.warn(`Discord authentication error: ${err.message}`);
      res.status(403);
      res.send("Authentication failed.");
      return;
    }
    const returnTo = authReturnPath(req.discordReturnTo);
    if (user?.signupToken) {
      const params = new URLSearchParams({ signup: "1" });
      if (returnTo) params.set("redirect", returnTo);
      return res.redirect(`/welcome?${params}#${user.signupToken}`);
    }
    if (!req.session.user) {
      // authSuccess failed silently - session was not created
      logger.warn("Discord authentication succeeded but no session was created");
      res.status(403);
      res.send("Authentication failed.");
      return;
    }
    // Authentication succeeded and session was created
    res.redirect(returnTo || "/");
  })(req, res, next);
});

router.post("/verifyCaptcha", async function (req, res) {
  try {
    var token = String(req.body.token);
    var capRes;

    if (process.env.NODE_ENV === "production")
      capRes = await axios.post(
        `https://www.google.com/recaptcha/api/siteverify?secret=${process.env.RECAPTCHA_KEY}&response=${token}`
      );

    if (
      process.env.NODE_ENV.includes("development") ||
      (capRes.data.success &&
        capRes.data.action == "auth" &&
        capRes.data.score > constants.captchaThreshold)
    ) {
      res.sendStatus(200);
    } else {
      logger.warn(`reCAPTCHA score: ${capRes.data.score}`);
      res.status(403);
      res.send("reCAPTCHA v3 thinks you're a bot. Please try again later.");
    }
  } catch (e) {
    logger.error(e);
    errors.serverError(res, "Error verifying captcha. Please try again.");
  }
});

router.post("/resendVerification", async function (req, res) {
  res.setHeader("Content-Type", "application/json");
  try {
    const email = String(req.body.email || "")
      .trim()
      .toLowerCase();

    if (!email) {
      res.status(400);
      res.send(JSON.stringify({ error: "Email is required." }));
      return;
    }

    // Validate email format
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(email)) {
      res.status(400);
      res.send(JSON.stringify({ error: "Invalid email format." }));
      return;
    }

    // Check if user exists in our database
    const user = await models.User.findOne({
      email: {
        $elemMatch: {
          $regex: new RegExp(
            `^${email.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`,
            "i"
          ),
        },
      },
      deleted: false,
    })
      .select("id fbUid")
      .lean();

    if (!user) {
      // Don't reveal if email exists or not for security
      res.status(200);
      res.send(
        JSON.stringify({
          message:
            "If an account exists with this email and it is not verified, a verification email will be sent when you attempt to sign in.",
        })
      );
      return;
    }

    // Get Firebase user
    let firebaseUser;
    try {
      if (user.fbUid) {
        firebaseUser = await fbAdmin.auth().getUser(user.fbUid);
      } else {
        firebaseUser = await fbAdmin.auth().getUserByEmail(email);
      }
    } catch (err) {
      if (err.code === "auth/user-not-found") {
        // Don't reveal if email exists or not for security
        res.status(200);
        res.send(
          JSON.stringify({
            message:
              "If an account exists with this email and it is not verified, a verification email will be sent when you attempt to sign in.",
          })
        );
        return;
      }
      throw err;
    }

    // Check if email is already verified
    if (firebaseUser.emailVerified) {
      res.status(200);
      res.send(JSON.stringify({ message: "This email is already verified." }));
      return;
    }

    // User exists and email is not verified - frontend will handle sending
    res.status(200);
    res.send(
      JSON.stringify({
        message:
          "Please sign in with your email and password to resend the verification email.",
        requiresSignIn: true,
      })
    );
  } catch (e) {
    logger.error(e);
    res.status(500);
    res.send(JSON.stringify({ error: "Could not process verification request. Please try again." }));
  }
});

// Bans still running: permanent (expires 0) or expiring later.
function activeBanQuery(userId, extra = {}, now = Date.now()) {
  return {
    userId,
    ...extra,
    $or: [{ expires: 0 }, { expires: { $gt: now } }],
  };
}

const IP_FLAG_PERMISSIONS = [
  "vote",
  "createThread",
  "postReply",
  "publicChat",
  "privateChat",
  "playGame",
  "editBio",
  "editPronouns",
  "changeName",
];

const SUSPICIOUS_IP_NOTIFICATION = {
  // Deliberately vague: a restricted user is never told which signal matched.
  content: `Your IP address has been flagged as suspicious. Please message an admin or moderator in the chat panel to gain full access to the site. A list of moderators can be found by clicking on this message.`,
  icon: "flag",
  link: "/policy/moderation",
};

function blockedIPReason() {
  return `IP in blocked range (${BLOCKED_IPV4_RANGES.join(", ")})`;
}

// Restrict an existing account that signs in from a blocked IP range.
// Idempotent: an account already flagged with a running ipFlag ban is left
// alone, and a moderator's Whitelist clears the restriction for good.
async function restrictAccountForBlockedIP(userId) {
  const user = await models.User.findOne({ id: userId })
    .select("id name flagged")
    .lean();
  if (!user) return false;
  if (await models.ModAction.exists({ name: "Whitelist", args: userId }))
    return false;
  const activeBan = await models.Ban.findOne(
    activeBanQuery(userId, { type: "ipFlag" })
  )
    .select("_id")
    .lean();
  if (activeBan && user.flagged) return false;
  await models.User.updateOne({ id: userId }, { $set: { flagged: true } }).exec();
  if (!activeBan) {
    await routeUtils.banUser(userId, 0, IP_FLAG_PERMISSIONS, "ipFlag");
    try {
      await routeUtils.createNotification(
        { ...SUSPICIOUS_IP_NOTIFICATION },
        [userId]
      );
    } catch (e) {
      logger.error(e);
    }
    try {
      sendFlaggedUserDiscordAlert(user.name || userId, userId, blockedIPReason());
    } catch (e) {
      logger.error(e);
    }
  }
  await redis.cacheUserPermissions(userId);
  return true;
}

async function authSuccess(req, uid, email, discordProfile, fingerprint, provider, chosenName, pending) {
  try {
    /* *** Scenarios ***
            - Signed in
                - Linking new account (1)
                - Signing in to account (2)
                - Signing in to banned account (3)
            - Not signed in
                - Making new account
                    - IP not suspicious (5)
                    - IP suspicous (6)
                - Signing in to account (7)
                - Signing in to banned account (8)
                - Signing in to deleted banned account (9)
        */

    var id = routeUtils.getUserId(req);
    var ip = routeUtils.getIP(req);
    // A guest session is not an account: signing in or registering from one
    // goes through the normal not-signed-in flow. A new sign-up converts the
    // guest document in place instead of creating a second account.
    var sessionGuest = null;
    if (id) {
      sessionGuest = await models.User.findOne({
        id,
        guest: true,
        deleted: false,
      })
        .select("id name nameLocked tutorialCompleted tutorialCompletedAt")
        .lean();
      if (sessionGuest) id = null;
    }
    var user = await models.User.findOne({ email, deleted: false }).select(
      "id deleted discordId fbUid"
    );
    var bannedUser = await models.User.findOne({ email, banned: true }).select(
      "id discordId fbUid"
    );
    var deletedUser = await models.User.findOne({
      email,
      deleted: true,
    }).select("id discordId");
    const preparedFingerprint = prepareFingerprint(fingerprint);
    const fingerprintMatch = preparedFingerprint?.fingerprint || normalizeFingerprint(fingerprint);
    const restrictDigest = pending?.diagnostic?.restrictDigest || preparedFingerprint?.restrictDigest || null;
    const storedFingerprint = fingerprintMatch ? recordFromPrepared(fingerprintMatch, restrictDigest) : null;
    const ips = [...new Set([pending?.ip, ip].filter(Boolean))];
    const ipBlocked = ips.some(isBlockedIP);

    // Another tab may have finished while this profile form was open.
    if (chosenName !== undefined && (user || bannedUser || deletedUser ||
        (uid && await models.User.exists({ fbUid: uid, deleted: false })) ||
        (discordProfile?.id && await models.User.exists({ discordId: discordProfile.id })))) {
      // A stale session write could overwrite the winning request's login.
      return;
    }

    // The Firebase account changed its email (verified): sign in to the same
    // site account and store the new address instead of making a new account.
    if (!user && uid) {
      var uidUser = await models.User.findOne({ fbUid: uid, deleted: false }).select(
        "id deleted discordId fbUid email"
      );
      if (uidUser) {
        var emailPlan = planEmailSync({
          user: uidUser,
          claims: { uid, email, email_verified: true },
          allowedDomains: allowedEmailDomans,
          takenByOther: await emailTakenByOther(models.User, uidUser, email),
        });
        if (!emailPlan.ok) {
          logger.warn(`Email change for user ${uidUser.id} not stored: ${emailPlan.error}`);
          return;
        }
        if (emailPlan.changed) {
          await models.User.ensureAccountIndexes();
          await models.User.updateOne(
            { id: uidUser.id },
            { $set: { email: emailPlan.emails, primaryEmailClaim: emailPlan.email } }
          );
        }
        user = uidUser;
      }
    }

    if (!id) {
      // Signing in to an account with a running site ban (8) (9): the user
      // gets the ban page session and nothing else. Decided by the account's
      // Ban rows, not only by users.banned, which can be cleared while a
      // later site ban is still running (expireBans clears it when any one
      // site ban ends) or still be set after the last one ended.
      var banAccount = bannedUser || user;
      var activeSiteBan = banAccount
        ? await models.Ban.findOne(activeBanQuery(banAccount.id, { type: "site" }))
            .sort({ expires: -1 })
            .select("expires")
        : null;
      if (activeSiteBan) {
        // The same Firebase account check as a normal sign-in (7).
        if (uid && banAccount.fbUid && banAccount.fbUid !== uid) {
          logger.warn(`Firebase UID mismatch for banned user ${banAccount.id}: stored=${banAccount.fbUid}, provided=${uid}`);
          return;
        }
        // Unchanged from before the ban page: the attempt is recorded on the
        // banned account only (it blocks sign-ups from this network and
        // device); no other account is touched or banned.
        await models.User.updateOne(
          { id: banAccount.id },
          { $addToSet: { ip: ip } }
        );
        await recordLoginFingerprint(banAccount.id, fingerprint, pending?.diagnostic, ip);
        // A restricted session that only the ban page endpoints read
        // (routes/banPage.js, gated in app.js by modules/banSessionGate.js);
        // the user is still signed out everywhere else.
        delete req.session.user;
        req.session.siteBan = {
          userId: banAccount.id,
          csrf: crypto.randomBytes(24).toString("hex"),
        };
        throw {
          siteBanned: true,
          banExpires: activeSiteBan.expires,
        };
      }

      // users.banned is set but the site ban has ended and the periodic
      // cleanup has not run yet: sign in normally, as the cleanup would let
      // them. Any other running ban that takes signIn away still refuses.
      if (
        bannedUser &&
        user &&
        user.id === bannedUser.id &&
        (await models.Ban.exists({ userId: bannedUser.id, type: "site" })) &&
        !(await models.Ban.exists(
          activeBanQuery(bannedUser.id, { permissions: "signIn" })
        ))
      ) {
        await models.User.updateOne(
          { id: bannedUser.id },
          { $set: { banned: false } }
        ).exec();
        await redis.cacheUserPermissions(bannedUser.id);
        bannedUser = null;
      }
    }

    if (!user && !bannedUser && !deletedUser) {
      //Create new account (5) (6)
      // An authenticated guest upgrading in place keeps its pair exceptions.
      // Anonymous signups have no account identity and therefore no exemption.
      const unlinkedAccountIds = await getUnlinkedAccountIds(sessionGuest?.id);
      const evidenceAccountFilter = unlinkedAccountIds.length
        ? { id: { $nin: unlinkedAccountIds } }
        : {};
      // Recheck each hop separately so an armored network cannot exempt a
      // banned address used at the other step.
      const signupSharesArmor = (address) => sharesSignupEvidenceWithArmor({
        ip: address, fingerprint: fingerprintMatch, restrictDigest,
      });
      const checks = { ip: "no-match", fingerprint: "not-run", blockedRange: ipBlocked ? "match" : "no-match" };
      const recordSignup = (outcome, fp, userId) => recordFingerprintDiagnostic({
        userId, source: "signup", raw: fingerprint, fp, checks, outcome,
        diagnostic: pending?.diagnostic, ip,
      });
      for (const address of ips) {
        if (!(await models.User.exists({ ip: address, banned: true, ...evidenceAccountFilter }))) continue;
        if (!(await signupSharesArmor(address))) {
          checks.ip = "match";
          await recordSignup("blocked-ip", fingerprintMatch);
          return;
        }
        checks.ip = "exempt-match";
        logger.warn("Plot Armor: allowed a sign-up from an IP shared with a banned user.");
      }

      var aliasAccount = await findAliasAccount(email);
      if (aliasAccount) {
        await recordSignup("blocked-email-alias", fingerprintMatch);
        throw { emailAliasInUse: true };
      }

      var fingerprintBan = fingerprintMatch ? await checkFingerprintBan(fingerprintMatch, restrictDigest, sessionGuest?.id) : null;
      checks.fingerprint = fingerprintBan || (fingerprintMatch ? "no-match" : "not-run");
      if (fingerprintBan && (await signupSharesArmor(ip))) {
        checks.fingerprintExempt = true;
        logger.warn(
          `Plot Armor: allowed a sign-up whose device fingerprint ${
            fingerprintBan === "block" ? "exactly matches" : "partly matches"
          } a banned user's, because it shares an IP or device with an armored account.`
        );
        fingerprintBan = null;
      }
      if (fingerprintBan === "block") {
        await recordSignup("blocked-fingerprint", fingerprintMatch);
        throw { banEvasion: true };
      }

      // Apple's private relay addresses are allowed for Apple sign-ins.
      if (!isAllowedSignupEmail(email, provider || "", allowedEmailDomans)) {
        await recordSignup("blocked-email-domain", fingerprintMatch);
        return;
      }

      // Keep only verified identity fields, never provider tokens. Re-run the
      // signup checks on submission before granting a session or writing a user.
      if (chosenName === undefined) {
        const token = crypto.randomBytes(24).toString("hex");
        const key = signupKey(token);
        await models.PendingSignup.init(); // Ensure the TTL index exists before storing evidence.
        await models.PendingSignup.create({
          _id: key, expiresAt: new Date(Date.now() + 15 * 60 * 1000),
          uid, email, provider, ip,
          fingerprint: fingerprintMatch,
          diagnostic: pending?.diagnostic || prepareFingerprintDiagnostic(fingerprint, fingerprintMatch),
          discord: discordProfile && {
            id: discordProfile.id,
            username: discordProfile.username,
            global_name: discordProfile.global_name,
          },
        });
        req.session.pendingSignup = key;
        return { signupToken: token };
      }

      const name = typeof chosenName === "string" ? chosenName.trim() : "";
      if (name.length < 4 || name.length > constants.maxUserNameLength ||
          !routeUtils.usernameRegex.test(name)) {
        return { nameError: "Choose a valid username." };
      }
      if (sessionGuest?.nameLocked && name !== sessionGuest.name) {
        return {
          nameError:
            "Your username is locked by a moderator. Please contact a moderator to change it.",
        };
      }
      const taken = { nameError: "That username is taken. Try another one." };
      const takenQuery = { name: new RegExp(`^${routeUtils.escapeRegExp(name)}$`, "i") };
      // A guest keeps their own name when converting to a full account.
      if (sessionGuest) takenQuery.id = { $ne: sessionGuest.id };
      if (await models.User.exists(takenQuery)) return taken;
      await models.User.ensureAccountIndexes();

      const newAccountFields = {
        name,
        nameChanged: true,
        accountClaims: ["name", uid ? "fbUid" : "discordId"],
        primaryEmailClaim: email,
        email: email,
        fbUid: uid,
        joined: Date.now(),
        lastActive: Date.now(),
        discordId: discordProfile?.id,
        discordUsername: discordProfile?.username,
        discordName: discordProfile?.global_name,
        goldHearts: constants.initialGoldHeartCapacity,
        guest: false,
      };

      try {
        if (sessionGuest) {
          // Upgrade the guest account in place so its rating, stats and game
          // history carry over and it never shows up as a linked alt.
          const update = { $set: { ...newAccountFields } };
          // Older guest rows were created with tutorialCompleted: true even
          // though they never ran one. Only a real finish sets the marker.
          if (sessionGuest.tutorialCompleted && !sessionGuest.tutorialCompletedAt) {
            update.$set.tutorialCompleted = false;
          }
          if (process.env.NODE_ENV.includes("development")) update.$set.dev = true;
          const addOps = {};
          if (ips.length) addOps.ip = { $each: ips };
          if (Object.keys(addOps).length) update.$addToSet = addOps;
          const guestFilter = {
            id: sessionGuest.id,
            guest: true,
            deleted: false,
          };
          if (name !== sessionGuest.name) guestFilter.nameLocked = { $ne: true };
          user = await models.User.findOneAndUpdate(guestFilter, update, {
            new: true,
          });
          if (!user) {
            if (name !== sessionGuest.name) {
              return {
                nameError:
                  "Your username is locked by a moderator. Please contact a moderator to change it.",
              };
            }
            return;
          }
          id = user.id;
          if (storedFingerprint) await storeFingerprintRecord(id, storedFingerprint);
        } else {
          id = shortid.generate();
          user = new models.User({
            id: id,
            ...newAccountFields,
            ip: ips,
            fingerprints: storedFingerprint ? [storedFingerprint] : [],
          });

          if (process.env.NODE_ENV.includes("development")) {
            user.dev = true;
          }

          await user.save();
        }
      } catch (err) {
        if (err.code !== 11000) throw err;
        if (err.keyPattern?.name) return taken;
        // Another request claimed the verified identity. Don't sign in to it.
        return;
      }

      if (process.env.NODE_ENV.includes("development")) {
        var group = await models.Group.findOne({
          name: "Owner",
        }).select("rank");

        if (group) {
          var inGroup = new models.InGroup({
            user: user._id,
            group: group._id,
          });
          await inGroup.save();
        }
      }

      if (req.session.ref) {
        await models.User.updateOne(
          { id: req.session.ref },
          { $addToSet: { userReferrals: user._id } }
        );
      }

      var fingerprintRestricted = fingerprintBan === "restrict";
      var suspicious = fingerprintRestricted || ipBlocked;
      var flagReason = ipBlocked
        ? blockedIPReason()
        : fingerprintRestricted
        ? "Device fingerprint matches a banned user"
        : null;
      var flaggedSameIP = await models.User.find({
        ip: { $in: ips },
        flagged: true,
        ...evidenceAccountFilter,
      }).select("_id");
      if (!suspicious) {
        suspicious = flaggedSameIP.length > 0;
        if (suspicious) flagReason = "Shared IP with flagged user";
      }

      if (!suspicious) {
        var flaggedSameEmail = await models.User.find({
          email,
          flagged: true,
        }).select("_id");
        suspicious = flaggedSameEmail.length > 0;
        if (suspicious) flagReason = "Shared email with flagged user";
      }

      for (const address of ips) {
        if (suspicious || process.env.IP_API_IGNORE === "true") break;
        logger.warn(`Checking IP: ${address}`);
        var res = await axios.get(
          `${process.env.IP_API_URL}/${process.env.IP_API_KEY}/${address}?${process.env.IP_API_PARAMS}`
        );
        suspicious =
          res.data && res.data.fraud_score >= Number(process.env.IP_API_THRESH);
        if (suspicious) flagReason = `High fraud score (${res.data.fraud_score})`;
      }

      if (suspicious) {
        //(6)
        await models.User.updateOne({ id }, { $set: { flagged: true } }).exec();
        await routeUtils.banUser(
          id,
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
            // Deliberately vague: a restricted user is never told which signal matched, even when the
            // real cause was the device fingerprint. The true reason goes to the staff-only Discord alert
            // below via flagReason.
            content: `Your IP address has been flagged as suspicious. Please message an admin or moderator in the chat panel to gain full access to the site. A list of moderators can be found by clicking on this message.`,
            icon: "flag",
            link: "/policy/moderation",
          },
          [id]
        );

        sendFlaggedUserDiscordAlert(name, id, flagReason || "Suspicious IP");
      } else {
        await syncRankedCompetitiveAccess(id);
      }
      checks.restriction = ipBlocked ? "blocked-ip-range" :
        fingerprintRestricted ? "fingerprint" :
        flagReason?.startsWith("High fraud score") ? "ip-reputation" :
        flagReason === "Shared IP with flagged user" ? "shared-ip" :
        flagReason === "Shared email with flagged user" ? "shared-email" : "none";
      await recordSignup(suspicious ? "restricted" : "allowed", fingerprintMatch, id);
    } else if (!id && bannedUser) {
      //(8) (9) with no running site ban (that case is handled above): another
      // ban takes sign-in away, so the sign-in is refused as before.
      await models.User.updateOne(
        { id: bannedUser.id },
        {
          $addToSet: { ip: ip },
        }
      );

      await recordLoginFingerprint(bannedUser.id, fingerprint, pending?.diagnostic, ip);

      return;
    } else if (id && bannedUser) {
      //(3)
      // Plot Armor (dev/QA): an armored account that signs in to a banned
      // account's email is not banned for it; it just stays signed in as
      // itself.
      if (isArmored(id)) {
        logger.warn(
          `Plot Armor: did not ban ${id} for signing in to banned account ${bannedUser.id}.`
        );
        return;
      }
      await routeUtils.banUser(id, 0, ["signIn"], "bannedUser");

      await models.User.updateOne(
        { id: id },
        { $set: { banned: true } }
      ).exec();
      await models.Session.deleteMany({ "session.user.id": id }).exec();

      return;
    } else if (!user && deletedUser) {
      throw { deleted: true };
    } else {
      //Link or refresh account (1) (2) (7)
      id = user.id;

      // CRITICAL SECURITY: Verify Firebase UID matches stored fbUid to prevent privilege escalation
      if (uid) {
        if (user.fbUid && user.fbUid !== uid) {
          // User exists with different Firebase UID - reject authentication
          logger.warn(`Firebase UID mismatch for user ${id}: stored=${user.fbUid}, provided=${uid}`);
          return;
        } else if (!user.fbUid) {
          // User exists but no Firebase UID yet - link it for legacy accounts
          await models.User.ensureAccountIndexes();
          await models.User.updateOne(
            { id }, { $set: { fbUid: uid }, $addToSet: { accountClaims: "fbUid" } }
          );
        }
      }

      if (!(await routeUtils.verifyPermission(id, "signIn"))) {
        return;
      }

      await models.User.updateOne({ id: id }, { $addToSet: { ip: ip } });
      await recordLoginFingerprint(id, fingerprint, pending?.diagnostic, ip);
      if (ipBlocked) await restrictAccountForBlockedIP(id);

      // Link Discord profile if logging in with Discord.
      if (discordProfile && !user.discordId) {
        if (await models.User.exists({ discordId: discordProfile.id })) return;
        await models.User.ensureAccountIndexes();
        await models.User.updateOne(
          { id },
          {
            $addToSet: { accountClaims: "discordId" },
            $set: {
              discordId: discordProfile.id,
              discordUsername: discordProfile.username,
              discordName: discordProfile.global_name,
            },
          }
        );
      }

      await syncRankedCompetitiveAccess(id);
    }

    delete req.session.pendingSignup;
    delete req.session.siteBan;
    req.session.user = {
      id,
      fbUid: uid,
      _id: user._id,
      csrf: crypto.randomInt(2 ** 48 - 1),
    };

    // Sign-in and sign-up change fields that /api/user/info serves from the
    // per-user Redis cache (name, guest flag on in-place guest upgrades,
    // fbUid/email claims, groups, gold hearts, ...). Refresh it here so the
    // upgraded account never serves the previous guest name for up to an hour.
    if (redis.cacheUserInfo) await redis.cacheUserInfo(id, true);

    return id;
  } catch (e) {
    logger.error(e);
    throw e;
  }
}

module.exports = router;
