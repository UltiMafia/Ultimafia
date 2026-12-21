import React, { useEffect, useState, useContext } from "react";
import axios from "axios";

import {
  Box,
  IconButton,
  Stack,
} from "@mui/material";

import { UserContext } from "Contexts";
import { getRecentlyPlayedSetups } from "services/gameService";
import HostGameDialogue from "components/HostGameDialogue";
import Setup from "components/Setup";
import { useIsPhoneDevice } from "hooks/useIsPhoneDevice";
import LobbySidebarPanel from "./LobbySidebarPanel";

export const RecentlyPlayedSetups = ({ lobby }) => {
  const [{ title, setups }, setResults] = useState({ title: "", setups: [] });
  const [selSetup, setSelSetup] = useState(null);
  const [ishostGameDialogueOpen, setIshostGameDialogueOpen] = useState(false);

  const user = useContext(UserContext);
  const isPhoneDevice = useIsPhoneDevice();

  useEffect(() => {
    let current = true;
    if (lobby !== "Competitive") {
      getRecentlyPlayedSetups({ lobby }).then((playedSetups) => {
        if (current) setResults({ setups: playedSetups, title: "Most Popular Setups" });
      });
    } else {
      axios.get(`/api/competitive/roundInfo`).then((response) => {
        if (!current) return;

        const roundInfo = response.data;
        if (roundInfo.round) {
          const allowedSetups = roundInfo.allowedSetups.map((allowedSetup) => {
            return { setupDetails: allowedSetup };
          });
          setResults({
            setups: allowedSetups,
            title: `Competitive Round ${roundInfo.round.number} Setups`,
          });
        } else {
          setResults({ setups: [], title: "" });
        }
      }).catch(() => {
        if (current) setResults({ setups: [], title: "" });
      });
    }

    // Cleanup on unmount
    return () => {
      current = false;
    };
  }, [lobby]);

  if (!setups?.length) {
    return "";
  }

  function onSelectSetup(setup) {
    setSelSetup(setup);
    setIshostGameDialogueOpen(true);
  }

  const setupRows = setups.map((setup) => {
    const showRedoButton = !user.guest && (!isPhoneDevice || user.loggedIn);

    return (
      <Box
        key={setup.setupDetails.id}
        sx={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
        }}
      >
        <Setup setup={setup.setupDetails} />
        {showRedoButton && (
          <Box style={{ mx: 1, width: "32px", textAlign: "center" }}>
            {user.loggedIn && (
              <IconButton
                color="primary"
                onClick={() => onSelectSetup(setup.setupDetails)}
              >
                <i className="rehost fas fa-redo" title="Rehost" />
              </IconButton>
            )}
          </Box>
        )}
      </Box>
    );
  });

  return (
    <LobbySidebarPanel title={title}>
      {selSetup && (
        <HostGameDialogue
          open={ishostGameDialogueOpen}
          setOpen={setIshostGameDialogueOpen}
          setup={selSetup}
        />
      )}
      <Stack spacing={1}>{setupRows}</Stack>
    </LobbySidebarPanel>
  );
};
