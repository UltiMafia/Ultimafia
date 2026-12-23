const net = require("net");
const path = require("path");
const { spawn } = require("child_process");
const WebSocket = require("ws");
const { parseMessage } = require("../../lib/sockets");

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function getFreePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

async function startChatServer() {
  const port = await getFreePort();
  const proc = spawn(process.execPath, [path.join(__dirname, "../../modules/chat.js")], {
    env: {
      ...process.env,
      CHAT_PORT: String(port),
      SOCKET_PING_INTERVAL: "60000",
      SERVER_SOCKET_PING_INTERVAL: "60000",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let output = "";
  let exited = false;
  const capture = (chunk) => {
    output = `${output}${chunk}`.slice(-8000);
  };
  proc.stdout.on("data", capture);
  proc.stderr.on("data", capture);
  proc.on("exit", () => {
    exited = true;
  });

  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    if (exited) {
      throw new Error(`chat server exited during startup\n${output}`);
    }
    const ready = await new Promise((resolve) => {
      const ws = new WebSocket(`ws://127.0.0.1:${port}`);
      const timer = setTimeout(() => {
        try {
          ws.terminate();
        } catch (e) {}
        resolve(false);
      }, 1000);
      ws.on("message", (raw) => {
        raw = raw.toString();
        if (raw === "p") {
          try {
            ws.send("p");
          } catch (e) {}
          return;
        }
        try {
          const [eventName] = parseMessage(raw);
          if (eventName === "connected") {
            clearTimeout(timer);
            ws.terminate();
            resolve(true);
          }
        } catch (e) {}
      });
      ws.on("error", () => {
        clearTimeout(timer);
        resolve(false);
      });
    });
    if (ready) {
      return {
        port,
        proc,
        output: () => output,
      };
    }
    await sleep(100);
  }

  try {
    proc.kill("SIGKILL");
  } catch (e) {}
  throw new Error(`chat server did not start on port ${port}\n${output}`);
}

function stopChatServer(server) {
  if (server && server.proc) {
    try {
      server.proc.kill("SIGKILL");
    } catch (e) {}
  }
}

module.exports = { startChatServer, stopChatServer };
