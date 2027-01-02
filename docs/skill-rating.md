# Skill Ratings

Ultimafia's leaderboard rating is a faction-aware variant of OpenSkill
(AspectSkill) over ranked and competitive Mafia games.

## Model

- Each game is split into teams by the `playerAlignmentMap` (Village, Mafia,
  Cult, Independent), not by winner/loser. Multi-faction games and co-winners
  are rated against every winner/loser faction pair.
- Team skill is the mean of its members' ratings (`1/n`, not the sum): faction
  sizes come from the setup and are not a strength multiplier.
- A game is skipped when it is not ranked/competitive Mafia, is broken, had
  bots, was refunded, lacks alignment data, has a split faction result (some
  members of one alignment won and some lost), or has nobody/everybody winning.
- Parameters: `beta = 18`, `dynamicsFactor (tau) = 0.02`, default rating
  `mu = 25`, `sigma = 8.333`, variance floor `0.01`.
- Faction imbalance is priced in by a hierarchical empirical-Bayes prior:
  `setup -> faction sizes -> global`. Each bucket is shrunk toward the one
  above it with pseudo-counts `K_SETUP = 300`, `K_SIZE = 100`,
  `K_GLOBAL = 4`. The prior probability enters the win probability as a logit;
  winning as the favoured side moves ratings less than winning as an underdog.
- A faction's result is credited only when every member of that faction is on
  the same side of the result; split results are left unrated rather than
  guessed at.

## Ranking, thresholds and provisional ratings

- Ratings do not decay while inactive. Stored `mu` and `sigma` stay unchanged
  until the next rated game and are displayed as-is.
- Profiles and the leaderboard share one ranking population: non-deleted
  players with at least `MIN_RATED_GAMES = 100` rated games and statistics not
  hidden. Players are ranked by `mu - 0.5 * sigma` (a mild uncertainty penalty)
  with equal scores sharing a rank (1, 1, 3); pagination only slices the sorted
  rows and never renumbers ranks. `mu - 3 * sigma` was ranking mostly by games
  played because `sigma` contracts slowly under `beta = 18`.
- Players with 1 to `MIN_RATED_GAMES - 1` rated games have a **provisional
  rating**: profiles and in-game player cards show their rating and explicitly
  label it provisional, with progress toward the threshold
  (`gamesPlayed / required`) and no leaderboard rank or tier. They are excluded
  from the leaderboard population until they reach the threshold. Players with
  zero rated games still show only the progress counter.
- Tiers are percentile bands of that ranking score over the same population
  (Master top 2%, Diamond next 8%, Platinum next 15%, Gold next 25%, Silver
  next 30%, Bronze bottom 20%).
- Profile responses expose `mu`, `sigma`, `conservativeRank`, `provisional`,
  `required`, rank, tier and `lastRatedAt`. `GET
  /api/user/:id/rating-history` returns `provisional`, `minRatedGames`,
  post-game snapshots `{ t, mu, sigma, r, d }`, and the current point.
  Hidden-statistics users get no rating fields and an empty history.

## Experiments (archive data, prequential)

Evaluated on the archived rated games since 2026-04-22 (5,422 faction-eligible
games), predicting each game before updating ratings or the faction prior.
Selected hyperparameters on the first 70% and confirmed on the last 30%.

- Old winners-vs-losers model (`beta = 6`, no prior) vs new model on the same
  5,422 games: log-loss 0.69446 -> 0.68817 full, 0.68764 -> 0.68329 on the
  held-out tail; Brier 0.25059 -> 0.24750; accuracy 52.31% -> 53.84% full and
  53.10% -> 56.05% tail. Paired full-series log-loss improvement is -0.00628
  (95% CI [-0.01004, -0.00258]).
- Both changes matter: raising `beta` from 6 to 18 removes overconfidence, and
  alignment teams plus the hierarchical prior add another ~0.0024 log-loss
  improvement. The prior model alone/full ablation and beta/tau sweeps are in
  the PR description; `beta = 18, tau = 0.02` is a flat optimum.
- No extra game filters are recommended: minimum players (>=6/7), minimum
  duration (>=120/180/300s), two-faction-only and lobby filters all had 95%
  confidence intervals including zero on the remaining games' log-loss and
  only reduced coverage.
- Raising the display cutoff from 25 to 50 rated games improved the correlation
  between displayed rank and future win rate above faction expectation across
  temporal splits (e.g. mean Spearman 0.233 -> 0.278 on >=10 future games).
- Ranking sigma multiplier k in `mu - k*sigma`: k = 0 and k = 0.5 tied at the
  top out-of-sample correlation and top-25 future win-rate edge; k = 3 was
  measurably worse (mean top-25 edge -0.85 pp). k = 0.5 keeps a mild
  uncertainty penalty without reordering by games played.
- Inactivity decay was removed: ratings now stay at their stored values while
  players are inactive. The leaderboard cutoff was raised to 100 rated games,
  with provisional ratings shown on profiles and player cards for players with 1-99 rated games.

## Backfilling the archived games

The archived SQLite database (on the archive host under
`Documents/ultimafia-alt-finder/mafia.db`) stores full game JSON for ~9.8k
games. Only a compact metadata export is needed for ratings.

1. On the archive host, export the rated games to gzipped JSONL:

   ```bash
   python3 scripts/export_skill_rating_archive.py /path/to/mafia.db \
       -o skill-rating-archive.jsonl.gz
   ```

2. Copy the export somewhere the backend can read it (for production, copy it
   into the backend container or its mounted checkout).

3. Preview, then run the backfill replay (it resets all users' ratings and
   rebuilds them chronologically by game completion time from the archive +
   any MongoDB games in the rated window). To recalculate the existing ratings
   after removing inactivity decay, use the dedicated migration, which requires
   the SQLite archive export because production prunes old games:

   ```bash
   node migrations/recalculateSkillRatingsNoDecay.js \
       --archive=/path/to/skill-rating-archive.jsonl.gz --dry-run
   node migrations/recalculateSkillRatingsNoDecay.js \
       --archive=/path/to/skill-rating-archive.jsonl.gz
   ```

   The generic backfill command remains available:

   ```bash
   node migrations/backfillSkillRatings.js \
       --archive=/path/to/skill-rating-archive.jsonl.gz --dry-run
   node migrations/backfillSkillRatings.js \
       --archive=/path/to/skill-rating-archive.jsonl.gz
   ```

   The real (non-dry-run) backfill first acquires the `skillRatingBackfill`
   `SiteSetting` lock. While it is held, rated-game finalization
   (`_doEndPostgame`), live rating updates and moderator refunds wait instead
   of racing the snapshot: any game that finishes after the snapshot is taken
   is applied after the rebuild completes against the new state, and any game
   already in the snapshot is not applied twice. The script keeps the lock
   through the snapshot read, replay and all MongoDB writes, then releases it
   in a `finally` block (a stale lock from a crashed run expires after 30
   minutes). Do not start a second backfill while one is running. The dry run
   reads the snapshot without taking the lock because it does not write.

   The script is idempotent and rebuilds `SkillRatingHistory`, `FactionStat`,
   and the `skillRatingChanges` / `skillRatingFactionObservations` attached to
   game documents still present in MongoDB. Archived games that are not in
   MongoDB still contribute to ratings and rating history; full game documents
   are not imported (game review pages are unaffected). Eligibility uses
   `startTime >= 2026-04-22T04:00:00Z`; replay uses completion time
   (`endTime`, with deterministic tie-breakers) so overlapping games are
   applied in the order they finished. Refunded game IDs are stored durably in
   `SkillRatingRefund` independently of MongoDB game expiration, so later
   backfills skip refunded games even after their game document is gone.

4. Live games update ratings through `modules/skillRating.js` using the same
   algorithm, loading/updating `FactionStat` counts in MongoDB after each game,
   and record the exact faction observations they applied on the game document.
   Moderator refunds reverse the `mu` delta, decrement only those recorded
   observations (legacy games without recorded observations are not
   decremented), remove that game's history point, restore `lastRatedAt` from
   the latest remaining rated game, and persist the refunded game ID in
   `SkillRatingRefund`.
