import React, { useContext, useEffect, useState } from "react";
import axios from "axios";
import { Button, Paper, Stack } from "@mui/material";
import Setup from "components/Setup";
import HostGameDialogue from "components/HostGameDialogue";
import { UserContext } from "Contexts";

export const FeaturedSetup = ({ featuredCategory, glowingHostButton }) => {
  const user = useContext(UserContext);
  const [featuredSetup, setFeaturedSetup] = useState(null);
  const [hostOpen, setHostOpen] = useState(null);
  const isButtonGlowing = !hostOpen && glowingHostButton;

  useEffect(() => {
    let current = true;
    axios
      .get(`/api/setup/featuredSetup?featuredCategory=${featuredCategory}`)
      .then(({ data }) => {
        if (current) setFeaturedSetup(data);
      })
      .catch(() => {
        if (current) setFeaturedSetup(null);
      });
    return () => { current = false; };
  }, [featuredCategory]);

  if (!featuredSetup) {
    return "";
  }

  return (
    <>
      {hostOpen !== null && (
        <HostGameDialogue
          open={hostOpen}
          setOpen={setHostOpen}
          setup={featuredSetup}
        />
      )}
      <Paper>
        <Stack direction="row" spacing={0.5} padding={1}>
          {user.loggedIn && !user.guest && (
            <Button
              color="primary"
              sx={{ maxWidth: "4em" }}
              className={isButtonGlowing ? "glow-slightly" : ""}
              onClick={() => setHostOpen(true)}
            >
              Play Setup
            </Button>
          )}
          <Setup setup={featuredSetup} />
        </Stack>
      </Paper>
    </>
  );
};
