import React, { useEffect, useState } from "react";
import axios from "axios";
import { Link as RouterLink } from "react-router-dom";
import { Box, Divider, Stack, Typography } from "@mui/material";

import LobbySidebarPanel from "./LobbySidebarPanel";

const formatLocalTime = new Intl.DateTimeFormat(undefined, {
  month: "short",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
  timeZoneName: "short",
});

const EVENT_LABEL = {
  start: "Starts",
  graceStart: "Grace starts",
  graceEnd: "Play ends",
  account: "Results confirmed",
};

const RAIL_COLOR = {
  ongoing: "error.main",
  grace: "warning.main",
  upcoming: "primary.main",
  review: "info.main",
};

function StatusBadge({ kind }) {
  if (kind === "ongoing") {
    return (
      <Stack
        direction="row"
        alignItems="center"
        spacing={0.5}
        sx={{ color: "error.main" }}
      >
        <Box
          sx={{
            width: 6,
            height: 6,
            borderRadius: "50%",
            bgcolor: "error.main",
            animation: "competitive-live-pulse 1.4s ease-in-out infinite",
            "@keyframes competitive-live-pulse": {
              "0%, 100%": { opacity: 1, transform: "scale(1)" },
              "50%": { opacity: 0.45, transform: "scale(0.75)" },
            },
          }}
        />
        <Typography
          variant="caption"
          sx={{
            fontWeight: 700,
            letterSpacing: "0.12em",
            lineHeight: 1,
          }}
        >
          LIVE
        </Typography>
      </Stack>
    );
  }
  if (kind === "grace") {
    return (
      <Typography
        variant="caption"
        sx={{
          fontWeight: 700,
          letterSpacing: "0.12em",
          lineHeight: 1,
          color: "warning.main",
        }}
      >
        GRACE
      </Typography>
    );
  }
  if (kind === "review") {
    return (
      <Typography
        variant="caption"
        sx={{
          fontWeight: 700,
          letterSpacing: "0.12em",
          lineHeight: 1,
          color: "info.main",
        }}
      >
        REVIEW
      </Typography>
    );
  }
  return (
    <Typography
      variant="caption"
      sx={{
        fontWeight: 700,
        letterSpacing: "0.12em",
        lineHeight: 1,
        color: "primary.main",
      }}
    >
      UPCOMING
    </Typography>
  );
}

function RoundRow({ round }) {
  const kind = round._kind;
  const nextEvent = round.nextEvent;

  return (
    <Box
      component={RouterLink}
      to={`/fame/competitive?season=${round.season}&round=${round.number}`}
      sx={{
        position: "relative",
        display: "block",
        textDecoration: "none",
        color: "inherit",
        pl: 1.5,
        py: 1,
        borderLeft: 3,
        borderColor: RAIL_COLOR[kind],
        transition: "background-color 0.18s ease, border-left-width 0.18s ease",
        "&:hover": {
          backgroundColor: "action.hover",
          "& .round-chevron": { opacity: 1, transform: "translateX(0)" },
        },
      }}
    >
      <Stack
        direction="row"
        justifyContent="space-between"
        alignItems="baseline"
        sx={{ mb: 0.5 }}
      >
        <Typography
          variant="h4"
          sx={{
            fontVariantNumeric: "tabular-nums",
            letterSpacing: "0.02em",
            lineHeight: 1.1,
          }}
        >
          S{round.season}
          <Box
            component="span"
            sx={{ color: "text.secondary", mx: 0.5, fontWeight: 400 }}
          >
            ·
          </Box>
          R{round.number}
        </Typography>
        <StatusBadge kind={kind} />
      </Stack>

      <Typography variant="caption" sx={{ color: "text.secondary" }}>
        {nextEvent ? (
          <>
            {EVENT_LABEL[nextEvent.type]}{" "}
            <time dateTime={nextEvent.date}>
              {formatLocalTime.format(new Date(nextEvent.date))}
            </time>
          </>
        ) : (
          `Day ${round.currentDay} · No fixed end date`
        )}
      </Typography>
    </Box>
  );
}

export function CompetitiveRounds() {
  const [rounds, setRounds] = useState([]);

  useEffect(() => {
    let cancelled = false;
    const refresh = () => axios
      .get("/api/competitive/seasons")
      .then((response) => {
        if (cancelled) return;
        const collected = [];
        for (const season of response.data || []) {
          for (const round of season.rounds || []) {
            if (round.number <= 0 || round.accounted || !round.startDate) continue;
            const kind = round.completed ? "review"
              : round.nextEvent?.type === "start" ? "upcoming"
              : round.nextEvent?.type === "graceEnd" ? "grace"
              : "ongoing";
            collected.push({ ...round, season: season.number, _kind: kind });
          }
        }
        const order = { ongoing: 0, grace: 1, review: 2, upcoming: 3 };
        collected.sort((a, b) => {
          if (a._kind !== b._kind) return order[a._kind] - order[b._kind];
          if (a._kind === "upcoming") {
            return a.startDate.localeCompare(b.startDate);
          }
          if (a.season !== b.season) return a.season - b.season;
          return a.number - b.number;
        });
        setRounds(collected);
      })
      .catch(() => {}); // Keep the last known timestamps on transient errors.
    refresh();
    const timer = setInterval(refresh, 60_000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, []);

  if (!rounds.length) {
    return "";
  }

  return (
    <LobbySidebarPanel title="Competitive Rounds">
      <Stack
        divider={<Divider orientation="horizontal" flexItem />}
        sx={{ mt: 0.5 }}
      >
        {rounds.map((round) => (
          <RoundRow key={`${round.season}-${round.number}`} round={round} />
        ))}
      </Stack>
    </LobbySidebarPanel>
  );
}
