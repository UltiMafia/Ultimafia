import { findMessageState } from "./messageQuote.js";

// Match the transcript's displayed minute/second stamp.
export function formatChatTimestamp(value) {
  if (value == null || value === "") return "";
  const time = new Date(value);
  if (!Number.isFinite(time.getTime())) return "";
  return [time.getMinutes(), time.getSeconds()]
    .map((part) => String(part).padStart(2, "0"))
    .join(":");
}

// Transcript rows already know the source state; pinned copies may need the
// existing exact message lookup. Never label a copy with the current phase.
export function messageReportContext(history, message, sourceState) {
  const state = history?.states?.[
    sourceState ?? findMessageState(history, message, undefined)
  ];
  return {
    phaseName: state?.name,
    meetingName: state?.meetings?.[message.meetingId]?.name,
  };
}

export function formatMessageReportDescription(
  message,
  { phaseName, meetingName, gameId, origin } = {}
) {
  const displayTime = formatChatTimestamp(message.time);
  // Absolute UTC time makes the same message locatable across time zones.
  const time = displayTime
    ? `${displayTime} (${new Date(message.time).toISOString()})`
    : "Unknown timestamp";
  const lines = [
    [phaseName || "Unknown phase", meetingName, time].filter(Boolean).join(" \u00b7 "),
  ];
  if (gameId && message.id != null) {
    lines.push(`${origin}${messageLinkPath(gameId, message.id)}`);
  }
  lines.push(message.content ?? "");
  return lines.join("\n");
}

function messageLinkPath(gameId, messageId) {
  return `/game/${encodeURIComponent(gameId)}?message=${encodeURIComponent(messageId)}`;
}

export function linkedMessageId(search) {
  return new URLSearchParams(search).get("message") || null;
}

// Where a linked message is, in the shape a quote uses to find its source.
export function findMessageById(history, messageId) {
  for (const [state, { meetings }] of Object.entries(history?.states || {})) {
    for (const [meetingId, meeting] of Object.entries(meetings || {})) {
      const source = meeting?.messages?.find((entry) => String(entry.id) === messageId);
      if (source) {
        return { fromState: state, fromMeetingId: meetingId, messageId: source.id };
      }
    }
  }
  return null;
}

// Split report text into plain strings and message links. Only the path is
// kept, so report text can never send a moderator to another site.
export function splitMessageLinks(text) {
  const parts = [];
  let end = 0;
  for (const match of text.matchAll(/https?:\/\/[^\s/]+(\/game\/[\w-]+\?message=[\w-]+)/g)) {
    parts.push(text.slice(end, match.index), { to: match[1] });
    end = match.index + match[0].length;
  }
  parts.push(text.slice(end));
  return parts.filter((part) => part !== "");
}
