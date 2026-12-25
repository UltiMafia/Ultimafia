import React, { useRef } from "react";
import { Box, Button, Stack, Typography } from "@mui/material";
import UiIcon from "components/ui/UiIcon";

export default function DeckCoverUpload({
  coverPhoto,
  preview,
  cacheVal,
  onSelect,
  onRemove,
  disabled = false,
}) {
  const inputRef = useRef(null);
  const background = preview
    ? preview
    : coverPhoto
    ? `/uploads${coverPhoto}${cacheVal ? `?t=${cacheVal}` : ""}`
    : null;

  return (
    <Stack spacing={1}>
      <Typography variant="overline" color="text.secondary">
        Cover photo
      </Typography>
      <Box
        component="button"
        type="button"
        disabled={disabled}
        aria-label={background ? "Change cover photo" : "Upload cover photo"}
        onClick={() => inputRef.current?.click()}
        sx={{
          position: "relative",
          width: "100%",
          maxWidth: 420,
          aspectRatio: "16 / 9",
          p: 0,
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          overflow: "hidden",
          border: "1px dashed",
          borderColor: "divider",
          borderRadius: 1.5,
          bgcolor: "action.hover",
          backgroundImage: background ? `url("${background}")` : undefined,
          backgroundSize: "cover",
          backgroundPosition: "center",
          color: "text.secondary",
          cursor: disabled ? "default" : "pointer",
          opacity: disabled ? 0.6 : 1,
          "&:hover": disabled ? undefined : { borderColor: "primary.main" },
        }}
      >
        {!background && (
          <Stack spacing={0.75} sx={{ alignItems: "center" }}>
            <UiIcon name="image" size={32} />
            <Typography variant="body2">Upload cover photo</Typography>
            <Typography variant="caption">
              PNG, JPEG, or WebP up to 2 MB
            </Typography>
          </Stack>
        )}
      </Box>
      <input
        ref={inputRef}
        className="hidden-upload"
        type="file"
        accept="image/*"
        onChange={onSelect}
        disabled={disabled}
      />
      {background && !disabled && (
        <Button
          type="button"
          variant="text"
          color="error"
          size="small"
          sx={{ alignSelf: "flex-start" }}
          onClick={onRemove}
        >
          Remove cover
        </Button>
      )}
    </Stack>
  );
}
