# UltiMafia Wrapped

Generate one snapshot on the archive host with Python 3.10+ (standard library). The input is opened read-only; stdout contains **all accounts' derived recaps**. Keep the output outside the repository and web root. Do not put it in frontend assets.

```sh
umask 077
python3 scripts/wrapped.py /path/to/mafia.db 2026 --since 2026-04-20 > wrapped.tmp && mv wrapped.tmp wrapped.json
```

Use `--since` to avoid sparse records before continuous collection; omit it for a complete year. Transfer the JSON privately. Set `WRAPPED_PATH` to an absolute path readable by the www process (mount read-only if containerized). Restart www after changing the file; each worker caches its snapshot. Without the variable the menu item is hidden. Sign in and open `/user/wrapped`. `/api/user/me/wrapped` accepts no account selector, returns 204 for no data and never returns a reporter list. Do not publicly cache the response.

- Lobby promotion: for 14 days from the snapshot file's modification time, signed-in non-guests with a recap see a dismissible banner above the game list. Set `WRAPPED_LAUNCH_DATE` to a UTC timestamp (e.g. `2026-12-25T00:00:00Z`) to pin the window across file refreshes. Dismissal is per browser, account and recap year. The avatar menu remains available after the promotion ends.
- Time and activity: public Mafia games by start date UTC with positive elapsed time. First/last are observed games, not a claim of uninterrupted coverage. Full match durations include dead time and can overlap. Active accounts have at least one eligible seat matched through the populated users list; missing users and marked guests are excluded. Ranks are 1 + number with strictly more games.
- Results: individual winning seat IDs, not winning factions. Games without a winner matching the roster count toward activity but not win rate. Roles are original roles when recorded.
- Social: non-anonymous tables only. Count full username occurrences among other seated accounts in unprefixed village vote chat, ignoring case, whispers and marked dead senders. Nicknames and off-table mentions are missed; ordinary words can match. Names shown are the latest public game names in the archive; top-five rankings merge matching display names. No chat text is exported.
- Votes: count attributed `vote` events (not unvotes) in non-anonymous tables' `Vote to Condemn` records. Re-votes count again; self-votes, unmatched seats, hidden ballots and anonymous tables are excluded. “Voted”/“voted by” exclude self-votes and rank other accounts. Mafia vote rate divides non-self votes for targets whose starting alignment is `Mafia` by all non-self votes. Conversions can change final alignment.
- Moderation: queried separately from MongoDB, site-wide for the snapshot calendar year UTC (not limited to game coverage). Count each reporter submission on its own date, falling back to the original reporter for legacy records. Violation tickets count by creation date, not currently active penalties. Offline archive previews have no moderation data.

Checks: `python3 -B -m unittest discover -s scripts -p test_wrapped.py` and `node_modules/.bin/mocha test/Wrapped.js`.
