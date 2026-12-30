// Matches the 30-day month convention used for violation tickets in routes/mod.js.
export const WARNING_ACTIVE_PERIOD_MS = 30 * 24 * 60 * 60 * 1000;

export function isWarningReport(report) {
  return report?.finalRuling?.warning === true;
}

export function isDismissedReport(report) {
  return (
    (!report?.finalRuling || !report.finalRuling.violationName) &&
    !isWarningReport(report)
  );
}

function parseCompletedAtMs(completedAt) {
  if (typeof completedAt === "number") {
    return Number.isFinite(completedAt) && completedAt > 0 ? completedAt : null;
  }
  if (completedAt instanceof Date) {
    const ms = completedAt.getTime();
    return Number.isFinite(ms) && ms > 0 ? ms : null;
  }
  if (typeof completedAt === "string" && completedAt.trim() !== "") {
    const ms = Date.parse(completedAt);
    return Number.isFinite(ms) && ms > 0 ? ms : null;
  }
  return null;
}

export function getWarningActiveUntil(report) {
  if (!isWarningReport(report)) return null;
  const completedAtMs = parseCompletedAtMs(report.completedAt);
  if (completedAtMs === null) return null;
  return completedAtMs + WARNING_ACTIVE_PERIOD_MS;
}

export function getReportStatus(report, now = Date.now()) {
  if (!report || isDismissedReport(report)) {
    return null;
  }
  if (isWarningReport(report)) {
    const activeUntil = getWarningActiveUntil(report);
    if (activeUntil === null) return null;
    return activeUntil > now ? "active" : "expired";
  }
  const status = report.violationTicket?.status;
  return status === "active" || status === "expired" || status === "permanent"
    ? status
    : null;
}

export function isActiveViolation(report, now = Date.now()) {
  if (!report || isDismissedReport(report)) {
    return false;
  }
  if (isWarningReport(report)) {
    return getReportStatus(report, now) === "active";
  }
  const status = report.violationTicket?.status;
  return status === "active" || status === "permanent";
}

export function partitionRapSheetReports(reports, now = Date.now()) {
  const activeReports = [];
  const inactiveReports = [];
  for (const report of reports || []) {
    if (isActiveViolation(report, now)) {
      activeReports.push(report);
    } else {
      inactiveReports.push(report);
    }
  }
  return { activeReports, inactiveReports };
}
