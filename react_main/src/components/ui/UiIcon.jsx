import React, { forwardRef } from "react";
import { Box } from "@mui/material";
import "./hackernoon/icons.css";
import "./customPixelIcons.css";

// Keep the native 24px grid for navigation. Inline controls can use 1em.
const UiIcon = forwardRef(function UiIcon(
  { name, size = 24, sx, ...props },
  ref
) {
  const mask = `var(--um-icon-${name}) center / contain no-repeat`;
  return (
    <Box
      component="span"
      ref={ref}
      aria-hidden="true"
      data-icon={name}
      {...props}
      sx={{
        display: "inline-block",
        verticalAlign: "middle",
        width: size,
        height: size,
        flexShrink: 0,
        backgroundColor: "currentColor",
        WebkitMask: mask,
        mask,
        forcedColorAdjust: "none",
        ...sx,
      }}
    />
  );
});

export default UiIcon;
