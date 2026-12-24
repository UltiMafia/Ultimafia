import React, { useState, useEffect, useContext } from "react";
import { Link, useParams } from "react-router-dom";
import { useViewNavigate as useNavigate } from "hooks/useViewActivity";
import axios from "axios";
import {
  Autocomplete,
  Box,
  Card,
  CardContent,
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
import { NameWithAvatar } from "pages/User/UserWidgets";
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
      setShowDetail(false);
      setSelectedReport(null);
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
    setShowDetail(false);
    setSelectedReport(null);
    navigate(`${basePath}/reports`);
  };

  if (loading && !selectedReport) {
    return <PageSkeleton />;
  }

  if (reportId && showDetail && selectedReport) {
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
        <Stack spacing={1}>
          {reports.length === 0 ? (
            <Typography sx={{ py: 2, textAlign: "center" }}>No reports found</Typography>
          ) : reports.map((report) => (
            <Card
              key={report.id}
              variant="outlined"
              data-report-id={report.id}
              onClick={(e) => handleMobileRowClick(e, report)}
              sx={{
                cursor: "pointer",
                "@media (hover: hover)": { "&:hover": { bgcolor: "action.hover" } },
                "&:active": { bgcolor: "action.selected" },
              }}
            >
              <CardContent
                sx={{
                  p: 1.5,
                  "&:last-child": { pb: 1.5 },
                  "& .name-with-avatar": {
                    minWidth: 0,
                    maxWidth: "100%",
                    whiteSpace: "normal",
                    overflowWrap: "anywhere",
                  },
                  "& .name-with-avatar .user-name": { minWidth: 0, overflowWrap: "anywhere" },
                }}
              >
                <Stack direction="row" spacing={1} alignItems="center" justifyContent="space-between" sx={{ mb: 1 }}>
                  <Box sx={{ display: "flex", alignItems: "baseline", flexWrap: "wrap", columnGap: 0.75, minWidth: 0 }}>
                    <ReportIdLink
                      report={report}
                      basePath={basePath}
                      onOpen={handleReportClick}
                    />
                    {report.createdAt && (
                      <Typography variant="caption" color="text.secondary" sx={{ whiteSpace: "nowrap" }}>
                        <Time millisec={Date.now() - report.createdAt} abbreviate suffix=" ago" />
                      </Typography>
                    )}
                  </Box>
                  <Chip
                    label={report.status}
                    color={getStatusColor(report.status)}
                    size="small"
                    sx={{ flexShrink: 0 }}
                  />
                </Stack>
                <Box
                  sx={{
                    display: "grid",
                    gridTemplateColumns: "repeat(2, minmax(0, 1fr))",
                    columnGap: 1.5,
                    rowGap: 1,
                    alignItems: "start",
                  }}
                >
                  <ReportField label="Reported user" avatar>
                    <NameWithAvatar
                      small
                      id={report.reportedUserId}
                      name={report.reportedUserName || report.reportedUserId}
                      avatar={report.reportedUserAvatar}
                      guest={report.reportedUserGuest === true}
                    />
                  </ReportField>
                  <ReportField label={report.reporterInfo?.length > 1 ? "Reporters" : "Reporter"} avatar>
                    <Reporters report={report} small />
                  </ReportField>
                  <ReportField label="Rule">
                    <Typography variant="body2" sx={{ overflowWrap: "anywhere", lineHeight: 1.35 }}>
                      {report.rule}
                    </Typography>
                  </ReportField>
                  <ReportField label="Assignees" avatar={!!report.assignees?.length}>
                    <ReportAssignees report={report} small />
                  </ReportField>
                </Box>
              </CardContent>
            </Card>
          ))}
        </Stack>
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
                  onClick={(e) => handleMobileRowClick(e, report)}
                  sx={{ cursor: "pointer" }}
                >
                  <TableCell sx={{ whiteSpace: "nowrap" }}>
                    <ReportIdLink
                      report={report}
                      basePath={basePath}
                      onOpen={handleReportClick}
                    />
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

function ReportIdLink({ report, basePath, onOpen }) {
  return (
    <Typography
      component={Link}
      to={`${basePath}/reports/${report.id}`}
      variant="body2"
      onClick={(e) => {
        if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) {
          e.stopPropagation();
          return;
        }
        e.preventDefault();
        e.stopPropagation();
        onOpen(report);
      }}
      aria-label={`Open report ${report.id}: ${report.rule}`}
      sx={{
        fontFamily: "monospace",
        color: "primary.main",
        textDecoration: "underline",
        textUnderlineOffset: "2px",
        minWidth: 0,
        overflowWrap: "anywhere",
      }}
    >
      {report.id}
    </Typography>
  );
}

function ReportField({ label, avatar = false, children }) {
  return (
    <Box sx={{ minWidth: 0 }}>
      <Typography
        variant="caption"
        color="text.secondary"
        component="div"
        sx={{ mb: avatar ? 0.75 : 0.125, lineHeight: 1.2 }}
      >
        {label}
      </Typography>
      {children}
    </Box>
  );
}

function Reporters({ report, small = false }) {
  if (report.reporterInfo?.length > 1) {
    return (
      <Stack
        direction={small ? "column" : "row"}
        useFlexGap
        flexWrap="wrap"
        columnGap={0.5}
        rowGap={small ? 0.75 : 0.5}
        alignItems={small ? "flex-start" : "center"}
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

function ReportAssignees({ report, small = false }) {
  if (!report.assignees?.length)
    return <Typography variant="body2" color="textSecondary">Unassigned</Typography>;
  return (
    <Stack
      direction={small ? "column" : "row"}
      useFlexGap
      flexWrap="wrap"
      columnGap={0.5}
      rowGap={small ? 0.75 : 0.5}
      alignItems={small ? "flex-start" : "center"}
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
