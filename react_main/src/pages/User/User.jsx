import React, { useContext, Suspense } from "react";

import { Route, Routes, Link } from "react-router-dom";
import { Button, Stack, Typography } from "@mui/material";
import { ViewNavigate as Navigate } from "hooks/useViewActivity";

import { lazyWithRetry } from "lib/lazyWithRetry";
import { Loading } from "components/Loading";
import { UserContext } from "Contexts";

// Shared user widgets (Avatar, NameWithAvatar, MediaEmbed, ...) live in
// ./UserWidgets so that importing them does not drag this route's page tree
// (Profile/Settings/Shop/Notifications/Family and their deps) into the initial bundle.

// These five are siblings behind a router, so importing them statically meant
// viewing a profile also downloaded and evaluated Settings (firebase/auth
// with it), Shop, Notifications and Family. Declared at module scope, not in
// render, so the component identities stay stable across re-renders.
const Profile = lazyWithRetry(() => import("./Profile"));
const Settings = lazyWithRetry(() => import("./Settings"));
const Shop = lazyWithRetry(() => import("./Shop"));
const Inbox = lazyWithRetry(() => import("./Inbox"));
const Family = lazyWithRetry(() => import("./Family"));
const DeveloperApi = lazyWithRetry(() => import("./DeveloperApi"));

function SignInRequired({ title = "Sign in to view this page" }) {
  return (
    <Stack
      spacing={2}
      sx={{
        maxWidth: 420,
        mx: "auto",
        my: 6,
        px: 2,
        alignItems: "center",
        textAlign: "center",
      }}
    >
      <Typography variant="h5">{title}</Typography>
      <Typography color="text.secondary">
        You need an UltiMafia account to open this page.
      </Typography>
      <Stack direction="row" spacing={1} flexWrap="wrap" justifyContent="center">
        <Button component={Link} to="/welcome" variant="contained">
          Sign in or create an account
        </Button>
        <Button component={Link} to="/play" color="secondary">
          Browse games
        </Button>
      </Stack>
    </Stack>
  );
}

function RequireAccount({ children, title }) {
  const user = useContext(UserContext);
  if (!user.loaded) return <Loading small />;
  if (!user.loggedIn) return <SignInRequired title={title} />;
  return children;
}

export default function User(props) {
  // Profiles are public (linked from chat, games and forums). Account pages
  // stay behind a visible sign-in prompt instead of silently bouncing to home.
  return (
    <Suspense fallback={<Loading small />}>
      <Routes>
        <Route
          path="/"
          element={
            <RequireAccount title="Sign in to view your profile">
              <Profile />
            </RequireAccount>
          }
        />
        <Route
          path="settings/*"
          element={
            <RequireAccount title="Sign in to open settings">
              <Settings />
            </RequireAccount>
          }
        />
        <Route
          path="shop"
          element={
            <RequireAccount title="Sign in to open the shop">
              <Shop />
            </RequireAccount>
          }
        />
        <Route
          path="notifications"
          element={
            <RequireAccount title="Sign in to view notifications">
              <Inbox />
            </RequireAccount>
          }
        />
        {/* Old address for the Notifications page, kept for bookmarks. */}
        <Route path="inbox" element={<Navigate to="/user/notifications" replace />} />
        <Route
          path="developer"
          element={
            <RequireAccount title="Sign in to manage the Developer API">
              <DeveloperApi />
            </RequireAccount>
          }
        />
        <Route
          path="family/:familyId"
          element={
            <RequireAccount title="Sign in to view this family">
              <Family />
            </RequireAccount>
          }
        />
        <Route path=":userId" element={<Profile />} />
      </Routes>
    </Suspense>
  );
}
