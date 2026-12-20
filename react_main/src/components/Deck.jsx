import React, { useContext, useEffect, useState } from "react";
import { Box, Stack, Typography } from "@mui/material";
import { filterProfanity } from "./Basic";
import { UserContext } from "../Contexts";
import { usePopover, InfoPopover } from "components/Popover";
import DeckCover from "./DeckCover";

function ProfilePreview({ profile, name }) {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [profile.avatar]);

  const hasAvatar = Boolean(profile.avatar) && !failed;

  return (
    <Box
      data-deck-preview={profile.id}
      title={name}
      sx={{
        width: 28,
        height: 28,
        flexShrink: 0,
        borderRadius: "50%",
        border: "2px solid",
        borderColor: profile.color || "divider",
        bgcolor: "var(--scheme-color-sec)",
        overflow: "hidden",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        color: "text.primary",
        fontSize: 11,
        fontWeight: 700,
        lineHeight: 1,
      }}
    >
      {hasAvatar ? (
        <Box
          component="img"
          src={`/uploads${profile.avatar}`}
          alt=""
          draggable={false}
          onError={() => setFailed(true)}
          sx={{ width: "100%", height: "100%", display: "block", objectFit: "cover" }}
        />
      ) : (
        String(name || profile.name || "?")
          .trim()
          .charAt(0)
          .toUpperCase()
      )}
    </Box>
  );
}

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
      <InfoPopover
        {...popoverProps}
        title={displayName}
        anchorOrigin={{ vertical: "bottom", horizontal: "left" }}
        transformOrigin={{ vertical: "top", horizontal: "left" }}
      />
      <Stack
        direction="row"
        spacing={1.5}
        sx={{ alignItems: "center", minWidth: 0, flex: 1 }}
      >
        <DeckCover coverPhoto={deck.coverPhoto} previews={previews} />
        <Box sx={{ minWidth: 0, flex: 1 }}>
          <Box
            component="button"
            type="button"
            {...popoverProps.interactiveProps}
            aria-label={`View deck ${displayName}`}
            sx={{
              display: "inline",
              m: 0,
              p: 0,
              border: 0,
              bgcolor: "transparent",
              color: "inherit",
              font: "inherit",
              textAlign: "left",
              overflowWrap: "anywhere",
              cursor: "pointer",
              "&:hover": { textDecoration: "underline" },
            }}
          >
            <Typography
              component="span"
              variant="subtitle1"
              sx={{
                fontWeight: 700,
                lineHeight: 1.35,
                overflowWrap: "anywhere",
              }}
            >
              {displayName}
            </Typography>
          </Box>
          <Stack
            direction="row"
            spacing={0.75}
            sx={{ alignItems: "center", mt: 0.75, flexWrap: "wrap" }}
          >
            {previews.map((profile) => (
              <ProfilePreview
                key={profile.id}
                profile={profile}
                name={filterProfanity(profile.name || "", user.settings)}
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
