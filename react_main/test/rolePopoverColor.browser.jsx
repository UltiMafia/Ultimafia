// Browser fixture for test/run-role-popover-color.cjs: the real PopoverContent
// header link and role icon used by role popovers and mention tooltips.
import React from "react";
import ReactDOM from "react-dom";
import { BrowserRouter } from "react-router-dom";
import { createTheme, CssBaseline, ThemeProvider, Typography } from "@mui/material";
import { PopoverContent } from "../src/components/Popover";
import "../src/css/main.css";
import "../src/css/roles.css";

const theme = createTheme({ palette: { mode: "dark" } });

ReactDOM.render(
  <BrowserRouter>
    <ThemeProvider theme={theme}>
      <CssBaseline />
      <div style={{ width: 320, padding: 24 }}>
        <PopoverContent
          title="President"
          page="/learn/role/President"
          icon={
            <div
              className="role role-icon-vivid-Mafia-President"
              data-testid="role-icon"
            />
          }
          subTitle={<Typography>Alignment: Village</Typography>}
          content={<Typography>Description</Typography>}
        />
      </div>
    </ThemeProvider>
  </BrowserRouter>,
  document.getElementById("root"),
  () => {
    window.__rolePopoverReady = true;
  },
);
