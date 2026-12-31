import React from "react";
import ReactDOM from "react-dom";
import axios from "axios";
import { BrowserRouter, Route, Routes } from "react-router-dom";
import { CssBaseline, ThemeProvider } from "@mui/material";
import { getSiteTheme } from "../src/constants/themes";
import { SiteInfoContext, UserContext } from "../src/Contexts";
import Moderation from "../src/pages/Policy/Moderation";
import Reports from "../src/pages/Policy/Reports";
import RapSheet from "../src/components/RapSheet";
import "../src/css/main.css";
import "../src/css/user.css";

const palette = new URLSearchParams(window.location.search).get("palette") === "light" ? "light" : "dark";
const canViewReports = new URLSearchParams(window.location.search).get("perms") !== "none";
document.documentElement.classList.add(`${palette}-mode`);
const reports = [
  {
    id: "report-1234567890", status: "in-progress", reportedUserId: "reported1",
    reportedUserName: "ReportedPlayerLongName", reportedUserAvatar: false,
    reporterId: "reporter1", reporterName: "FirstReporterLongName", reporterAvatar: false,
    reporterInfo: [
      { id: "reporter1", name: "FirstReporterLongName", avatar: false },
      { id: "reporter2", name: "SecondReporterLongName", avatar: false },
      { id: "reporter3", name: "ThirdReporter", avatar: false },
    ],
    rule: "Harassment and personal attacks", assignees: ["staff1", "staff2"],
    assigneeInfo: [{ id: "staff1", name: "LongStaffMemberName", avatar: false }, { id: "staff2", name: "OtherStaff", avatar: false }],
    createdAt: Date.now() - 3600000,
    history: [
      { status: "open", changedBy: "reporter1", timestamp: Date.now() - 3600000 * 1008, action: "created", note: "Report created" },
      { status: "in-progress", changedBy: "staff1", timestamp: Date.now() - 3600000 * 1000, action: "assignment", assigneesRemoved: ["staff3"] },
      { status: "in-progress", changedBy: "staff1", changedByName: "LongStaffMemberName", timestamp: Date.now() - 3600000 * 999, action: "status_change", note: "Investigating game logs" },
    ],
  },
  {
    id: "report-2", status: "open", reportedUserId: "reported2",
    reportedUserName: "Player Two", reporterId: "reporter4", reporterName: "Reporter Four",
    rule: "Cheating", assignees: [], createdAt: Date.now() - 7200000,
  },
];
const completedReport = {
  id: "report-complete-1",
  status: "complete",
  completedAt: Date.now() - 86400000,
  reportedUserId: "reported1",
  reportedUserName: "ReportedPlayerLongName",
  reportedUserAvatar: true,
  reporterId: "reporter1",
  reporterName: "FirstReporterLongName",
  rule: "Insufficient Participation (ISP)",
  finalRuling: {
    violationName: "Insufficient Participation (ISP) (2nd Offense)",
    violationCategory: "Game",
    banType: "Game",
    notes: "Confirmed.",
  },
  violationTicket: { status: "active", activeUntil: 0 },
  linkedViolationTicketId: "ticket-1",
  createdAt: Date.now() - 86400000,
};
const fixture = window.__reportsFixture = { requests: [], alerts: [] };
axios.get = async (url, { signal } = {}) => {
  fixture.requests.push(url);
  if (url.startsWith("/api/mod/reports?")) {
    const params = new URLSearchParams(url.split("?")[1]);
    return { data: { reports: params.get("status") === "complete" ? [] : reports, totalPages: 1 } };
  }
  if (url.startsWith("/api/mod/reports/")) {
    const data = reports.find((report) => url.endsWith(report.id));
    if (data && fixture.deferReportId === data.id) {
      fixture.deferReportId = null;
      await new Promise((resolve) => {
        fixture.releaseReport = () => {
          resolve();
          return signal?.aborted;
        };
      });
    }
    return { data };
  }
  if (url.startsWith("/api/user/") && url.endsWith("/reports")) {
    return { data: { reports: url.includes("/reported1/reports") ? [completedReport] : [] } };
  }
  if (url.startsWith("/api/user/searchName")) return { data: [] };
  throw new Error(`Unexpected GET ${url}`);
};
axios.post = async (url, body) => {
  if (url !== "/api/mod/reports/report-1234567890/complete" || !body.dismissed) {
    throw new Error(`Unexpected POST ${url}`);
  }
  const { id, reporterId, reportedUserId, history } = reports[0];
  return {
    data: {
      report: {
        id, reporterId, reportedUserId, status: "complete", assignees: ["staff"],
        history: [
          ...history.map((entry) => ({
            ...entry,
            changedByName: entry.changedBy === "reporter1" ? "FirstReporterLongName" : "LongStaffMemberName",
          })),
          { status: "complete", changedBy: "staff", changedByName: "Staff", action: "completed" },
        ],
      },
    },
  };
};
const user = { id: "staff", name: "Staff", loaded: true, loggedIn: true, settings: {}, perms: canViewReports ? { viewModActions: true } : {}, autoContrastColor: (color) => color };
const site = { roles: {}, emojis: {}, emotes: {}, stickers: {}, showAlert: (message) => window.__reportsFixture.alerts.push(message) };
ReactDOM.render(
  <ThemeProvider theme={getSiteTheme(null, palette)} defaultMode={palette}>
    <CssBaseline />
    <SiteInfoContext.Provider value={site}><UserContext.Provider value={user}>
      <BrowserRouter><main style={{ padding: 16 }}><Routes>
        <Route path="/policy/moderation" element={<Moderation />}>
          <Route path="reports" element={<Reports basePath="/policy/moderation" />} />
          <Route path="reports/:reportId" element={<Reports basePath="/policy/moderation" />} />
        </Route>
        <Route path="/rapsheet" element={<RapSheet userId="reported1" />} />
      </Routes></main></BrowserRouter>
    </UserContext.Provider></SiteInfoContext.Provider>
  </ThemeProvider>, document.getElementById("root")
);
