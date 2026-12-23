import React from "react";
import { Box, Paper, Stack, Typography } from "@mui/material";
import UiIcon from "./ui/UiIcon";

// A centered message for missing resources, access restrictions and load
// failures. `fullHeight` fills the hosted game screen, which has no site shell.
export default function StatusPage({
  icon,
  title,
  message,
  actions,
  children,
  fullHeight = false,
}) {
  const card = (
    <Paper
      elevation={2}
      sx={{
        width: "100%",
        maxWidth: 520,
        p: { xs: 2.5, sm: 4 },
        textAlign: "center",
        boxSizing: "border-box",
      }}
    >
      <Stack spacing={2} alignItems="center">
        {icon && (
          <Box
            aria-hidden="true"
            sx={{
              width: 56,
              height: 56,
              borderRadius: "50%",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              flexShrink: 0,
              backgroundColor: "action.hover",
              color: "text.secondary",
            }}
          >
            <UiIcon name={icon} size={28} />
          </Box>
        )}
        <Typography variant="h2" component="h1">
          {title}
        </Typography>
        {message && (
          <Typography
            variant="body1"
            color="text.secondary"
            role="status"
            sx={{ maxWidth: 420 }}
          >
            {message}
          </Typography>
        )}
        {children}
        {actions && (
          <Stack
            direction={{ xs: "column", sm: "row" }}
            spacing={1}
            useFlexGap
            sx={{
              pt: 1,
              justifyContent: "center",
              width: { xs: "100%", sm: "auto" },
              "& .MuiButton-root": {
                width: { xs: "100%", sm: "auto" },
                minWidth: 140,
              },
            }}
          >
            {actions}
          </Stack>
        )}
      </Stack>
    </Paper>
  );

  if (fullHeight) {
    return (
      <Box
        sx={{
          flex: "1 1 auto",
          minHeight: 0,
          width: "100%",
          overflowY: "auto",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          p: { xs: 2, sm: 3 },
          boxSizing: "border-box",
        }}
      >
        {card}
      </Box>
    );
  }

  return (
    <Box
      sx={{
        display: "flex",
        justifyContent: "center",
        width: "100%",
        py: { xs: 2, sm: 4 },
        px: { xs: 1, sm: 2 },
        boxSizing: "border-box",
      }}
    >
      {card}
    </Box>
  );
}
