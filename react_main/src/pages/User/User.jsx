import React, { useContext, Suspense } from "react";

import { Route, Routes } from "react-router-dom";
import { ViewNavigate as Navigate } from "hooks/useViewActivity";

import { lazyWithRetry } from "lib/lazyWithRetry";
import { RouteSkeleton } from "components/RouteSkeleton";
import SignInRequired from "components/SignInRequired";
import { UserContext } from "Contexts";

// Shared user widgets (Avatar, NameWithAvatar, MediaEmbed, ...) live in
// ./UserWidgets so that importing them does not drag this route's page tree
// (Profile/Settings/Shop/Notifications/Family and their deps) into the initial bundle.

// These five are siblings behind a router, so importing them statically meant
// viewing a profile also downloaded and evaluated Settings (and firebase/auth
// with it), Shop, Notifications and Family. Declared at module scope, not in render, so
// the component identities stay stable across re-renders.
const Wrapped = lazyWithRetry(() => import("./Wrapped"));
const Profile = lazyWithRetry(() => import("./Profile"));
const Settings = lazyWithRetry(() => import("./Settings"));
const Shop = lazyWithRetry(() => import("./Shop"));
const Inbox = lazyWithRetry(() => import("./Inbox"));
const Family = lazyWithRetry(() => import("./Family"));
const DeveloperApi = lazyWithRetry(() => import("./DeveloperApi"));
const NotFound = lazyWithRetry(() => import("pages/Status/NotFound"));

function SignedInOnly({ title, message, children }) {
  const user = useContext(UserContext);

  if (!user.loaded) return <RouteSkeleton />;
  if (!user.loggedIn) {
    return <SignInRequired title={title} message={message} />;
  }
  return children;
}

export default function User(props) {
  return (
    // Local boundary: without it the nearest fallback is the one in Main, which
    // would blank the whole page (header and all) on every sub-route switch.
    <Suspense fallback={<RouteSkeleton />}>
      <Routes>
        <Route
          path="wrapped"
          element={
            <SignedInOnly title="Log in to view Wrapped" message="Your recap is private.">
              <Wrapped />
            </SignedInOnly>
          }
        />
        <Route
          path="/"
          element={
            <SignedInOnly
              title="Log in to view your profile"
              message="Your profile shows your games, stats, friends, and settings. Log in to open yours."
            >
              <Profile />
            </SignedInOnly>
          }
        />
        <Route
          path="settings/*"
          element={
            <SignedInOnly
              title="Log in to change your settings"
              message="Account, display, and privacy settings are available after you log in."
            >
              <Settings />
            </SignedInOnly>
          }
        />
        <Route
          path="shop"
          element={
            <SignedInOnly
              title="Log in to visit the Shop"
              message="Cosmetics and profile upgrades can be bought after you log in."
            >
              <Shop />
            </SignedInOnly>
          }
        />
        <Route
          path="notifications"
          element={
            <SignedInOnly
              title="Log in to view your notifications"
              message="Your notifications are only available on your account."
            >
              <Inbox />
            </SignedInOnly>
          }
        />
        {/* Old address for the Notifications page, kept for bookmarks. */}
        <Route path="inbox" element={<Navigate to="/user/notifications" replace />} />
        <Route
          path="developer"
          element={
            <SignedInOnly
              title="Log in to use the Developer API"
              message="Developer API keys and testing tools are only available on a developer account."
            >
              <DeveloperApi />
            </SignedInOnly>
          }
        />
        <Route path="family/:familyId" element={<Family />} />
        <Route path=":userId" element={<Profile />} />
        <Route path="*" element={<NotFound />} />
      </Routes>
    </Suspense>
  );
}
