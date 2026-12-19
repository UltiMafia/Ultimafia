import React from "react";
import { IconButton, Tooltip } from "@mui/material";

import CountBadge from "../CountBadge";
import { useDmWindow } from "./DmWindowContext";
import { dmButtonState } from "../../utils/dmWindow";

// The sidebar supplies its own icon when messages are available.
export default function DmButton({ children }) {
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
            {disabled ? (
              <i className="fas fa-lock" aria-hidden="true" style={{ fontSize: 18 }} />
            ) : (
              children ?? <i className="fas fa-comment-dots" aria-hidden="true" style={{ fontSize: 18 }} />
            )}
          </CountBadge>
        </IconButton>
      </span>
    </Tooltip>
  );
}
