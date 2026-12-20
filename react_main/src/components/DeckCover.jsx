import React, { useEffect, useState } from "react";
import { Box } from "@mui/material";
import UiIcon from "components/ui/UiIcon";

function gridLayout(count) {
  if (count <= 1) return { columns: 1, rows: 1 };
  if (count === 2) return { columns: 2, rows: 1 };
  if (count === 3) return { columns: 3, rows: 1 };
  return { columns: 2, rows: 2 };
}

function PreviewTile({ tile, cacheQuery }) {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [tile.avatar]);

  const hasAvatar = Boolean(tile.avatar) && !failed;

  return (
    <Box
      title={tile.name || undefined}
      sx={{
        width: "100%",
        height: "100%",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        overflow: "hidden",
        bgcolor: "var(--scheme-color-sec)",
        color: "text.primary",
        fontSize: 13,
        fontWeight: 700,
        lineHeight: 1,
      }}
    >
      {hasAvatar ? (
        <Box
          component="img"
          src={`/uploads${tile.avatar}${cacheQuery}`}
          alt=""
          draggable={false}
          onError={() => setFailed(true)}
          sx={{
            width: "100%",
            height: "100%",
            display: "block",
            objectFit: "cover",
          }}
        />
      ) : (
        String(tile.name || "?")
          .trim()
          .charAt(0)
          .toUpperCase()
      )}
    </Box>
  );
}

export default function DeckCover({
  coverPhoto,
  cacheVal,
  previews = [],
  words = [],
  sx,
  ...props
}) {
  const [failedCover, setFailedCover] = useState(null);

  useEffect(() => {
    setFailedCover(null);
  }, [coverPhoto]);

  const hasCover = Boolean(coverPhoto) && failedCover !== coverPhoto;
  const previewTiles = hasCover ? [] : previews.slice(0, 4);
  const wordTiles =
    hasCover || previewTiles.length
      ? []
      : words
          .map((word) => String(word || "").trim())
          .filter(Boolean)
          .slice(0, 4);
  const tiles = previewTiles.length ? previewTiles : wordTiles;
  const layout = gridLayout(tiles.length);
  const cacheQuery = cacheVal ? `?t=${cacheVal}` : "";

  return (
    <Box
      data-deck-cover={hasCover ? "image" : tiles.length ? "generated" : "empty"}
      aria-hidden="true"
      sx={{
        width: { xs: 88, sm: 112 },
        aspectRatio: "16 / 9",
        flexShrink: 0,
        display: "grid",
        gridTemplateColumns:
          !hasCover && tiles.length
            ? `repeat(${layout.columns}, minmax(0, 1fr))`
            : undefined,
        gridTemplateRows:
          !hasCover && tiles.length
            ? `repeat(${layout.rows}, minmax(0, 1fr))`
            : undefined,
        gap: !hasCover && tiles.length ? "1px" : undefined,
        placeItems: "center",
        overflow: "hidden",
        borderRadius: 1.5,
        border: 1,
        borderColor: "divider",
        bgcolor: !hasCover && tiles.length ? "divider" : "action.hover",
        color: "text.secondary",
        ...sx,
      }}
      {...props}
    >
      {hasCover ? (
        <Box
          component="img"
          src={`/uploads${coverPhoto}${cacheQuery}`}
          alt=""
          draggable={false}
          onError={() => setFailedCover(coverPhoto)}
          sx={{
            width: "100%",
            height: "100%",
            display: "block",
            objectFit: "cover",
          }}
        />
      ) : tiles.length ? (
        tiles.map((tile, index) =>
          previewTiles.length ? (
            <PreviewTile
              key={tile.id || index}
              tile={tile}
              cacheQuery={cacheQuery}
            />
          ) : (
            <Box
              key={`${tile}-${index}`}
              title={tile}
              sx={{
                width: "100%",
                height: "100%",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                px: 0.5,
                overflow: "hidden",
                bgcolor: "var(--scheme-color-sec)",
                color: "text.secondary",
                fontSize: tiles.length === 1 ? 12 : 9.5,
                fontWeight: 600,
                letterSpacing: "0.01em",
                lineHeight: 1.1,
                textAlign: "center",
                textTransform: "capitalize",
              }}
            >
              <Box
                component="span"
                sx={{
                  display: "block",
                  maxWidth: "100%",
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                  whiteSpace: "nowrap",
                }}
              >
                {tile}
              </Box>
            </Box>
          ),
        )
      ) : (
        <UiIcon name="image" size={24} />
      )}
    </Box>
  );
}
