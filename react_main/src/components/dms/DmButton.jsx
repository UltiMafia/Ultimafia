import React from "react";
import { IconButton, Tooltip } from "@mui/material";

import CountBadge from "../CountBadge";
import UiIcon from "../ui/UiIcon";
import { useDmWindow } from "./DmWindowContext";
import { dmButtonState } from "../../utils/dmWindow";

export default function DmButton() {
  const dm = useDmWindow();
  const { disabled, tooltip } = dmButtonState(dm.access);

  return (
    <Tooltip title={tooltip}>
      {/* span: a disabled button still shows its tooltip */}
      <span>
        <IconButton
          size="small"
          aria-label="Direct messages"
          data-testid="dm-button"
          disabled={disabled}
          onClick={dm.toggle}
          sx={{ width: 34, height: 34 }}
        >
          <CountBadge count={disabled ? 0 : dm.unread} label="unread conversations" offset={-6}>
            <UiIcon name={disabled ? "lock" : "comment-dots"} size={24} />
          </CountBadge>
        </IconButton>
      </span>
    </Tooltip>
  );
}
