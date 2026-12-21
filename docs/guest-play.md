# Guest play

Guests are persistent `User` documents (`guest: true`) created without sign-up. They can play every ranked and unranked game and are never allowed in competitive games, tutorials, or the Testing lobby. Guests cannot host; they are shown the sign-up page after `constants.guestGameLimit` (20) finished games.

## Behaviour

- `POST /api/auth/guest` creates a guest from the request IP + device fingerprint. It accepts an optional `name` (4-20 characters, same rules and case-insensitive uniqueness check as account names; omitted falls back to a generated `Guest####`). It refuses banned networks/devices, the blocked mobile carrier ranges (`modules/blockedIpRange.js`), VPNs/proxies/hosting networks, and when the admin switch is off. A guest who picks a name keeps it when converting to a full account.
- Guests show a small inline green leaf next to their name (player list, game chat, lobby chat/DMs, profile, miniprofile, user nav). `GuestLeaf` in `UserWidgets.jsx` is a plain inline SVG (not the white-circle group Badge) so it sits directly after the name at text size in every layout. The flag is carried on game player info (`Player.getPlayerInfo`), cached user info (`modules/redis.js`), chat members and the profile endpoint.
- The guest name screen reuses the sign-up UI: `components/UsernameSetupCard.jsx` (banner, UsernameField, optional profile picture) and `shared/username.js` are shared by `SignupProfile.jsx` and `GuestNamePicker.jsx`, so guests choose a name (and optionally a picture) on the same branded card as new accounts.
- User profiles (`/user/:id/profile`, `/user/:id/friends`) are public so logged-out visitors can view them; account-only `/user/*` pages show a sign-in prompt instead of redirecting silently.
- Game joins `POST /api/game/:id/connect` with the full client fingerprint (including diagnostic components); `GET /api/game/:id/connect` remains for compatibility. The connect, logout, guest and sign-in paths all submit components, recorded permanently (no TTL; `modules/startup.js` drops the old `expiresAt_1` index). Guest gates are re-checked on every join: VPN/hosting refusal (also on reconnect), lobby eligibility, the 20-game limit, and the blocked IP ranges.
- Fingerprint diagnostics in the mod UI label each source (Login, Logout, Guest, Game join, Signup), state that records are kept permanently and show component values on demand.
- Guest-vs-account conflicts: when a real account joins a lobby, any guest on the same exact IP or stable device fingerprint loses its seat to spectators. Real-account-vs-real-account matches are ignored on purpose (shared networks are common and would cause false positives).
- The admin switch lives in Policy -> Moderation -> Guest Play (`GET/POST /api/mod/guestSignups`, permission `manageGuestSignups`). It is stored in the `SiteSetting` document `guestSignups` and defaults to enabled. Existing guest sessions are unaffected when disabled.
- Guest IPs and fingerprint hashes are appended to the user's evidence on creation and on every game join (`modules/userEvidence.js`), and stored in `FingerprintDiagnostic` (kept forever).
- Unlinking two accounts is permanent: `AccountUnlink` suppresses evidence-based re-linking until staff explicitly link them again.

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
