import React, { useContext, useEffect, useState } from "react";
import axios from "axios";
import { Link } from "react-router-dom";
import {
  Alert,
  Box,
  Button,
  Paper,
  Stack,
  ToggleButton,
  ToggleButtonGroup,
  Typography,
} from "@mui/material";
import { UserContext } from "Contexts";
import { PageSkeleton } from "components/Skeletons";
import SignInRequired from "components/SignInRequired";

const counters = [
  ["gamesHosted", "Games hosted"],
  ["dau", "Active users"],
  ["newSignups", "New signups"],
  ["commentsCreated", "Comments"],
  ["threadsCreated", "Forum threads"],
  ["setupsEdited", "Setup edits"],
  ["reportsFiled", "Reports filed"],
  ["modActionsTaken", "Mod actions"],
];

function Breakdown({ title, rows, total }) {
  return (
    <Box component="section">
      <Typography variant="h4" component="h2" gutterBottom>
        {title}
      </Typography>
      {!rows.length && (
        <Typography color="text.secondary">No games in this period.</Typography>
      )}
      {[...rows]
        .sort((a, b) => b.count - a.count)
        .map(({ setupId, name, label, count }) => (
          <Stack
            key={setupId ?? label}
            direction="row"
            spacing={1.5}
            sx={{
              py: 0.75,
              borderBottom: 1,
              borderColor: "divider",
              fontVariantNumeric: "tabular-nums",
            }}
          >
            <Box sx={{ flex: 1, minWidth: 0, overflowWrap: "anywhere" }}>
              {setupId ? (
                <Link to={`/learn/setup/${setupId}`}>
                  {name || "Unnamed setup"}
                </Link>
              ) : (
                label.charAt(0).toUpperCase() + label.slice(1)
              )}
            </Box>
            <span>{count.toLocaleString()}</span>
            <Box
              component="span"
              sx={{
                color: "text.secondary",
                textAlign: "right",
                minWidth: "5ch",
              }}
            >
              {Math.round((100 * count) / total)}%
            </Box>
          </Stack>
        ))}
    </Box>
  );
}

function MetricsPage() {
  const [period, setPeriod] = useState("24h");
  const [data, setData] = useState(null);
  const [failedPeriod, setFailedPeriod] = useState(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setFailedPeriod(null);
    const options = { params: { window: period }, signal: controller.signal };
    Promise.all([
      axios.get("/api/site-activity/summary", options),
      axios.get("/api/site-activity/games", options),
    ])
      .then(([summary, games]) => {
        if (!controller.signal.aborted)
          setData({ period, summary: summary.data, games: games.data });
      })
      .catch(() => {
        if (!controller.signal.aborted) setFailedPeriod(period);
      });
    return () => controller.abort();
  }, [period, attempt]);

  const failed = failedPeriod === period;
  if (!data && !failed) return <PageSkeleton />;

  // Commit the selected button and both sets of numbers together.
  const displayedPeriod = data?.period ?? period;
  return (
    <Paper sx={{ p: { xs: 2, md: 3 } }}>
      <Stack spacing={3} aria-busy={!failed && displayedPeriod !== period}>
        <Stack
          direction="row"
          alignItems="center"
          justifyContent="space-between"
          sx={{ flexWrap: "wrap", gap: 1 }}
        >
          <Typography component="h1" variant="h3">
            Site metrics
          </Typography>
          <ToggleButtonGroup
            size="small"
            exclusive
            value={displayedPeriod}
            aria-label="Time period"
            onChange={(_, value) => setPeriod(value ?? displayedPeriod)}
          >
            <ToggleButton value="24h">24 hours</ToggleButton>
            <ToggleButton value="7d">7 days</ToggleButton>
            <ToggleButton value="30d">30 days</ToggleButton>
          </ToggleButtonGroup>
        </Stack>
        {failed && (
          <Alert
            severity="error"
            action={<Button color="inherit" onClick={() => setAttempt((n) => n + 1)}>Retry</Button>}
          >
            Could not load metrics.
          </Alert>
        )}
        {data && <Results summary={data.summary} games={data.games} />}
      </Stack>
    </Paper>
  );
}

function Results({ summary, games }) {
  const countGames = (rows) => rows.reduce((sum, row) => sum + row.count, 0);
  const total = countGames(games.gameTypes);
  return (
    <>
      <Box
        component="dl"
        sx={{
          display: "grid",
          gap: 2,
          m: 0,
          gridTemplateColumns: { xs: "repeat(2, 1fr)", md: "repeat(4, 1fr)" },
        }}
      >
        {counters.map(([key, label]) => (
          <Box key={key}>
            <Typography component="dt" color="text.secondary">
              {label}
            </Typography>
            <Typography component="dd" variant="h3" sx={{ m: 0 }}>
              {summary[key].toLocaleString()}
            </Typography>
          </Box>
        ))}
      </Box>
      <Box
        sx={{
          display: "grid",
          gap: 3,
          gridTemplateColumns: {
            xs: "minmax(0, 1fr)",
            md: "repeat(2, minmax(0, 1fr))",
          },
        }}
      >
        <Stack spacing={3}>
          <Breakdown title="Game types" rows={games.gameTypes} total={total} />
          <Breakdown
            title="Mafia games"
            rows={games.mafiaGames}
            total={countGames(games.mafiaGames)}
          />
        </Stack>
        <Breakdown title="Top setups" rows={games.topSetups} total={total} />
      </Box>
    </>
  );
}

export default function Metrics() {
  const user = useContext(UserContext);
  if (!user.loaded) return <PageSkeleton />;
  if (!user.loggedIn) {
    return (
      <SignInRequired
        title="Log in to view site metrics"
        message="Site activity metrics are only available to signed-in users."
      />
    );
  }
  return <MetricsPage />;
}
