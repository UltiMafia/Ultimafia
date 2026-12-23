import React from "react";
import { Paper } from "@mui/material";
import { matchRoutes, useLocation } from "react-router-dom";
import { FamilySkeleton, PageSkeleton, ProfileSkeleton } from "./Skeletons";

const loadProfile = () => import("pages/User/Profile");
const loadInbox = () => import("pages/User/Inbox");

// Both the section and its child can suspend. Match the same destination
// for preloading and for both loading placeholders.
export const userPageRoutes = [
  { index: true, load: loadProfile, skeleton: ProfileSkeleton },
  { path: ":userId", load: loadProfile, skeleton: ProfileSkeleton },
  { path: "settings/*", load: () => import("pages/User/Settings") },
  { path: "shop", load: () => import("pages/User/Shop") },
  { path: "notifications", load: loadInbox },
  { path: "inbox", load: loadInbox },
  { path: "developer", load: () => import("pages/User/DeveloperApi") },
  { path: "family/:familyId", load: () => import("pages/User/Family"), skeleton: FamilySkeleton },
];

const routes = [
  { path: "user", children: userPageRoutes },
  { path: "policy/*", skeleton: PolicySkeleton },
];

function PolicySkeleton() {
  return <Paper sx={{ p: 2 }}><PageSkeleton /></Paper>;
}

export function RouteSkeleton() {
  const { pathname } = useLocation();
  const matches = matchRoutes(routes, pathname);
  const Skeleton = matches?.[matches.length - 1].route.skeleton ?? PageSkeleton;
  return <Skeleton />;
}
