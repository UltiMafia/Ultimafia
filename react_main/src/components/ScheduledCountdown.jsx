import React, { useEffect, useState } from "react";

const MINUTE = 60 * 1000;

export function formatStartsIn(remainingMs) {
  if (remainingMs <= 0) return "Starting soon";

  const totalMinutes = Math.ceil(remainingMs / MINUTE);
  const days = Math.floor(totalMinutes / (24 * 60));
  const hours = Math.floor((totalMinutes % (24 * 60)) / 60);
  const minutes = totalMinutes % 60;

  if (days > 0) return hours > 0 ? `${days}d ${hours}h` : `${days}d`;
  if (hours > 0) return minutes > 0 ? `${hours}h ${minutes}m` : `${hours}h`;
  return `${minutes}m`;
}

// Text counting down to a scheduled start. Re-renders only when the minute shown
// changes, then stops at "Starting soon".
export function ScheduledCountdown({ scheduled, prefix = "" }) {
  const [now, setNow] = useState(Date.now());
  const remaining = scheduled - now;

  useEffect(() => {
    if (remaining <= 0) return undefined;
    const timeout = setTimeout(
      () => setNow(Date.now()),
      (remaining % MINUTE || MINUTE) + 50
    );
    return () => clearTimeout(timeout);
  }, [scheduled, remaining]);

  return (
    <>
      {remaining > 0 ? prefix : ""}
      {formatStartsIn(remaining)}
    </>
  );
}
