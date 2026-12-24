import React, { useState, useEffect, useContext } from "react";
import { Link, useParams } from "react-router-dom";
import { useViewNavigate as useNavigate } from "hooks/useViewActivity";
import axios from "axios";
import {
  Autocomplete,
  Box,
  Chip,
  FormControl,
  InputLabel,
  MenuItem,
  Select,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  TextField,
  Typography,
  Paper,
} from "@mui/material";
import { useErrorAlert } from "components/Alerts";
import { PageNav } from "components/Nav";
import { Time } from "components/Basic";
import { GuestLeaf, NameWithAvatar } from "pages/User/UserWidgets";
import { UserContext, SiteInfoContext } from "../../Contexts";
import { PageSkeleton } from "components/Skeletons";
import ReportDetail from "components/ReportDetail";
import { useIsPhoneDevice } from "hooks/useIsPhoneDevice";

export default function Reports({ basePath = "/policy" }) {
  const [reports, setReports] = useState([]);
  const [loading, setLoading] = useState(true);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [statusFilter, setStatusFilter] = useState("");
  const [assigneeFilter, setAssigneeFilter] = useState("");
  const [assigneeQuery, setAssigneeQuery] = useState("");
  const [assigneeOptions, setAssigneeOptions] = useState([]);
  const [assigneeIdMap, setAssigneeIdMap] = useState({});
  const [reportedUserFilter, setReportedUserFilter] = useState("");
  const [reportedUserQuery, setReportedUserQuery] = useState("");
  const [reportedUserOptions, setReportedUserOptions] = useState([]);
  const [reportedUserIdMap, setReportedUserIdMap] = useState({});
  const [selectedReport, setSelectedReport] = useState(null);
  const [showDetail, setShowDetail] = useState(false);

  const user = useContext(UserContext);
  const siteInfo = useContext(SiteInfoContext);
  const errorAlert = useErrorAlert();
  const navigate = useNavigate();
  const { reportId } = useParams();
  const isMobile = useIsPhoneDevice();

  useEffect(() => {
    document.title = "Reports | UltiMafia";
    if (reportId) {
      loadReport(reportId);
    } else {
      loadReports();
    }
  }, [page, statusFilter, assigneeFilter, reportedUserFilter, reportId]);

  useEffect(() => {
    if (assigneeQuery.length === 0) {
      setAssigneeOptions([]);
      return;
    }

    axios
      .get(`/api/user/searchName?query=${assigneeQuery}`)
      .then((res) => {
        const newIdMap = {};
        for (let userData of res.data) {
          newIdMap[userData.name] = userData.id;
        }
        setAssigneeIdMap(newIdMap);
        setAssigneeOptions(res.data.map((user) => user.name));
      })
      .catch(errorAlert);
  }, [assigneeQuery]);

  useEffect(() => {
    if (reportedUserQuery.length === 0) {
      setReportedUserOptions([]);
      return;
    }

    axios
      .get(`/api/user/searchName?query=${reportedUserQuery}`)
      .then((res) => {
        const newIdMap = {};
        for (let userData of res.data) {
          newIdMap[userData.name] = userData.id;
        }
        setReportedUserIdMap(newIdMap);
        setReportedUserOptions(res.data.map((user) => user.name));
      })
      .catch(errorAlert);
  }, [reportedUserQuery]);

  const loadReports = async () => {
    try {
      setLoading(true);
      const params = new URLSearchParams({
        page: page.toString(),
        limit: "20",
      });
      if (statusFilter) params.append("status", statusFilter);
      if (assigneeFilter) params.append("assignee", assigneeFilter);
      if (reportedUserFilter) params.append("reportedUser", reportedUserFilter);

      const res = await axios.get(`/api/mod/reports?${params.toString()}`);
      setReports(res.data.reports || []);
      setTotalPages(res.data.totalPages || 1);
    } catch (e) {
      errorAlert(e);
    } finally {
      setLoading(false);
    }
  };

  const loadReport = async (id) => {
    try {
      setLoading(true);
      const res = await axios.get(`/api/mod/reports/${id}`);
      setSelectedReport(res.data);
      setShowDetail(true);
    } catch (e) {
      errorAlert(e);
      navigate(`${basePath}/reports`);
    } finally {
      setLoading(false);
    }
  };

  const getStatusColor = (status) => {
    switch (status) {
      case "open":
        return "success";
      case "in-progress":
        return "warning";
      case "complete":
        return "error";
      case "appealed":
        return "info";
      default:
        return "default";
    }
  };

  const handleReportClick = (report) => {
    navigate(`${basePath}/reports/${report.id}`);
    setSelectedReport(report);
    setShowDetail(true);
  };

  const handleMobileRowClick = (e, report) => {
    if (e.target.closest("a, button")) return;
    handleReportClick(report);
  };

  const handleBackToList = () => {
    navigate(`${basePath}/reports`);
    setShowDetail(false);
    setSelectedReport(null);
    loadReports();
  };

  if (loading && !selectedReport) {
    return <PageSkeleton />;
  }

  if (showDetail && selectedReport) {
    return (
      <ReportDetail
        report={selectedReport}
        onBack={handleBackToList}
        onUpdate={loadReports}
      />
    );
  }

  return (
    <Box>
      <Typography variant="h3" sx={{ mb: 2 }}>
        Reports
      </Typography>

      <Box
        sx={{
          display: "grid",
          gridTemplateColumns: { xs: "minmax(0, 1fr)", sm: "repeat(3, minmax(0, 1fr))" },
          gap: 2,
          mb: 2,
        }}
      >
        <FormControl fullWidth size="small">
          <InputLabel id="report-status-label">Status</InputLabel>
          <Select
            labelId="report-status-label"
            value={statusFilter}
            label="Status"
            onChange={(e) => {
              setStatusFilter(e.target.value);
              setPage(1);
            }}
          >
            <MenuItem value="">All</MenuItem>
            <MenuItem value="open">Open</MenuItem>
            <MenuItem value="in-progress">In Progress</MenuItem>
            <MenuItem value="complete">Complete</MenuItem>
          </Select>
        </FormControl>
        <Autocomplete
          size="small"
          options={assigneeOptions}
          inputValue={assigneeQuery}
          onInputChange={(e, newValue) => {
            setAssigneeQuery(newValue);
          }}
          onChange={(e, newValue) => {
            setAssigneeFilter(newValue ? assigneeIdMap[newValue] || "" : "");
            setPage(1);
          }}
          renderInput={(params) => <TextField {...params} label="Assignee" />}
          freeSolo
          clearOnEscape
        />
        <Autocomplete
          size="small"
          options={reportedUserOptions}
          inputValue={reportedUserQuery}
          onInputChange={(e, newValue) => {
            setReportedUserQuery(newValue);
          }}
          onChange={(e, newValue) => {
            setReportedUserFilter(newValue ? reportedUserIdMap[newValue] || "" : "");
            setPage(1);
          }}
          renderInput={(params) => <TextField {...params} label="Reported User" />}
          freeSolo
          clearOnEscape
        />
      </Box>

      {isMobile ? (
        <Box sx={{ borderTop: 1, borderColor: "divider" }}>
          {reports.length === 0 ? (
            <Typography sx={{ py: 2, textAlign: "center" }}>No reports found</Typography>
          ) : reports.map((report) => (
            <Box
              key={report.id}
              data-report-id={report.id}
              onClick={(e) => handleMobileRowClick(e, report)}
              sx={{
                py: 1.25,
                borderBottom: 1,
                borderColor: "divider",
                cursor: "pointer",
                "@media (hover: hover)": { "&:hover": { bgcolor: "action.hover" } },
                "&:active": { bgcolor: "action.selected" },
              }}
            >
              <Box
                sx={{
                  display: "flex",
                  alignItems: "flex-start",
                  justifyContent: "space-between",
                  gap: 1,
                  mb: 0.75,
                }}
              >
                <Typography
                  component={Link}
                  to={`${basePath}/reports/${report.id}`}
                  variant="body2"
                  onClick={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    handleReportClick(report);
                  }}
                  aria-label={`Open report ${report.id}: ${report.rule}`}
                  sx={{
                    color: "text.primary",
                    fontWeight: 600,
                    textDecoration: "none",
                    lineHeight: "24px",
                    minWidth: 0,
                    overflowWrap: "anywhere",
                  }}
                >
                  {report.rule}
                </Typography>
                <Chip
                  label={report.status}
                  color={getStatusColor(report.status)}
                  size="small"
                  sx={{ flexShrink: 0 }}
                />
              </Box>
              <Box sx={{ display: "flex", flexDirection: "column", gap: 0.25 }}>
                <Typography
                  variant="body2"
                  component="div"
                  sx={{ fontSize: "0.8125rem", lineHeight: 1.4, overflowWrap: "anywhere" }}
                >
                  <Box component="span" sx={{ color: "text.secondary" }}>
                    Reported:{" "}
                  </Box>
                  <InlineUserLink
                    id={report.reportedUserId}
                    name={report.reportedUserName || report.reportedUserId}
                    guest={report.reportedUserGuest === true}
                    weight={500}
                  />
                </Typography>
                <Typography
                  variant="body2"
                  component="div"
                  sx={{ fontSize: "0.8125rem", lineHeight: 1.4, overflowWrap: "anywhere" }}
                >
                  <Box component="span" sx={{ color: "text.secondary" }}>
                    {report.reporterInfo?.length > 1 ? "Reporters: " : "Reporter: "}
                  </Box>
                  <Reporters report={report} compact />
                </Typography>
                <Typography
                  variant="body2"
                  component="div"
                  sx={{ fontSize: "0.8125rem", lineHeight: 1.4, overflowWrap: "anywhere" }}
                >
                  <Box component="span" sx={{ color: "text.secondary" }}>
                    Assigned:{" "}
                  </Box>
                  {report.assignees?.length ? (
                    <ReportAssignees report={report} compact />
                  ) : (
                    <Box component="span" sx={{ color: "text.secondary" }}>
                      Unassigned
                    </Box>
                  )}
                </Typography>
              </Box>
              <Typography
                variant="caption"
                color="text.secondary"
                component="div"
                sx={{ mt: 0.5, lineHeight: 1.3, overflowWrap: "anywhere" }}
              >
                <Box component="span" sx={{ fontFamily: "monospace" }}>
                  {report.id}
                </Box>
                {report.createdAt && (
                  <>
                    {" · "}
                    <Time millisec={Date.now() - report.createdAt} abbreviate suffix=" ago" />
                  </>
                )}
              </Typography>
            </Box>
          ))}
        </Box>
      ) : (
      <TableContainer component={Paper}>
        <Table>
          <TableHead>
            <TableRow>
              <TableCell>ID</TableCell>
              <TableCell>Status</TableCell>
              <TableCell>Reported User</TableCell>
              <TableCell>Reporter</TableCell>
              <TableCell>Rule</TableCell>
              <TableCell>Assignees</TableCell>
              <TableCell>Created</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {reports.length === 0 ? (
              <TableRow>
                <TableCell colSpan={7} align="center">
                  <Typography sx={{ py: 2 }}>No reports found</Typography>
                </TableCell>
              </TableRow>
            ) : (
              reports.map((report) => (
                <TableRow
                  key={report.id}
                  hover
                  onClick={() => handleReportClick(report)}
                  sx={{ cursor: "pointer" }}
                >
                  <TableCell>
                    <Typography
                      variant="body2"
                      sx={{ fontFamily: "monospace" }}
                    >
                      {report.id}
                    </Typography>
                  </TableCell>
                  <TableCell>
                    <Chip
                      label={report.status}
                      color={getStatusColor(report.status)}
                      size="small"
                    />
                  </TableCell>
                  <TableCell>
                    <NameWithAvatar
                      id={report.reportedUserId}
                      name={report.reportedUserName || report.reportedUserId}
                      avatar={report.reportedUserAvatar}
                      guest={report.reportedUserGuest === true}
                    />
                  </TableCell>
                  <TableCell>
                    <Reporters report={report} />
                  </TableCell>
                  <TableCell>{report.rule}</TableCell>
                  <TableCell>
                    <ReportAssignees report={report} />
                  </TableCell>
                  <TableCell>
                    {report.createdAt && (
                      <Time
                        millisec={Date.now() - report.createdAt}
                        suffix=" ago"
                      />
                    )}
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </TableContainer>
      )}

      {totalPages > 1 && (
        <Box sx={{ mt: 2, display: "flex", justifyContent: "center" }}>
          <PageNav
            page={page}
            maxPage={totalPages}
            onNav={(newPage) => setPage(newPage)}
          />
        </Box>
      )}
    </Box>
  );
}

function InlineUserLink({ id, name, guest = false, weight = 400 }) {
  const label = name || id || "[deleted]";
  const inner = (
    <>
      {label}
      {guest && <GuestLeaf small />}
    </>
  );
  if (!id || !name) return <Box component="span" sx={{ fontWeight: weight }}>{inner}</Box>;
  return (
    <Box
      component={Link}
      to={`/user/${id}`}
      sx={{
        color: "text.primary",
        fontWeight: weight,
        textDecoration: "none",
        "@media (hover: hover)": { "&:hover": { textDecoration: "underline" } },
      }}
    >
      {inner}
    </Box>
  );
}

function Reporters({ report, small = false, compact = false }) {
  if (compact) {
    if (report.reporterInfo?.length > 1) {
      return (
        <>
          {report.reporterInfo.slice(0, 2).map((r, i) => (
            <React.Fragment key={r.id}>
              {i > 0 && ", "}
              <InlineUserLink id={r.id} name={r.name || r.id} guest={r.guest === true} />
            </React.Fragment>
          ))}
          {report.reporterInfo.length > 2 && ` +${report.reporterInfo.length - 2}`}
        </>
      );
    }
    return <InlineUserLink id={report.reporterId} name={report.reporterName || report.reporterId} guest={report.reporterGuest === true} />;
  }
  if (report.reporterInfo?.length > 1) {
    return (
      <Stack
        direction="row"
        useFlexGap
        flexWrap="wrap"
        columnGap={small ? 1.25 : 0.5}
        rowGap={0.5}
        alignItems="center"
      >
        {report.reporterInfo.slice(0, 2).map((r) => (
          <NameWithAvatar key={r.id} id={r.id} name={r.name || r.id} avatar={r.avatar} guest={r.guest === true} small={small} />
        ))}
        {report.reporterInfo.length > 2 && (
          <Typography variant="caption" color="textSecondary">+{report.reporterInfo.length - 2}</Typography>
        )}
      </Stack>
    );
  }
  return <NameWithAvatar id={report.reporterId} name={report.reporterName || report.reporterId} avatar={report.reporterAvatar} guest={report.reporterGuest === true} small={small} />;
}

function ReportAssignees({ report, small = false, compact = false }) {
  if (!report.assignees?.length)
    return <Typography variant="body2" color="textSecondary" sx={{ lineHeight: "20px" }}>Unassigned</Typography>;
  if (compact) {
    return (
      <>
        {(report.assigneeInfo || report.assignees).slice(0, 3).map((assignee, i) => {
          const id = typeof assignee === "string" ? assignee : assignee.id;
          return (
            <React.Fragment key={id}>
              {i > 0 && ", "}
              <InlineUserLink
                id={id}
                name={typeof assignee === "string" ? assignee : assignee.name || id}
                guest={typeof assignee === "string" ? false : assignee.guest === true}
              />
            </React.Fragment>
          );
        })}
        {report.assignees.length > 3 && ` +${report.assignees.length - 3}`}
      </>
    );
  }
  return (
    <Stack
      direction="row"
      useFlexGap
      flexWrap="wrap"
      columnGap={small ? 1.25 : 0.5}
      rowGap={0.5}
      alignItems="center"
    >
      {(report.assigneeInfo || report.assignees).slice(0, 3).map((assignee) => {
        const id = typeof assignee === "string" ? assignee : assignee.id;
        return <NameWithAvatar key={id} id={id} name={typeof assignee === "string" ? assignee : assignee.name || id}
          avatar={typeof assignee === "string" ? false : assignee.avatar}
          guest={typeof assignee === "string" ? false : assignee.guest === true} small={small} />;
      })}
      {report.assignees.length > 3 && <Typography variant="caption">+{report.assignees.length - 3}</Typography>}
    </Stack>
  );
}
