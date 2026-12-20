import React from "react";
import { Box } from "@mui/material";
import UiIcon from "components/ui/UiIcon";

export default function DeckCover({ coverPhoto, cacheVal, sx, ...props }) {
  return (
    <Box
      sx={{
        width: { xs: 88, sm: 112 },
        aspectRatio: "16 / 9",
        flexShrink: 0,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        borderRadius: 1.5,
        border: 1,
        borderColor: "divider",
        bgcolor: "action.hover",
        color: "text.secondary",
        backgroundSize: "cover",
        backgroundPosition: "center",
        backgroundImage: coverPhoto
          ? `url(/uploads${coverPhoto}${cacheVal ? `?t=${cacheVal}` : ""})`
          : undefined,
        ...sx,
      }}
      {...props}
    >
      {!coverPhoto && <UiIcon name="image" size={24} />}
    </Box>
  );
}
