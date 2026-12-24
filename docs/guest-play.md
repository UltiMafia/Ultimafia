# Guest play

Guests are persistent `User` documents (`guest: true`) created without sign-up. A logged-out visitor can create a guest from a game invite or directly from any hosting entry point (Host a Game, setup pages, featured/popular setup redo buttons); the guest-name card appears first, then the host dialog opens for the new guest. They can play every ranked and unranked game and the tutorial, and are never allowed in competitive games or the Testing lobby. Guests can host games using existing setups when they are eligible to play that lobby (not competitive or Testing), under the game limit, and on an allowed network; they cannot create or edit setups. They can post on setup, family and role walls, but not on profiles, the Play-page lobby wall or the forums; direct messages are allowed. After `constants.guestGameLimit` (20) finished games they see a sign-up prompt in postgame without being ejected; browsing, help, profiles and game reviews stay open, and the next attempt to play or host routes to sign-up and returns them to what they clicked after upgrading.

## Behaviour

- `POST /api/auth/guest` creates a guest from the request IP + device fingerprint. It accepts an optional `name` (4-20 characters, same rules and case-insensitive uniqueness check as account names; omitted falls back to a generated `Guest####`). It refuses when the IP or fingerprint matches **another user** (banned or not; exact fingerprint, locale-bound restrict digest, or any active account sharing the IP), banned devices/networks, the blocked mobile carrier ranges (`modules/blockedIpRange.js`), VPNs/proxies/hosting networks, and when the admin switch is off. A guest who picks a name keeps it when converting to a full account.
- Guests show a small inline green leaf next to their name (player list, game chat, lobby chat/DMs, profile, miniprofile, user nav). `GuestLeaf` in `UserWidgets.jsx` is a plain inline SVG (not the white-circle group Badge) so it sits directly after the name at text size in every layout. The flag is carried on game player info (`Player.getPlayerInfo`), finished-game review rosters/spectators and departed-pregame snapshots (`routes/game.js` review data + client roster mapping), cached user info (`modules/redis.js`), chat members and the profile endpoint, wall comments, forum authors, and moderation reports (report list, report detail, and profile report history / rap sheet).
- The guest name screen reuses the sign-up UI: `components/UsernameSetupCard.jsx` (banner, UsernameField, optional profile picture) and `shared/username.js` are shared by `SignupProfile.jsx` and `GuestNamePicker.jsx`, so guests choose a name (and optionally a picture) on the same branded card as new accounts.
- User profiles (`/user/:id/profile`, `/user/:id/friends`) are public so logged-out visitors can view them; account-only `/user/*` pages show a sign-in prompt instead of redirecting silently.
- Game joins `POST /api/game/:id/connect` with the full client fingerprint (including diagnostic components); `GET /api/game/:id/connect` remains for compatibility. The connect, logout, guest, sign-in and Discord OAuth paths all submit components, recorded permanently (no TTL, no 20-record view cap, no env switch; `modules/startup.js` drops the old `expiresAt_1` index). Fingerprint blocking uses exact triples; restriction uses the server-derived digest over the six non-canvas stable components plus non-empty `timeZone`/`language`/`languages` (ignoring `canvasDigest`, `userAgent`, `timezoneOffset`). Guest gates are re-checked on every join: VPN/hosting refusal (also on reconnect), lobby eligibility, the 20-game limit, and the blocked IP ranges.
- Fingerprint diagnostics in the mod UI label each source (Login, Logout, Guest, Game join, Signup), show all permanently kept events (no 20-record limit), and show component values on demand.
- Guest-vs-account conflicts: when a real account joins a lobby, any guest whose current or previously recorded exact IP or restrict device fingerprint matches the account loses its seat to spectators; a guest also cannot take a seat beside a matching non-armored account. Previously recorded evidence (the user document's IP and fingerprint history) is used alongside the current connection evidence. Real-account-vs-real-account matches are ignored on purpose (shared networks are common and would cause false positives). Plot-Armored dev/QA accounts (`PLOT_ARMOR_USER_IDS`) are exempt from these seat conflicts so local guest smoke tests can share one network.
- Guests can subscribe to pregame-start and kicks push notifications just like full accounts; subscriptions are keyed by the persistent user id and cleared when they leave the game.
- The admin switch lives in Policy -> Moderation -> Guest Play (`GET/POST /api/mod/guestSignups`, permission `manageGuestSignups`). It is stored in the `SiteSetting` document `guestSignups` and defaults to enabled. Existing guest sessions are unaffected when disabled.
- Guest IPs and fingerprint records (including the derived `restrictDigest` when verified components exist) are appended to the user's evidence on creation and on every game join (`modules/userEvidence.js`), and full sanitized components are stored in `FingerprintDiagnostic` (kept forever). Discord OAuth stashes the verified fingerprint in the session under a short-lived, single-use attempt id (sent as OAuth `state`) before redirecting and consumes only the matching callback entry. Local OAuth testing needs `DISCORD_CALLBACK_URL` set to the same localhost origin and API path as the frontend (the development fallback `http://127.0.0.1:3000/...` does not share the `localhost` cookie or the `/api` mount).
- Unlinking two accounts records a symmetric, permanent `AccountUnlink` exception until staff explicitly link them again. It preserves all IPs, fingerprints, and diagnostic history. The pair is excluded from inferred alt lists and linked-account ban propagation, and does not trigger guest-seat conflicts with each other. An authenticated guest upgrading in place keeps the same exception for shared-IP/device ban or restriction checks; anonymous signups and new guest creation have no known account pair and remain subject to normal checks. Exceptions never waive a direct ban on the account itself, independent network restrictions, or matches to third accounts. Previously deleted evidence is not reconstructed.

## IP reputation data (required)

Guests are refused over VPN / proxy / hosting networks using local data, so the IPQS sign-up API is not called on every game join. The data is **not committed** (gitignored, ~130 MB) and guest play **fails closed** without it: guest creation and joins return "Guest play is temporarily unavailable. Please sign in to play." until the files exist.

Install or refresh the data (DB-IP City/ASN Lite MMDBs + X4BNet VPN/datacenter prefix lists):

```bash
node scripts/update-ip-reputation.js            # writes data/ip-reputation/
node scripts/update-ip-reputation.js --dir /srv/files  # or IP_REPUTATION_DIR=/srv/files
```

The sets change monthly; refresh on a schedule (e.g. a monthly cron job) and restart or wait for the next process start to load new files (`modules/startup.js` logs a warning when the data is unavailable). `modules/ipReputation.js` exposes `classify(ip)` / `status()`; `IP_REPUTATION_DIR` overrides the default directory.

## Tests

```bash
npx mocha --exit test/guestAuth.test.js test/guestConnectVpn.test.js \
  test/guestPolicy.test.js test/guestGameSeatPriority.test.js test/ipReputation.test.js
```

The v2 fingerprint tests (`test/accountLinkage*.test.js`, `test/fingerprint*.test.js`, `test/plotArmor.test.js`) need `FINGERPRINT_TEST_MONGO_URI`.
