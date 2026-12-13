# Removing one orphaned tutorial

New workers cancel abandoned tutorials themselves. An orphan from a crashed or
removed worker may still have a Redis lobby and seat. Do not use game age or
absence from `gameServers` as the signal: a draining worker deliberately leaves
that registry while it still owns live games.

1. Identify the exact game ID, host account ID and worker port from the target
   Redis database. Confirm the worker is dead in its **own network namespace**
   and fence that port against worker startup/reuse until readback is complete.
   If there is more than one worker host or you cannot establish this fence,
   do not run cleanup. Leave any live or draining worker alone.
2. From that same worker network namespace, with `REDIS_URL` and `REDIS_DB`
   explicitly set to the reviewed database, run a dry run:

   ```sh
   node scripts/cleanup-orphan-tutorial.js GAME_ID HOST_ID PORT
   ```

3. Only for the reviewed result, and with the fence still in place, rerun:

   ```sh
   node scripts/cleanup-orphan-tutorial.js GAME_ID HOST_ID PORT --apply-confirmed-fenced-port
   ```

Both modes require a refused loopback TCP connection; other network failures
are not accepted. The Redis operation atomically verifies the port is not
registered, the exact record is a private, unscheduled and unranked tutorial,
and each seat pointer still names the target game before deleting it. It does
not alter the worker registry, other games, MongoDB, or any pointer to a new
game. A registered-but-dead port is intentionally refused; resolve its registry
entry separately after confirming and fencing the worker. If a command times
out, check the exact record before retrying. The tool has no bulk or automatic
mode and is not called by the application.
