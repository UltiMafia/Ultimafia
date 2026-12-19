import React, { useState, useEffect, useContext } from "react";
import { Link, useNavigate } from "react-router-dom";
import axios from "axios";
import { NameWithAvatar, Avatar } from "./UserWidgets";
import { FamilyAvatarImage } from "utils/avatarUrl";
import { useNow } from "../../hooks/useNow";
import { useIsPhoneDevice } from "../../hooks/useIsPhoneDevice";
import {
  Divider,
  Stack,
  Tooltip,
  Typography,
  IconButton,
  Badge,
  Box,
} from "@mui/material";
import NavDropdown from "../../components/NavDropdown";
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

  const handleLogout = () => {
    axios
      .post("/api/user/logout")
      .then(() => {
        user.clear();
        navigate("/");
      })
      .catch((error) => {
        console.error("Logout failed:", error);
      });
  };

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
    {
      text: "Profile",
      path: profilePath,
      icon: <UiIcon name="user" />,
    },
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
      <Stack spacing={0.5} sx={{ width: "100%" }}>
        <Stack direction={collapsed ? "column" : "row"} alignItems="center" spacing={0.5}>
          <Stack direction={collapsed ? "column" : "row"} spacing={1} sx={{ flex: 1, pl: collapsed ? 0 : 1 }}>
            <HeartRefreshTooltip user={user} type="red">
              <Stack component="span" direction="row" alignItems="center" gap={0.5}>
                {user.redHearts ?? 0}
                <UiIcon name="heart" size={18} sx={{ color: "#e23b3b" }} />
              </Stack>
            </HeartRefreshTooltip>
            <Stack component={Link} to="/fame/competitive" direction="row" alignItems="center"
              gap={0.5} sx={{ color: "inherit" }} title="Gold hearts">
              {user.goldHearts ?? 0}
              <UiIcon name="heart" size={18} sx={{ color: "var(--gold-heart-color)" }} />
            </Stack>
          </Stack>
          <DmButton><UiIcon name="envelope" /></DmButton>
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
                  <Typography component="span" noWrap sx={{ flex: 1, textAlign: "left" }} title={user.name}>
                    {user.name}
                  </Typography>
                  <UiIcon name="ellipses-horizontal" />
                </>
              )}
            </>
          }
        />
      </Stack>
    );
  }

  return (
    <Stack direction="row" spacing={0.5} divider={<Divider orientation="vertical" flexItem />} sx={{
      px: 1,
      alignItems: "center",
      justifyContent: "end",
    }}>
      <DmButton />
      <Stack>
        <Box sx={{
          display: "grid",
          gridTemplateColumns: "1fr 1em",
          columnGap: 0.5,
          width: "3em",
          alignItems: "center",
          textAlign: "right",
        }}>
          <Typography variant="body2">
            {user.redHearts ?? 0}
          </Typography>
          <HeartRefreshTooltip user={user} type="red">
            <i
              className="fas fa-heart"
              style={{ color: "#e23b3b", marginLeft: "auto" }}
            />
          </HeartRefreshTooltip>
          <Typography variant="body2">
            {user.goldHearts ?? 0}
          </Typography>
          <Link to="/fame/competitive">
            <i
              className="fas fa-heart"
              style={{ color: "var(--gold-heart-color)", marginLeft: "auto" }}
            />
          </Link>
        </Box>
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
  );
}

function timeToGo(timestamp, now) {
  function z(n) {
    return (n < 10 ? "0" : "") + n;
  }

  var diff = timestamp - now;
  if (diff < 0) diff = 0;

  var hours = (diff / 3.6e6) | 0;
  var mins = ((diff % 3.6e6) / 6e4) | 0;
  var secs = Math.round((diff % 6e4) / 1e3);

  return z(hours) + ":" + z(mins) + ":" + z(secs);
}

function getHeartRefreshMessage(user, type, now) {
  var timestamp = null;

  if (type === "red") timestamp = user.redHeartRefreshTimestamp;
  else if (type === "gold") timestamp = user.goldHeartRefreshTimestamp;

  if (timestamp && timestamp > 0) {
    if (timestamp <= now) return `Your ${type}-heart refill is due; waiting for an updated balance.`;
    return `Your ${type} hearts will replenish in: ${timeToGo(timestamp, now)}`;
  }
  return `No ${type}-heart refill is currently scheduled.`;
}

function HeartRefreshTooltip({ user, type, children }) {
  const now = useNow(1000);
  return (
    <Tooltip title={getHeartRefreshMessage(user, type, now)}>
      {children}
    </Tooltip>
  );
}
