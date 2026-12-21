import React from "react";
import { Box, Skeleton, Stack } from "@mui/material";

const pageLoadingHeight = {
  xs: "calc(100dvh - 140px)",
  sm: "100dvh",
};

// Placeholder shapes for content that is still loading. They keep the layout
// stable and read as "this is coming" rather than a spinner that replaces the
// page.

export function ListSkeleton({ rows = 5, height = 72 }) {
  return (
    <Stack spacing={1} sx={{ width: "100%" }}>
      {Array.from({ length: rows }).map((_, index) => (
        <Skeleton key={index} variant="rounded" height={height} />
      ))}
    </Stack>
  );
}

export function PageSkeleton({ rows = 6, headerWidth = "40%" }) {
  return (
    <Stack spacing={1.5} sx={{ width: "100%", minHeight: pageLoadingHeight }}>
      <Skeleton variant="text" width={headerWidth} height={40} />
      {Array.from({ length: rows }).map((_, index) => (
        <Skeleton key={index} variant="rounded" height={56} />
      ))}
    </Stack>
  );
}

export function ProfileSkeleton() {
  return (
    <Stack spacing={1} sx={{ width: "100%", minHeight: pageLoadingHeight }}>
      <Skeleton
        variant="rounded"
        sx={{ width: "100%", maxWidth: 924, alignSelf: "center", height: 240 }}
      />
      <Box
        sx={{
          display: "grid",
          gridTemplateColumns: {
            xs: "minmax(0, 1fr)",
            md: "minmax(0, 2fr) minmax(0, 1fr)",
          },
          gap: 1,
        }}
      >
        <Stack spacing={1}>
          <Skeleton variant="rounded" height={104} />
          <Skeleton variant="rounded" height={220} />
        </Stack>
        <Stack spacing={1}>
          <Skeleton variant="rounded" height={140} />
          <Skeleton variant="rounded" height={420} />
        </Stack>
      </Box>
    </Stack>
  );
}

export function FamilySkeleton() {
  return (
    <Box
      sx={{
        display: "grid",
        gridTemplateColumns: {
          xs: "minmax(0, 1fr)",
          md: "minmax(0, 2fr) minmax(0, 1fr)",
        },
        gap: 2,
        width: "100%",
        minHeight: pageLoadingHeight,
      }}
    >
      <Stack spacing={1}>
        <Skeleton variant="rounded" height={286} />
        <Skeleton variant="rounded" height={177} />
        <Skeleton variant="rounded" height={220} />
      </Stack>
      <Stack spacing={1}>
        <Skeleton variant="rounded" height={170} />
        <Skeleton variant="rounded" height={160} />
        <Skeleton variant="rounded" height={300} />
      </Stack>
    </Box>
  );
}

export function ThreadSkeleton({ replies = 4 }) {
  return (
    <Stack spacing={2} sx={{ width: "100%" }}>
      <Skeleton variant="rounded" height={80} />
      {Array.from({ length: replies }).map((_, index) => (
        <Skeleton key={index} variant="rounded" height={64} />
      ))}
    </Stack>
  );
}
