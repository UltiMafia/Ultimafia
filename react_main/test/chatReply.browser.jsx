// Browser fixture for test/run-chat-reply.cjs: the real TextMeetingLayout chat
// with plain lines, a reply drawn as one row, a long multi-line reply, and a
// reply whose quote is not directly above it.
//
// Query: layout (messageLayout setting), st (state; -1 is pregame), anon=1
// (anonymous senders), noreply=1 (no reply handler, so rows are drawn exactly
// as without the reply feature), spec=1 (replies are spectator chat), dead=1
// (repliers are dead), ts=0 (timestamps off), styled=1 (AlageRheba10 and Bob
// have their own name colour, animated name, name font and text colour, so a
// reply's reference can be checked against the original line's row).
import React from "react";
import ReactDOM from "react-dom";
import { AlertList } from "../src/components/Alerts";
import { BrowserRouter } from "react-router-dom";
import { Box, createTheme, ThemeProvider } from "@mui/material";
import { GameTypeContext, IsPhoneDeviceContext, PlayerRows, SpectatorRows, TextMeetingLayout } from "../src/pages/Game/Game";
import { RosterTypingProvider } from "../src/pages/Game/RosterTyping";
import { GameContext, SiteInfoContext, UserContext } from "../src/Contexts";
import { filterProfanity } from "../src/components/Basic";
import { slurs } from "../src/constants/filteredStrings";
import { makeReplyTarget, redirectTypingToChat } from "../src/utils/messageReply";
import "../src/css/main.css";
import "../src/css/game.css";

const params = new URLSearchParams(window.location.search);
const layout = params.get("layout") || "default";
const anon = params.get("anon") === "1";
const st = Number(params.get("st") || -1);
const stName = st === -1 ? "Pregame" : st === -2 ? "Postgame" : "Day 1";
const themeMode = params.get("theme");
if (themeMode === "light" || themeMode === "dark") {
  document.documentElement.classList.add(`${themeMode}-mode`);
}
const theme = createTheme({ palette: {
  mode: themeMode === "dark" || (themeMode === "auto" && window.matchMedia("(prefers-color-scheme: dark)").matches) ? "dark" : "light",
} });
const user = {
  id: "u1",
  loggedIn: true,
  settings: {},
  autoContrastColor: (c) => c,
};
const S = (id) => (anon ? "anonymous" : id);
const spec = params.get("spec") === "1";
const membership = params.get("membership") === "1";
const dead = params.get("dead") === "1";
// Extra flags for the reply lines (spectator chat, dead sender).
const R = { ...(spec ? { spectatorChat: true } : {}), ...(dead ? { alive: false } : {}) };
const t0 = 1761500000000;
const styled = params.get("styled") === "1";
// roles=1 turns role mentions on and gives the quoted line two of them, so a
// reply's reference can be checked for the space between a highlighted role
// and the words beside it.
const rolesOn = params.get("roles") === "1";
// sticker=1 puts a custom sticker in the quoted line. Replies collapse stickers
// to a "Click to see sticker" label, which is itself a flex box, so the reply
// text has to lay it out inline.
const stickerOn = params.get("sticker") === "1";
// decor=1 puts every inline decoration the quoted line can hold into one line:
// a role mention, a site emote and a collapsed sticker.
const decorOn = params.get("decor") === "1";
// emote=1 puts a custom emote between two words, so the space to its right can
// be measured on a normal message row.
const emoteOn = params.get("emote") === "1";
// A role mention is normally an icon plus coloured text, which hides a missing
// space behind the icon's own margin. The user's report is a highlighted chip
// that ends exactly at the word, so the fixture paints the mention the same way
// to make the gap measurable in a screenshot.
if (rolesOn) {
  const style = document.createElement("style");
  style.textContent = `
    .reply-reference-text span[style*="inline-flex"] {
      background: rgba(233, 30, 99, 0.85);
      color: #fff;
      border-radius: 2px;
      padding: 0 2px;
    }
  `;
  document.head.appendChild(style);
}
// Per-message colours, as the server stamps them on every line.
const COLORS = {
  pA: { nameColor: "#1f9d55", textColor: "#c2185b" },
  pB: { nameColor: "#1565c0", textColor: "#e65100" },
};
const msgs0 = [
  {
    id: "m1aaaaaa",
    senderId: S("pA"),
    meetingId: "v1",
    content: emoteOn
      ? "hello box %AlageRheba10 world"
      : decorOn
        ? "Cop testing gun box"
      : rolesOn
        ? "Cop yeah no I'm Mafioso with an inno on Raya"
        : stickerOn
          ? "testing box"
          : "testing",
    ...(stickerOn || decorOn
      ? { customStickers: { box: { name: "box", path: "images/icon-192.png" } } }
      : {}),
    ...(emoteOn
      ? { customEmotes: { box: { name: "box", path: "images/icon-192.png" } } }
      : {}),
    time: t0,
    quotable: true,
  },
  {
    id: "m2aaaaaa",
    senderId: S("pB"),
    meetingId: "v1",
    content: "plain line from bob",
    time: t0 + 1000,
    quotable: true,
  },
  {
    id: "q1aaaaaa",
    isQuote: true,
    senderId: S("pC"),
    meetingId: "v1",
    messageId: "m1aaaaaa",
    fromMeetingId: "v1",
    fromState: st,
    time: t0 + 2000,
  },
  {
    id: "r1aaaaaa",
    senderId: S("pC"),
    meetingId: "v1",
    // Exercise UserText's normal message processing through emotify,
    // iconUsername, and roleify under one real reply row.
    content: decorOn
      ? "hello box %AlageRheba10 Cop yeah no I'm Mafioso with an inno on Raya"
      : "yo im replying to this @Vinman",
    replyTo: "q1aaaaaa",
    time: t0 + 2001,
    quotable: true,
    ...R,
  },
  {
    id: "q2aaaaaa",
    isQuote: true,
    senderId: S("pB"),
    meetingId: "v1",
    messageId: "m1aaaaaa",
    fromMeetingId: "v1",
    fromState: st,
    time: t0 + 3000,
  },
  {
    id: "m3aaaaaa",
    senderId: S("pB"),
    meetingId: "v1",
    content: "a plain quote above (not a reply)",
    time: t0 + 4000,
    quotable: true,
  },
  {
    id: "q3aaaaaa",
    isQuote: true,
    senderId: S("pA"),
    meetingId: "v1",
    messageId: "m2aaaaaa",
    fromMeetingId: "v1",
    fromState: st,
    time: t0 + 5000,
  },
  {
    id: "m4aaaaaa",
    senderId: S("pB"),
    meetingId: "v1",
    content: "someone talks in between",
    time: t0 + 5001,
    quotable: true,
  },
  {
    id: "m5aaaaaa",
    senderId: S("pB"),
    meetingId: "v1",
    content:
      "a long line that wraps onto several lines so the row is taller than one line of text, which is where the reply button has room under the pin anyway and should sit at the bottom right corner",
    time: t0 + 4500,
    quotable: true,
  },
  {
    id: "q5aaaaaa",
    isQuote: true,
    senderId: S("pA"),
    meetingId: "v1",
    messageId: "m5aaaaaa",
    fromMeetingId: "v1",
    fromState: st,
    time: t0 + 4600,
  },
  {
    id: "r5aaaaaa",
    senderId: S("pA"),
    meetingId: "v1",
    content:
      "a multi-line reply @Vinman: lorem ipsum dolor sit amet consectetur adipiscing elit sed do eiusmod tempor incididunt ut labore et dolore magna aliqua ut enim",
    replyTo: "q5aaaaaa",
    time: t0 + 4601,
    quotable: true,
    ...R,
  },
  {
    id: "r3aaaaaa",
    senderId: S("pA"),
    meetingId: "v1",
    content: "reply whose quote is not directly above",
    replyTo: "q3aaaaaa",
    time: t0 + 5002,
    quotable: true,
    ...R,
  },
  // Vinman talks, then replies within 30s: a follow-up from the same sender
  // (no header of its own).
  {
    id: "m6aaaaaa",
    senderId: S("pC"),
    meetingId: "v1",
    content: "first line from vinman",
    time: t0 + 6000,
    quotable: true,
  },
  {
    id: "q6aaaaaa",
    isQuote: true,
    senderId: S("pC"),
    meetingId: "v1",
    messageId: "m4aaaaaa",
    fromMeetingId: "v1",
    fromState: st,
    time: t0 + 6500,
  },
  {
    id: "r6aaaaaa",
    senderId: S("pC"),
    meetingId: "v1",
    content: "follow-up reply from vinman",
    replyTo: "q6aaaaaa",
    time: t0 + 6501,
    quotable: true,
    ...R,
  },
];
const msgs = msgs0.map((m) =>
  styled && !m.isQuote && COLORS[m.senderId]
    ? { ...m, ...COLORS[m.senderId] }
    : m
);
const meeting = {
  id: "v1",
  name: st < 0 ? stName : "Village",
  messages: msgs,
  speech: true,
  canTalk: true,
  amMember: true,
  members: [{ id: "pA" }, { id: "pB" }, { id: "pC" }],
  votes: {},
};
const STYLES = {
  pA: {
    nameFont: "georgia",
    animatedNameColor: "gradient",
    nameGradientColorA: "#ff0080",
    nameGradientColorB: "#00e5ff",
  },
  pB: { nameFont: "mono", animatedNameColor: "pulse" },
};
const players = {
  pA: { id: "pA", name: "AlageRheba10", userId: "uA", avatar: true, ...(styled ? STYLES.pA : {}) },
  pB: { id: "pB", name: "Bob", userId: "uB", ...(styled ? STYLES.pB : {}) },
  pC: { id: "pC", name: "Vinman", userId: "uC" },
};
const game = {
  gameId: "fixture",
  review: false,
  history: {
    currentState: st,
    states: {
      [st]: {
        name: stName,
        meetings: { v1: meeting },
        alerts: [],
        selTab: "v1",
      },
    },
  },
  stateViewing: st,
  updateHistory: () => {},
  isSpectator: false,
  options: {},
  players,
  self: "pC",
  spectators: {},
  settings: {
    messageLayout: layout,
    timestamps: params.get("ts") !== "0",
    highlightMentions: true,
    roleMentions: rolesOn || decorOn,
  },
  socket: { on: () => {}, send: () => {} },
  isolatedPlayers: new Set(),
  getSetupGameSetting: () => undefined,
  setup: { gameSettings: [] },
  onMessageQuote: (m) => window.__quotes.push(m.id),
  onMessageReply:
    params.get("noreply") === "1"
      ? undefined
      : (m) => {
          window.__replies.push(m.id);
          window.__setReplyTarget(makeReplyTarget(m, st));
        },
  onPinMessage: (m) => window.__pins.push(m.id),
  isMessagePinned: () => false,
};
// Click to reply. Query: link=1 (a link in Bob's plain line), sys=1 (adds a
// server line). Replies, quotes and pins are recorded in window.__replies,
// __quotes and __pins; window.__unmount() removes the chat.
if (params.get("link") === "1") msgs[1].content += " https://example.com/x";
if (params.get("sys") === "1")
  msgs.push({
    id: "s1aaaaaa",
    senderId: "server",
    meetingId: "v1",
    content: "Bob has been lynched.",
    time: t0 + 7000,
  });
// Long transcript for quote navigation: the original is in delivered history,
// but is not mounted while the quote at the end is visible.
if (params.get("quoteJump") === "1") {
  // AlertList uses the production CSS-variable theme; this legacy fixture
  // uses createTheme, so supply its two positioning tokens explicitly.
  document.documentElement.style.setProperty("--mui-spacing", "8px");
  document.documentElement.style.setProperty("--mui-zIndex-snackbar", "1400");
  msgs.splice(0, msgs.length, msgs[0], ...Array.from({ length: params.get("short") === "1" ? 0 : 400 }, (_, i) => ({
    id: `filler-${i}`, senderId: "pB", meetingId: "v1",
    content: `Filler line ${i}`, time: t0 + (i + 1) * 31000,
  })), {
    id: "quote-original", isQuote: true, senderId: "pC", meetingId: "v1",
    messageId: "m1aaaaaa", fromMeetingId: "v1", fromState: st,
    time: t0 + 500 * 31000,
  });
  if (params.get("replyJump") === "1") msgs.push({
    id: "reply-original", senderId: "pC", meetingId: "v1",
    content: "Reply to the distant original", replyTo: "quote-original",
    time: t0 + 501 * 31000,
  });
  game.updateStateViewing = () => {};
  // The transcript reads game.speechFilters; the fixture below owns that state,
  // so the Filtered switch is applied there instead of on a dead field.
  // Simulate history becoming unavailable after the quote has rendered.
  window.__removeOriginal = () => document.addEventListener("click", () => {
    meeting.messages.splice(0, 1);
  }, { capture: true, once: true });
  game.transcriptWindowing = params.get("fullDOM") !== "1";
  if (params.get("crossState") === "1") {
    const original = msgs.shift();
    msgs.splice(200, 0, original);
    const quote = msgs.pop();
    game.history.currentState = st + 1;
    game.history.states[st + 1] = {
      name: "Night 1", selTab: "v2", alerts: [],
      meetings: { v2: { ...meeting, id: "v2", messages: [{ ...quote, meetingId: "v2" }] } },
    };
    game.stateViewing = st + 1;
  }
}
if (params.has("spectatorReview")) {
  game.review = true;
  game.transcriptWindowing = params.get("fullDOM") !== "1";
  game.history.states[st + 1] = {
    name: "Night 1", alerts: [], meetings: {},
  };
  game.spectators = { watcher: { id: "watcher", name: "Watcher" } };
  if (params.get("spectatorReview") === "1") {
    game.history.spectatorHistory = {
      [st]: { s1: {
        id: "s1", name: "Spectator Meeting", speech: true,
        messages: Array.from({ length: 401 }, (_, i) => ({
          id: `spec-${i}`, senderId: "watcher", meetingId: "s1",
          content: `Spectator line ${i}`, time: t0 + i * 31000,
        })),
      } },
      [st + 1]: { s2: {
        id: "s2", name: "Spectator Meeting", speech: true,
        messages: [{
          id: "spec-quote", isQuote: true, senderId: "watcher", toMeetingId: "s2",
          messageId: "spec-0", fromMeetingId: "s1", fromState: st, time: t0 + 500 * 31000,
        }],
      } },
    };
  }
}
window.__replies = [];
window.__quotes = [];
window.__pins = [];
const root = document.getElementById("root") || document.createElement("div");
if (!root.isConnected) document.body.append(root);
window.__unmount = () => ReactDOM.unmountComponentAtNode(root);
// The game page's own "type to chat" keydown handler (Game.jsx).
window.addEventListener("keydown", (e) => redirectTypingToChat(e));
const mobile = params.get("mobile") === "1";
if (mobile) {
  document.documentElement.style.height = "100%";
  document.body.style.cssText = "margin: 0; height: 100%; overflow: hidden";
}
window.__sent = [];
// Stub transport only: the real SpeechInput builds and sends the reply payload.
game.socket.send = (type, payload) => window.__sent.push({ type, payload });
if (membership) {
  const solo = params.get("solo") === "1";
  const seated = params.get("seated") === "1";
  game.isSpectator = !seated;
  game.self = seated ? (params.get("deadSelf") === "1" ? "pB" : "pC") : "watcher";
  game.spectators = {
    watcher: { id: "watcher", name: "Watcher", watching: true },
    ...(solo ? {} : { peer: { id: "peer", name: "OtherWatcher", watching: true } }),
    former: { id: "former", name: "FormerWatcher", watching: false },
  };
  players.departed = { id: "departed", name: "FormerPlayer", left: true };
  meeting.canTalk = meeting.amMember = seated;
  msgs[0].content = "Hello %formerwatcher, and %FormerPlayer!";
  game.history.states[st].meetings.s1 = {
    id: "s1", name: "Spectator Meeting", speech: true, canTalk: true, amMember: true,
    members: solo ? [{ id: "watcher" }] : [{ id: "watcher" }, { id: "peer" }],
    messages: [],
  };
  game.rolePredictions = {};
  game.history.states[st].roles = {};
  game.history.states[st].dead = { pB: true };
  if (params.get("deadSelf") === "1") game.history.states[st].dead.pA = true;
  if (st !== -1) {
    game.history.states[-1] = {
      ...game.history.states[st],
      name: "Pregame",
      meetings: {},
      selTab: null,
    };
  }
  const typingListeners = new Set();
  game.socket.on = (type, callback) => {
    if (type === "typing") typingListeners.add(callback);
    return callback;
  };
  game.socket.off = (type, callback) => {
    if (type === "typing") typingListeners.delete(callback);
  };
  window.__receiveTyping = (event) => typingListeners.forEach((callback) => callback(event));
  window.__typingListenerCount = () => typingListeners.size;
  game.onMessageQuote = (message, destination) => window.__quotes.push({ message, destination });
}
window.__filteredSwear = filterProfanity("shit", {}, "*", "speech-filter-fixture");
const decodeRot13 = (value) =>
  value.replace(/[a-z]/g, (character) =>
    String.fromCharCode(((character.charCodeAt(0) - 97 + 13) % 26) + 97),
  );
const slurSample = decodeRot13(slurs.find((word) => word === "avttre"));
window.__filteredSlur = filterProfanity(slurSample, { disablePg13Censor: true }, "*");
window.__slurWasMasked = window.__filteredSlur !== slurSample;
function FixtureAlerts({ children }) {
  const [alerts, setAlerts] = React.useState([]);
  window.__showUnrelatedAlert = () => setAlerts([{ id: "integration", type: "warning", text: "Unrelated connection warning" }]);
  if (params.get("quoteJump") !== "1") return children;
  return <SiteInfoContext.Provider value={{
    alerts, hideAlert: () => setAlerts([]),
    showAlert: (text, type) => setAlerts(previous => [...previous, { id: previous.length, text, type }]),
  }}><AlertList />{children}</SiteInfoContext.Provider>;
}
function FixtureGame({ children }) {
  const [replyTarget, setReplyTarget] = React.useState(null);
  const [stateViewing, setStateViewing] = React.useState(game.stateViewing);
  const [history, setHistory] = React.useState(game.history);
  const [speechFilters, setSpeechFilters] = React.useState(
    params.get("filtered") === "1"
      ? { from: "Vinman", contains: "" }
      : { from: "", contains: "" }
  );
  const [isolationEnabled, setIsolationEnabled] = React.useState(false);
  window.__setReplyTarget = setReplyTarget;
  window.__setViewedPhase = setStateViewing;
  window.__ackReply = () => {
    const sent = window.__sent.findLast(({ type }) => type === "reply").payload.message;
    setHistory((current) => {
      const state = current.states[current.currentState];
      const room = state.meetings[sent.meetingId];
      return {
        ...current,
        states: {
          ...current.states,
          [current.currentState]: {
            ...state,
            meetings: {
              ...state.meetings,
              [room.id]: {
                ...room,
                messages: room.messages.concat({
                  ...sent, id: "echoed-reply", senderId: game.self,
                  time: Date.now(), replyTo: "echoed-quote", quotable: true,
                }),
              },
            },
          },
        },
      };
    });
  };
  const updateStateViewing = React.useCallback(
    ({ type, stateNum }) =>
      setStateViewing(type === "current" ? game.history.currentState : stateNum),
    []
  );
  const updateHistory = React.useCallback(({ state, meetingId }) => setHistory(previous => ({
    ...previous, states: { ...previous.states, [state]: { ...previous.states[state], selTab: meetingId } },
  })), []);
  return (
    <IsPhoneDeviceContext.Provider value={mobile}>
      <GameContext.Provider
        value={{
          ...game,
          history,
          stateViewing,
          replyTarget,
          setReplyTarget,
          speechFilters,
          setSpeechFilters,
          isolationEnabled,
          setIsolationEnabled,
          ...(params.get("crossState") === "1" || params.has("spectatorReview")
            ? { stateViewing, history, updateStateViewing, updateHistory }
            : {}),
        }}
      >
        {membership ? <RosterTypingProvider>{children}</RosterTypingProvider> : children}
      </GameContext.Provider>
    </IsPhoneDeviceContext.Provider>
  );
}
ReactDOM.render(
  <BrowserRouter>
    <ThemeProvider theme={theme}>
      <UserContext.Provider value={user}>
        <SiteInfoContext.Provider
          value={{
            showAlert: () => {},
            roles: rolesOn || decorOn
              ? { Mafia: [{ name: "Cop" }, { name: "Mafioso" }, { name: "Doctor" }] }
              : undefined,
            rolesRaw: rolesOn || decorOn
              ? { Mafia: { Cop: {}, Mafioso: {}, Doctor: {} } }
              : undefined,
          }}
        >
          <FixtureAlerts><FixtureGame>
            <GameTypeContext.Provider value={{ singleState: params.get("singleState") === "1" }}>
              <Box
                className="game"
                sx={{
                  width: mobile ? "100%" : 640,
                  height: mobile ? "100dvh" : 700,
                  minHeight: 0,
                  boxSizing: "border-box",
                  backgroundColor: "background.paper",
                  display: "flex",
                  flexDirection: "column",
                }}
              >
                {membership && (
                  <div className="player-list" style={{ width: 250 }}>
                    <PlayerRows players={[players.pA, players.pB, players.pC]} renderMarker={() => null} />
                    <SpectatorRows />
                  </div>
                )}
                <TextMeetingLayout seatActions={false} />
              </Box>
            </GameTypeContext.Provider>
          </FixtureGame></FixtureAlerts>
        </SiteInfoContext.Provider>
      </UserContext.Provider>
    </ThemeProvider>
  </BrowserRouter>,
  root,
  () => (window.__ready = true),
);
