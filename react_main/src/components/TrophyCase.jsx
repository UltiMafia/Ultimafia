import React from "react";
import { Box, Stack, Tooltip, Typography } from "@mui/material";
import { capitalize } from "utils";
import CasePanel from "./CasePanel";

// Trophy icons - extendible: add new trophy types here
export const TROPHY_ICONS = {
  gold: require(`images/trophies/gold-trophy.png`),
  silver: require(`images/trophies/silver-trophy.png`),
  bronze: require(`images/trophies/bronze-trophy.png`),
  crown: require(`images/trophies/crown-trophy.png`),
  umlivebronze: require(`images/trophies/um-live-bronze-trophy.png`),
  umlivesilver: require(`images/trophies/um-live-silver-trophy.png`),
  umlivegold: require(`images/trophies/um-live-gold-trophy.png`),
};

export const TROPHY_LABELS = {
  gold: "Gold",
  silver: "Silver",
  bronze: "Bronze",
  crown: "Crown",
  umlivebronze: "UM Live Bronze",
  umlivesilver: "UM Live Silver",
  umlivegold: "UM Live Gold",
};

export const getTrophyIcon = (trophyType) => {
  return TROPHY_ICONS[trophyType] || TROPHY_ICONS.silver;
};

export const getTrophyLabel = (trophyType) => {
  return TROPHY_LABELS[trophyType] || capitalize(trophyType || "silver");
};

export default function TrophyCase({
  trophies = [],
  panelStyle = {},
  headingStyle = {},
  showHeading = true,
  className = "box-panel trophy-case",
  wrapInPanel = true,
  keyboardAccessible = false,
}) {
  if (!trophies || trophies.length === 0) {
    return null;
  }

  const gridContent = trophies.map((trophy) => {
    const createdAt = trophy.createdAt ? new Date(trophy.createdAt) : null;
    const formattedDate = createdAt
      ? createdAt.toLocaleDateString()
      : "Date unknown";
    const trophyType = trophy.type || "silver";
    const trophyIcon = getTrophyIcon(trophyType);
    const trophyLabel = getTrophyLabel(trophyType);

    return (
      <Tooltip
        arrow
        placement="top"
        describeChild={keyboardAccessible}
        title={
          <Stack spacing={0.5}>
            <Typography variant="subtitle2">{trophy.name}</Typography>
            <Typography variant="caption">
              Type: {trophyLabel}
            </Typography>
            {trophy.owner && (
              <Typography variant="caption">
                Owner: {trophy.owner.name}
              </Typography>
            )}
            <Typography variant="caption">
              Awarded {formattedDate}
            </Typography>
          </Stack>
        }
        key={trophy.id}
      >
        <Box
          tabIndex={keyboardAccessible ? 0 : undefined}
          role={keyboardAccessible ? "img" : undefined}
          aria-label={keyboardAccessible ? `${trophy.name} ${trophyLabel} trophy` : undefined}
          sx={{
            width: "100%",
            height: "100%",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            "&:focus-visible": { outline: "2px solid currentColor", outlineOffset: 2 },
          }}
        >
          <img
            src={trophyIcon}
            alt={keyboardAccessible ? "" : `${trophy.name} ${trophyLabel} trophy`}
            className="trophy-icon pixel-art"
            style={{ height: 30, width: "auto", maxWidth: 30, objectFit: "contain" }}
          />
        </Box>
      </Tooltip>
    );
  });

  return (
    <CasePanel
      title="Trophy Case"
      panelStyle={panelStyle}
      headingStyle={headingStyle}
      showHeading={showHeading}
      className={className}
      wrapInPanel={wrapInPanel}
    >
      {gridContent}
    </CasePanel>
  );
}
