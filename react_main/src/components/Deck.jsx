import React, { useContext } from "react";
import { Box, Stack, Typography } from "@mui/material";
import { filterProfanity } from "./Basic";
import { UserContext } from "../Contexts";
import { usePopover, InfoPopover } from "components/Popover";
import DeckCover from "./DeckCover";

export default function AnonymousDeck({ deck }) {
  const user = useContext(UserContext);
  const popoverProps = usePopover({
    path: `/api/deck/${deck.id}`,
    type: "deck",
  });
  const previews = deck.profilePreviews || [];
  const profileCount =
    deck.profileCount != null
      ? deck.profileCount
      : (deck.profiles && deck.profiles.length) || 0;
  const displayName = filterProfanity(deck.name || "", user.settings);

  return (
    <Stack
      direction="row"
      spacing={1.5}
      sx={{ alignItems: "center", minWidth: 0, flex: 1 }}
    >
      <InfoPopover {...popoverProps} title={displayName} />
      <Stack
        {...popoverProps.interactiveProps}
        direction="row"
        spacing={1.5}
        sx={{ alignItems: "center", minWidth: 0, flex: 1, cursor: "pointer" }}
      >
        <DeckCover coverPhoto={deck.coverPhoto} previews={previews} />
        <Box sx={{ minWidth: 0, flex: 1 }}>
          <Typography
            variant="subtitle1"
            sx={{
              display: "block",
              fontWeight: 700,
              lineHeight: 1.35,
              overflowWrap: "anywhere",
            }}
          >
            {displayName}
          </Typography>
          <Stack
            direction="row"
            spacing={0.75}
            sx={{ alignItems: "center", mt: 0.75, flexWrap: "wrap" }}
          >
            {previews.map((profile) => (
              <Box
                key={profile.id}
                title={filterProfanity(profile.name || "", user.settings)}
                sx={{
                  width: 28,
                  height: 28,
                  flexShrink: 0,
                  borderRadius: "50%",
                  border: "2px solid",
                  borderColor: profile.avatar
                    ? profile.color || "divider"
                    : profile.color || "divider",
                  bgcolor: "action.hover",
                  backgroundImage: profile.avatar
                    ? `url(/uploads${profile.avatar})`
                    : undefined,
                  backgroundSize: "cover",
                  backgroundPosition: "center",
                }}
              />
            ))}
            <Typography variant="caption" color="text.secondary">
              {profileCount} {profileCount === 1 ? "profile" : "profiles"}
            </Typography>
          </Stack>
        </Box>
      </Stack>
    </Stack>
  );
}

export function tempParseWordsToProfiles(words) {
  let profiles = [];
  for (let w of words.split(/\s+/g)) {
    profiles.push({
      name: w.replace(/\s/g, ""),
    });
  }
  return profiles;
}

export function tempParseProfilesToWords(profiles) {
  let words = [];
  for (let p of profiles) {
    words.push(p.name);
  }
  return words.join(" ");
}

export class Profile {
  constructor(name, avatar, deathMessage, color, deckId) {
    this.name = name;
    this.avatar = avatar;
    this.deathMessage = deathMessage;
    this.color = color;
    this.deck = deckId;
  }
}
