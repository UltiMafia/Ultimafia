import test from "node:test";
import assert from "node:assert/strict";
import {
  findMessageById,
  formatChatTimestamp,
  formatMessageReportDescription,
  linkedMessageId,
  messageReportContext,
  splitMessageLinks,
} from "../src/utils/messageReport.js";

const message = {
  id: "internal-message-id",
  meetingId: "village",
  time: new Date(2026, 11, 23, 10, 12, 23).getTime(),
  content: "This is the reported line.",
};
const history = {
  states: {
    "-2": { name: "Postgame", meetings: {} },
    1: { name: "Day 1", meetings: {
      village: { name: "Village", messages: [message] },
    } },
    2: { name: "Night 1", meetings: {} },
  },
};

test("a report names the phase, meeting and time, then links to the message", () => {
  const context = messageReportContext(history, message, 1);
  const description = formatMessageReportDescription(message, {
    ...context, gameId: "game-1", origin: "https://ultimafia.com",
  });
  assert.equal(formatChatTimestamp(message.time), "12:23");
  assert.equal(description, "Day 1 \u00b7 Village \u00b7 12:23 (" + new Date(message.time).toISOString() + ")\n" +
    "https://ultimafia.com/game/game-1?message=internal-message-id\n" + message.content);
});
test("pinned messages locate the original phase instead of postgame", () => {
  assert.deepEqual(messageReportContext(history, message), {
    phaseName: "Day 1", meetingName: "Village",
  });
});
test("spectator transcript uses its known source state and meeting", () => {
  const spectatorHistory = { states: { 2: { name: "Night 1", meetings: {
    spectator: { name: "Spectators", messages: [message] },
  } } } };
  assert.deepEqual(messageReportContext(spectatorHistory, {
    ...message, meetingId: "spectator",
  }, 2), { phaseName: "Night 1", meetingName: "Spectators" });
});
test("missing metadata is labelled unknown, without guessing a phase or epoch", () => {
  assert.deepEqual(messageReportContext(history, { ...message, id: "missing" }), {
    phaseName: undefined, meetingName: undefined,
  });
  assert.equal(formatMessageReportDescription({ content: "line", time: null }),
    "Unknown phase \u00b7 Unknown timestamp\nline");
});
test("a message link finds its phase and meeting, or nothing when the viewer lacks it", () => {
  const id = linkedMessageId("?message=internal-message-id");
  assert.deepEqual(findMessageById(history, id), {
    fromState: "1", fromMeetingId: "village", messageId: "internal-message-id",
  });
  assert.equal(findMessageById(history, "missing"), null);
  assert.equal(linkedMessageId("?spectate=true"), null);
});
test("report text turns message links into on-site paths and leaves other text alone", () => {
  assert.deepEqual(
    splitMessageLinks("Day 1\nhttps://ultimafia.com/game/g-1?message=m_1\nhello https://example.com/x"),
    ["Day 1\n", { to: "/game/g-1?message=m_1" }, "\nhello https://example.com/x"]
  );
  assert.deepEqual(splitMessageLinks("https://elsewhere.example/game/g?message=m"), [{ to: "/game/g?message=m" }]);
  assert.deepEqual(splitMessageLinks("plain"), ["plain"]);
});
