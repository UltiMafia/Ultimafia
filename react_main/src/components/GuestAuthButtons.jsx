import React, { useState, Suspense, lazy } from "react";
import { Button, IconButton, Stack, Tooltip } from "@mui/material";
import UiIcon from "./ui/UiIcon";

// Auth pulls in firebase/auth — only load it when the dialog is actually opened.
const Auth = lazy(() =>
  import("./Auth").then((m) => ({ default: m.Auth }))
);

export const GuestAuthButtons = ({ collapsed = false }) => {
  const [authDialogOpen, setAuthDialogOpen] = useState(false);
  const [authDialogMode, setAuthDialogMode] = useState(0); // 0 = login, 1 = register

  const openLoginDialog = () => {
    setAuthDialogMode(0);
    setAuthDialogOpen(true);
  };

  const openRegisterDialog = () => {
    setAuthDialogMode(1);
    setAuthDialogOpen(true);
  };

  return (
    <>
      {collapsed ? (
        <Stack>
          <Tooltip title="Login" placement="right">
            <IconButton aria-label="Login" onClick={openLoginDialog}><UiIcon name="login" /></IconButton>
          </Tooltip>
          <Tooltip title="Register" placement="right">
            <IconButton aria-label="Register" onClick={openRegisterDialog}><UiIcon name="user-plus" /></IconButton>
          </Tooltip>
        </Stack>
      ) : (
        <Stack direction="row" spacing={1}>
          <Button
            variant="outlined"
            size="small"
            onClick={openLoginDialog}
            sx={{ textTransform: "none", fontSize: "14px" }}
          >
            Login
          </Button>
          <Button
            variant="contained"
            size="small"
            onClick={openRegisterDialog}
            sx={{ textTransform: "none", fontSize: "14px" }}
          >
            Register
          </Button>
        </Stack>
      )}
      {authDialogOpen && (
        <Suspense fallback={null}>
          <Auth
            open={authDialogOpen}
            onClose={() => setAuthDialogOpen(false)}
            defaultTab={authDialogMode}
            asDialog={true}
          />
        </Suspense>
      )}
    </>
  );
};
