import assert from "node:assert/strict";
import test from "node:test";
import {
  WARNING_ACTIVE_PERIOD_MS,
  getReportStatus,
  getWarningActiveUntil,
  isActiveViolation,
  isDismissedReport,
  isWarningReport,
  partitionRapSheetReports,
} from "../src/utils/rapSheet.js";

const NOW = Date.UTC(2026, 11, 30, 12, 0, 0);
const DAY_MS = 24 * 60 * 60 * 1000;

function makeWarning(id, completedAt, extra = {}) {
  return {
    id,
    completedAt,
    finalRuling: { warning: true, notes: "Be nice." },
    ...extra,
  };
}

function makeViolation(id, status, activeUntil = null) {
  return {
    id,
    completedAt: NOW - 10 * DAY_MS,
    finalRuling: {
      violationName: "Game Throwing (1st Offense)",
      notes: "Threw game.",
    },
    violationTicket: status ? { status, activeUntil } : undefined,
  };
}

function makeDismissed(id, extra = {}) {
  return {
    id,
    completedAt: NOW - DAY_MS,
    finalRuling: { notes: "No violation found." },
    ...extra,
  };
}

test("warning active period is 30 days", () => {
  assert.equal(WARNING_ACTIVE_PERIOD_MS, 30 * DAY_MS);
});

test("fresh warning is active for 30 days and exposes activeUntil", () => {
  const completedAt = NOW - 5 * DAY_MS;
  const warning = makeWarning("w1", completedAt);

  assert.equal(isWarningReport(warning), true);
  assert.equal(isDismissedReport(warning), false);
  assert.equal(getWarningActiveUntil(warning), completedAt + WARNING_ACTIVE_PERIOD_MS);
  assert.equal(getReportStatus(warning, NOW), "active");
  assert.equal(isActiveViolation(warning, NOW), true);
});

test("warning is active right before 30 days and expired at exactly 30 days", () => {
  const justActive = makeWarning("w-before", NOW - WARNING_ACTIVE_PERIOD_MS + 1);
  const exactlyExpired = makeWarning("w-exact", NOW - WARNING_ACTIVE_PERIOD_MS);
  const wellExpired = makeWarning("w-old", NOW - 90 * DAY_MS);

  assert.equal(getReportStatus(justActive, NOW), "active");
  assert.equal(isActiveViolation(justActive, NOW), true);

  assert.equal(getReportStatus(exactlyExpired, NOW), "expired");
  assert.equal(isActiveViolation(exactlyExpired, NOW), false);
  assert.equal(getWarningActiveUntil(exactlyExpired), NOW);

  assert.equal(getReportStatus(wellExpired, NOW), "expired");
  assert.equal(isActiveViolation(wellExpired, NOW), false);
});

test("existing warning completedAt works with Date objects and ISO strings", () => {
  const completedAtMs = NOW - 10 * DAY_MS;
  const fromDate = makeWarning("w-date", new Date(completedAtMs));
  const fromIso = makeWarning("w-iso", new Date(completedAtMs).toISOString());

  assert.equal(getWarningActiveUntil(fromDate), completedAtMs + WARNING_ACTIVE_PERIOD_MS);
  assert.equal(getReportStatus(fromDate, NOW), "active");
  assert.equal(getWarningActiveUntil(fromIso), completedAtMs + WARNING_ACTIVE_PERIOD_MS);
  assert.equal(getReportStatus(fromIso, NOW), "active");

  const oldIso = makeWarning("w-old-iso", new Date(NOW - 31 * DAY_MS).toISOString());
  assert.equal(getReportStatus(oldIso, NOW), "expired");
  assert.equal(isActiveViolation(oldIso, NOW), false);
});

test("warning with missing or invalid completedAt is inactive with null status and activeUntil", () => {
  for (const completedAt of [
    undefined,
    null,
    0,
    -1000,
    NaN,
    Infinity,
    "",
    "not-a-date",
    new Date("invalid"),
  ]) {
    const warning = makeWarning(`w-invalid-${String(completedAt)}`, completedAt);
    assert.equal(getWarningActiveUntil(warning), null, String(completedAt));
    assert.equal(getReportStatus(warning, NOW), null, String(completedAt));
    assert.equal(isActiveViolation(warning, NOW), false, String(completedAt));
  }
});

test("dismissed reports remain inactive even if completed recently or carrying a ticket", () => {
  const dismissed = makeDismissed("d1");
  const dismissedNoRuling = { id: "d2", completedAt: NOW, finalRuling: null };
  const dismissedFalseWarning = {
    id: "d3",
    completedAt: NOW,
    finalRuling: { warning: false, notes: "Dismissed." },
  };
  const dismissedWithTicket = makeDismissed("d4", {
    violationTicket: { status: "active", activeUntil: NOW + DAY_MS },
  });

  for (const report of [
    dismissed,
    dismissedNoRuling,
    dismissedFalseWarning,
    dismissedWithTicket,
  ]) {
    assert.equal(isWarningReport(report), false, report.id);
    assert.equal(isDismissedReport(report), true, report.id);
    assert.equal(getReportStatus(report, NOW), null, report.id);
    assert.equal(isActiveViolation(report, NOW), false, report.id);
  }
});

test("regular violation ticket status handling is unchanged", () => {
  const active = makeViolation("v-active", "active", NOW + 10 * DAY_MS);
  const permanent = makeViolation("v-perm", "permanent", 0);
  const expired = makeViolation("v-exp", "expired", NOW - DAY_MS);
  const missingTicket = makeViolation("v-none", null);
  const unknownStatus = makeViolation("v-unk", "appealed");

  assert.equal(getWarningActiveUntil(active), null);
  assert.equal(getReportStatus(active, NOW), "active");
  assert.equal(isActiveViolation(active, NOW), true);

  assert.equal(getReportStatus(permanent, NOW), "permanent");
  assert.equal(isActiveViolation(permanent, NOW), true);

  assert.equal(getReportStatus(expired, NOW), "expired");
  assert.equal(isActiveViolation(expired, NOW), false);

  assert.equal(getReportStatus(missingTicket, NOW), null);
  assert.equal(isActiveViolation(missingTicket, NOW), false);

  assert.equal(getReportStatus(unknownStatus, NOW), null);
  assert.equal(isActiveViolation(unknownStatus, NOW), false);
});

test("partitionRapSheetReports groups active and inactive reports at a single timestamp", () => {
  const reports = [
    makeWarning("w-active", NOW - 29 * DAY_MS),
    makeWarning("w-boundary", NOW - WARNING_ACTIVE_PERIOD_MS),
    makeWarning("w-expired", NOW - 45 * DAY_MS),
    makeWarning("w-missing", null),
    makeViolation("v-active", "active", NOW + 5 * DAY_MS),
    makeViolation("v-perm", "permanent", 0),
    makeViolation("v-expired", "expired", NOW - 5 * DAY_MS),
    makeDismissed("d1"),
  ];

  const { activeReports, inactiveReports } = partitionRapSheetReports(reports, NOW);

  assert.deepEqual(
    activeReports.map((r) => r.id),
    ["w-active", "v-active", "v-perm"]
  );
  assert.deepEqual(
    inactiveReports.map((r) => r.id),
    ["w-boundary", "w-expired", "w-missing", "v-expired", "d1"]
  );
});

test("partitionRapSheetReports handles empty/nullish input and null reports", () => {
  assert.deepEqual(partitionRapSheetReports([], NOW), {
    activeReports: [],
    inactiveReports: [],
  });
  assert.deepEqual(partitionRapSheetReports(undefined, NOW), {
    activeReports: [],
    inactiveReports: [],
  });
  assert.equal(isActiveViolation(null, NOW), false);
  assert.equal(getReportStatus(null, NOW), null);
  assert.equal(getWarningActiveUntil(null), null);
});
