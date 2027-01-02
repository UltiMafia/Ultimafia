import React, { useRef, useState } from "react";
import { Box, Stack, Typography } from "@mui/material";
import { usePopover, InfoPopover } from "components/Popover";

import "css/join.css";
import { Time } from "components/Basic";
import {
  lobbyCountFromInfo,
  displayedLobbyCount,
  lobbyBarValue,
} from "shared/lobbyCount";

export const PlayerCount = (props) => {
  const game = props.game;
  const numSlotsTotal = game.setup.total;
  const gameId = props.gameId;
  const status = props.status;
  // Live count from the info popover, tied to the list count it replaced so
  // the next list refresh takes over again.
  const [liveCount, setLiveCount] = useState(null);
  const numSlotsTaken = Math.min(
    displayedLobbyCount(props.numSlotsTaken || 0, liveCount),
    numSlotsTotal
  );
  const spectatingAllowed = props.spectatingAllowed || false;
  const spectatorCount = props.spectatorCount || 0;

  const gameNotFinished = ["Open", "In Progress"].includes(status);
  const barValue = lobbyBarValue(status, numSlotsTaken);
  const fillPercent = numSlotsTotal > 0
    ? Math.min(100, Math.max(0, (barValue / numSlotsTotal) * 100))
    : 0;

  const infoRef = useRef();
  const popoverProps = usePopover({
    path: `/api/game/${gameId}/info`,
    type: "game",
    boundingEl: infoRef.current,
    onData: (info) => {
      // Saved-game info has no status, so its player list is not a live count.
      if (status !== "Open") return;
      const count = lobbyCountFromInfo(info);
      if (count !== null)
        setLiveCount({ count, listCount: props.numSlotsTaken || 0 });
    },
  });
  const { popoverOpen, handleClick } = popoverProps;

  const countContent = (
    <>
      {!gameNotFinished && (
        <Typography>
          <Time
            abbreviate
            minSec
            millisec={Date.now() - game.endTime}
            suffix={" ago"}
          />
        </Typography>
      )}
      {gameNotFinished && (
        <Typography>
          {numSlotsTaken}/{numSlotsTotal}
        </Typography>
      )}
      {gameNotFinished && !spectatingAllowed && (
        <i className="fas fa-eye-slash" />
      )}
      {gameNotFinished && spectatingAllowed && (
        <>
          <i className="fas fa-eye" />
          <Typography>{spectatorCount}</Typography>
        </>
      )}
    </>
  );

  return (
    <>
      <InfoPopover {...popoverProps} title={`Game ${gameId}`} />
      <Box
        className="player-count"
        aria-owns={popoverOpen ? "mouse-over-popover" : undefined}
        aria-haspopup="true"
        onClick={handleClick}
      >
        <progress
          value={barValue}
          max={numSlotsTotal}
        />
        <Stack
          direction="row"
          spacing={0.5}
          className="player-count-content"
          sx={{
            p: 0.5,
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          {countContent}
        </Stack>
        <Stack
          direction="row"
          spacing={0.5}
          aria-hidden="true"
          className="player-count-content player-count-content-filled"
          sx={{
            p: 0.5,
            alignItems: "center",
            justifyContent: "center",
            clipPath: `inset(0 ${100 - fillPercent}% 0 0)`,
          }}
        >
          {countContent}
        </Stack>
      </Box>
    </>
  );
};
