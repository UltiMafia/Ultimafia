import React, { lazy, Suspense, useState } from "react";
import { Button } from "@mui/material";
import { Link } from "react-router-dom";
import StatusPage from "./StatusPage";

// Auth pulls in firebase/auth; only load it when the dialog is opened.
const Auth = lazy(() =>
  import("./Auth").then(({ Auth: AuthDialog }) => ({ default: AuthDialog }))
);

export default function SignInRequired({
  title = "Log in to continue",
  message = "This page is only available to signed-in players.",
}) {
  const [open, setOpen] = useState(false);

  return (
    <>
      <StatusPage
        icon="lock"
        title={title}
        message={message}
        actions={
          <>
            <Button onClick={() => setOpen(true)}>Log in</Button>
            <Button component={Link} to="/play" variant="outlined">
              Browse lobbies
            </Button>
          </>
        }
      />
      {open && (
        <Suspense fallback={null}>
          <Auth asDialog open={open} onClose={() => setOpen(false)} />
        </Suspense>
      )}
    </>
  );
}
