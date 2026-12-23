import React, { useState, useEffect, useContext } from "react";
import { useParams } from "react-router-dom";
import { useViewNavigate as useNavigate } from "hooks/useViewActivity";
import axios from "axios";
import {
  Autocomplete,
  Box,
  Button,
  Card,
  CardContent,
  Chip,
  FormControl,
  Grid,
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

      <Stack spacing={2} sx={{ mb: 2 }}>
        <Grid container spacing={2}>
          <Grid item xs={12} sm={4}>
            <FormControl fullWidth>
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
          </Grid>
          <Grid item xs={12} sm={4}>
            <Autocomplete
              options={assigneeOptions}
              inputValue={assigneeQuery}
              onInputChange={(e, newValue) => {
                setAssigneeQuery(newValue);
              }}
              onChange={(e, newValue) => {
                setAssigneeFilter(newValue ? assigneeIdMap[newValue] || "" : "");
                setPage(1);
              }}
              renderInput={(params) => (
                <TextField
                  {...params}
                  fullWidth
                  label="Assignee"
                />
              )}
              freeSolo
              clearOnEscape
            />
          </Grid>
          <Grid item xs={12} sm={4}>
            <Autocomplete
              options={reportedUserOptions}
              inputValue={reportedUserQuery}
              onInputChange={(e, newValue) => {
                setReportedUserQuery(newValue);
              }}
              onChange={(e, newValue) => {
                setReportedUserFilter(newValue ? reportedUserIdMap[newValue] || "" : "");
                setPage(1);
              }}
              renderInput={(params) => (
                <TextField
                  {...params}
                  fullWidth
                  label="Reported User"
                />
              )}
              freeSolo
              clearOnEscape
            />
          </Grid>
        </Grid>
      </Stack>

      {isMobile ? (
        <Stack spacing={1}>
          {reports.length === 0 ? (
            <Typography sx={{ py: 2, textAlign: "center" }}>No reports found</Typography>
          ) : reports.map((report) => (
            <Card key={report.id} variant="outlined" data-report-id={report.id}>
              <CardContent sx={{
                "&:last-child": { pb: 2 },
                "& .name-with-avatar": { minWidth: 0, maxWidth: "100%", whiteSpace: "normal", overflowWrap: "anywhere" },
                "& .name-with-avatar .user-name": { minWidth: 0, overflowWrap: "anywhere" },
              }}>
                <Stack spacing={1.5}>
                  <Stack direction="row" spacing={1} alignItems="center" justifyContent="space-between">
                    <Typography variant="body2" sx={{ fontFamily: "monospace", minWidth: 0, overflowWrap: "anywhere" }}>
                      {report.id}
                    </Typography>
                    <Chip label={report.status} color={getStatusColor(report.status)} size="small" />
                  </Stack>
                  <ReportField label="Reported user">
                    <NameWithAvatar small id={report.reportedUserId} name={report.reportedUserName || report.reportedUserId} avatar={report.reportedUserAvatar} guest={report.reportedUserGuest === true} />
                  </ReportField>
                  <ReportField label={report.reporterInfo?.length > 1 ? "Reporters" : "Reporter"}>
                    <Reporters report={report} small />
                  </ReportField>
                  <ReportField label="Rule">
                    <Typography variant="body2" sx={{ overflowWrap: "anywhere" }}>{report.rule}</Typography>
                  </ReportField>
                  <ReportField label="Assignees">
                    <ReportAssignees report={report} small />
                  </ReportField>
                  {report.createdAt && (
                    <ReportField label="Created">
                      <Typography variant="body2"><Time millisec={Date.now() - report.createdAt} suffix=" ago" /></Typography>
                    </ReportField>
                  )}
                  <Button variant="text" size="small" sx={{ alignSelf: "flex-start" }}
                    aria-label={`View report ${report.id}`} onClick={() => handleReportClick(report)}>
                    View report
                  </Button>
                </Stack>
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

function ReportField({ label, children }) {
  return (
    <Box sx={{ minWidth: 0 }}>
      <Typography variant="caption" color="text.secondary" component="div">{label}</Typography>
      {children}
    </Box>
  );
}

function Reporters({ report, small = false }) {
  if (report.reporterInfo?.length > 1) {
    return (
      <Stack direction={small ? "column" : "row"} spacing={0.5} flexWrap="wrap" alignItems={small ? "flex-start" : "center"}>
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
    <Stack direction={small ? "column" : "row"} spacing={0.5} flexWrap="wrap">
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
