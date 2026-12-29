import React, { useState, useEffect, useContext } from "react";
import { Link, useNavigate } from "react-router-dom";
import axios from "axios";
import { getFingerprint } from "../../utils/fingerprint";
import { NameWithAvatar, Avatar, GuestLeaf } from "./UserWidgets";
import { FamilyAvatarImage } from "utils/avatarUrl";
import { useIsPhoneDevice } from "../../hooks/useIsPhoneDevice";
import {
  Divider,
  Stack,
  Tooltip,
  Typography,
  IconButton,
  Badge,
} from "@mui/material";
import NavDropdown from "../../components/NavDropdown";
import GuestLogoutDialog from "../../components/GuestLogoutDialog";
import CountBadge from "../../components/CountBadge";
import { SiteInfoContext } from "../../Contexts";
import DmButton from "../../components/dms/DmButton";
import UiIcon from "../../components/ui/UiIcon";

import "css/main.css";

export default function UserNavSection({
  openAnnouncements,
  user,
  useUnreadNotifications,
  collapsed,
}) {
  const navigate = useNavigate();
  const isMobile = useIsPhoneDevice();
  const unreadCount = useUnreadNotifications();
  const [userFamily, setUserFamily] = useState(null);
  const [guestLogoutOpen, setGuestLogoutOpen] = useState(false);
  const [guestLogoutBusy, setGuestLogoutBusy] = useState(false);
  const { cacheVal } = useContext(SiteInfoContext);

  useEffect(() => {
    if (user.loggedIn) {
      axios
        .get("/api/family/user/family")
        .then((res) => {
          setUserFamily(res.data.family);
        })
        .catch(() => {
          // Ignore errors, user might not have a family
        });
    }
  }, [user.loggedIn]);

  const performLogout = async () => {
    setGuestLogoutBusy(true);
    try {
      const fingerprint = await getFingerprint();
      await axios.post("/api/user/logout", { fingerprint });
      setGuestLogoutOpen(false);
      setGuestLogoutBusy(false);
      user.clear();
      navigate("/");
    } catch (error) {
      console.error("Logout failed:", error);
      setGuestLogoutBusy(false);
    }
  };

  const handleLogout = () => {
    if (user.guest) setGuestLogoutOpen(true);
    else performLogout();
  };

  const guestLogoutDialog = (
    <GuestLogoutDialog
      open={guestLogoutOpen}
      name={user.name}
      busy={guestLogoutBusy}
      onClose={() => setGuestLogoutOpen(false)}
      onConfirm={performLogout}
    />
  );

  // Use vanity URL for profile link if available
  const profilePath = user.vanityUrl ? `/user/${user.vanityUrl}` : "/user";

  // Create family avatar icon if family exists and has avatar
  const familyIcon = userFamily?.avatar ? (
    <FamilyAvatarImage
      id={userFamily.id}
      size={20}
      cacheVal={cacheVal}
    />
  ) : null;

  const userMenuItems = [
    ...(user.guest ? [{
      text: "Sign up",
      path: "/welcome",
      icon: <UiIcon name="login" />,
    }] : []),
    {
      text: "Profile",
      path: profilePath,
      icon: <UiIcon name="user" />,
    },
    ...(user.wrappedEnabled ? [{
      text: "UltiMafia Wrapped",
      path: "/user/wrapped",
      icon: <UiIcon name="trophy" />,
    }] : []),
    ...(userFamily
      ? [
          {
            text: userFamily.name,
            path: `/user/family/${userFamily.id}`,
            icon: familyIcon ?? <UiIcon name="home" />,
          },
        ]
      : []),
    {
      text: "Notifications",
      hide: !isMobile,
      path: "/user/notifications",
      icon: (
        <Badge badgeContent={unreadCount} color="error" max={99}>
          <UiIcon name="bell" />
        </Badge>
      ),
    },
    {
      text: "Settings",
      path: "/user/settings",
      icon: <UiIcon name="cog" />,
    },
    {
      text: "Shop",
      path: "/user/shop",
      icon: <UiIcon name="shop" />,
    },
    ...(user.perms?.devApi
      ? [
          {
            text: "Developer API",
            path: "/user/developer",
            icon: <UiIcon name="laptop-code" />,
          },
        ]
      : []),
    {
      text: "Announcements",
      onClick: openAnnouncements,
      icon: <UiIcon name="bullhorn" />,
    },
    { divider: true },
    {
      text: "Log Out",
      onClick: handleLogout,
      icon: <UiIcon name="logout" />,
    },
  ];

  if (!isMobile) {
    return (
      <>
      <Stack spacing={0.5} sx={{ width: "100%" }}>
        <Stack direction={collapsed ? "column" : "row"} alignItems="center" gap={0.5}>
          <Stack component={Link} to="/fame/competitive" direction="row" alignItems="center"
            gap={0.5} sx={{ color: "inherit", ml: collapsed ? 0 : 1, mr: collapsed ? 0 : "auto" }} title="Gold hearts">
            {user.goldHearts ?? 0}
            <UiIcon name="heart" size={18} sx={{ color: "var(--gold-heart-color)" }} />
          </Stack>
          <DmButton />
          <Tooltip title="Notifications">
            <IconButton component={Link} to="/user/notifications" aria-label="Notifications">
              <CountBadge count={unreadCount} label="unread notifications" offset={-6}>
                <UiIcon name="bell" />
              </CountBadge>
            </IconButton>
          </Tooltip>
        </Stack>
        <NavDropdown
          items={userMenuItems}
          openAbove
          triggerAriaLabel="User menu"
          customTrigger={
            <>
              <Avatar id={user.id} name={user.name} hasImage={user.avatar} />
              {!collapsed && (
                <>
                  <Stack
                    direction="row"
                    spacing={0.5}
                    alignItems="center"
                    sx={{ flex: 1, minWidth: 0 }}
                  >
                    <Typography
                      component="span"
                      noWrap
                      sx={{ textAlign: "left" }}
                      title={user.name}
                    >
                      {user.name}
                    </Typography>
                    {user.guest && <GuestLeaf small />}
                  </Stack>
                  <UiIcon name="ellipses-horizontal" />
                </>
              )}
            </>
          }
        />
      </Stack>
      {guestLogoutDialog}
      </>
    );
  }

  return (
    <>
    <Stack direction="row" spacing={0.5} divider={<Divider orientation="vertical" flexItem />} sx={{
      px: 1,
      alignItems: "center",
      justifyContent: "end",
    }}>
      <DmButton />
      <Stack direction="row" sx={{ alignItems: "center", gap: 0.5, px: 1 }}>
        <Typography variant="body2">{user.goldHearts ?? 0}</Typography>
        <Link to="/fame/competitive" aria-label="Competitive rounds" style={{ display: "flex" }}>
          <UiIcon name="heart" size={18} sx={{ color: "var(--gold-heart-color)" }} />
        </Link>
      </Stack>
      <NavDropdown
        items={userMenuItems}
        triggerAriaLabel="User menu"
        customTrigger={
          <CountBadge count={unreadCount} label="unread notifications">
            <Avatar id={user.id} name={user.name} hasImage={user.avatar} />
          </CountBadge>
        }
      />
    </Stack>
    {guestLogoutDialog}
    </>
  );
}
