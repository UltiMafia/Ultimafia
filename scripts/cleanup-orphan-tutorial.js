// Run only with the target port fenced against worker startup. See docs/tutorial-cleanup.md.
const net = require("node:net");
const fs = require("node:fs");
const path = require("node:path");
const script = fs.readFileSync(path.join(__dirname, "cleanup-orphan-tutorial.lua"), "utf8");

function parseArgs([gameId, hostId, port, mode, ...extra]) {
  const id = /^[A-Za-z0-9_-]{1,64}$/;
  if (!id.test(gameId || "") || !id.test(hostId || "") ||
      !/^[1-9][0-9]{0,4}$/.test(port || "") || +port > 65535 || extra.length ||
      (mode !== undefined && mode !== "--apply-confirmed-fenced-port")) {
    throw new Error("Usage: node scripts/cleanup-orphan-tutorial.js GAME_ID HOST_ID PORT [--apply-confirmed-fenced-port]");
  }
  return { gameId, hostId, port, apply: mode !== undefined };
}

function confirmNoListener(port) {
  return new Promise((resolve, reject) => {
    const socket = net.createConnection({ host: "127.0.0.1", port: Number(port) });
    socket.setTimeout(2000, () => socket.destroy(new Error("Port probe timed out")));
    socket.once("connect", () => {
      socket.destroy();
      reject(new Error(`Refusing cleanup: port ${port} has a listener`));
    });
    socket.once("error", (error) => {
      if (error.code === "ECONNREFUSED") resolve();
      else reject(error);
    });
  });
}

async function main() {
  const { gameId, hostId, port, apply } = parseArgs(process.argv.slice(2));
  const { REDIS_URL, REDIS_DB } = process.env;
  if (!REDIS_URL || !/^(0|[1-9][0-9]*)$/.test(REDIS_DB || ""))
    throw new Error("Set REDIS_URL and REDIS_DB explicitly; no dotenv or connection defaults are loaded");
  // Running from another network namespace is not a valid check. The operator
  // must also prevent worker restart/port reuse until apply and readback finish.
  await confirmNoListener(port);
  const client = require("redis").createClient({ url: REDIS_URL, db: Number(REDIS_DB),
    retry_strategy: () => new Error("Redis connection failed") });
  const deadline = setTimeout(() => {
    console.error("Redis cleanup timed out; inspect the exact game before retrying");
    client.end(true);
    process.exitCode = 1;
  }, 5000);
  try {
    const evaluate = (mode) => new Promise((resolve, reject) => {
      client.eval(script, 0, gameId, hostId, port, mode,
        (error, result) => error ? reject(error) : resolve(result));
    });
    client.on("error", (error) => { console.error(error.message); process.exitCode = 1; });
    const result = await evaluate(apply ? "apply" : "dry-run");
    if (apply) {
      const readback = await evaluate("verify-removed");
      if (readback !== "removed") throw new Error(`Cleanup not verified: ${readback}`);
    }
    console.log(JSON.stringify({ gameId, hostId, port, result }));
  } finally {
    clearTimeout(deadline);
    client.end(true);
  }
}

if (require.main === module) main().catch((e) => { console.error(e.message); process.exitCode = 1; });
module.exports = { parseArgs, confirmNoListener };
