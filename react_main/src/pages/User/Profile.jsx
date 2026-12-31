// React 17 does not batch state updates outside its own event handlers.
import { unstable_batchedUpdates } from "react-dom";
import React, { useState, useEffect, useContext, useRef, useMemo, Suspense, lazy } from "react";
import { Link, useParams } from "react-router-dom";
import { ViewNavigate as Navigate } from "hooks/useViewActivity";
import axios from "axios";
import update from "immutability-helper";
import colorContrast from "color-contrast";
import CoinIcon from "components/CoinIcon";

import { UserContext, SiteInfoContext } from "Contexts";
import StatusPage from "components/StatusPage";
import SignInRequired from "components/SignInRequired";
import {
  Avatar,
  Badge,
  MediaEmbed,
  LoveIcon,
  MarriedIcon,
  getLoveTitle,
  NameWithAvatar,
  OnlineStatus,
  GuestLeaf,
} from "./UserWidgets";
import { FamilyAvatarImage } from "utils/avatarUrl";
import { HiddenUpload, TextEditor } from "components/Form";
import BannerUpload from "components/BannerUpload";
import Setup from "components/Setup";
import { Time, filterProfanity } from "components/Basic";
import { useErrorAlert } from "components/Alerts";
import { getPageNavFilterArg, PageNav } from "components/Nav";
import { RatingThresholds, RequiredTotalForStats, MIN_RATED_GAMES } from "Constants";
import { capitalize } from "utils";
import {
  getTotalGames,
  getWins,
  getLosses,
  getAbandons,
  mergeStatsBuckets,
} from "utils/mafiaStats";
import Comments from "../Community/Comments";

import "css/user.css";
import { Modal } from "components/Modal";
import CustomMarkdown from "components/CustomMarkdown";
import RapSheet from "../../components/RapSheet";
import TrophyCase from "components/TrophyCase";
import { AchievementPanel } from "components/Achievements";
import Scrapbook from "components/Scrapbook";
import TradeDialog from "components/TradeDialog";
import Sparkline from "components/Sparkline";
import PendingTradeConfirmations from "components/PendingTradeConfirmations";
import CasePanel from "components/CasePanel";
import { RoleCount } from "components/Roles";
import AdminVisuals from "./AdminVisuals";
import ProfileTrophies from "./ProfileTrophies";
import { ProfileSkeleton } from "components/Skeletons";
import ProfileModerationDrawer from "components/ProfileModerationDrawer";
import { hasProfileModCommands } from "lib/profileModCommands";
import { TIER_ICONS, getConservativeRank } from "utils/skillRating";
import { GameRow } from "pages/Play/LobbyBrowser/GameRow";
import {
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Divider,
  Grid,
  IconButton,
  Paper,
  Popover,
  Stack,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  Tooltip,
  Typography,
  useMediaQuery,
} from "@mui/material";
import { useTheme } from "@mui/material/styles";
import { useIsPhoneDevice } from "hooks/useIsPhoneDevice";

import {
  KUDOS_ICON,
  KARMA_ICON,
  POINTS_ICON,
  POINTS_NEGATIVE_ICON,
  PRESTIGE_ICON,
  ACHIEVEMENTS_ICON,
  DAILY_ICON,
} from "./profileIcons";

// Re-exported for backwards compatibility with existing import sites.
export {
  KUDOS_ICON,
  KARMA_ICON,
  POINTS_ICON,
  POINTS_NEGATIVE_ICON,
  PRESTIGE_ICON,
  ACHIEVEMENTS_ICON,
  DAILY_ICON,
};




// Load the report dialog and chart only when rendered; their dependencies
// include RapSheet and D3.
const ReportDialog = lazy(() => import("../../components/ReportDialog"));
const PieChart = lazy(() =>
  import("./PieChart").then((m) => ({ default: m.PieChart }))
);
const RatingHistoryChart = lazy(() =>
  import("./RatingHistoryChart").then((m) => ({
    default: m.RatingHistoryChart,
  }))
);

const INACTIVITY_DECAY_MS = 30 * 24 * 60 * 60 * 1000;

function SkillRatingHistoryCard({
  points,
  current,
  gamesPlayed,
  ratedGamesRequired,
}) {
  const isProvisional =
    typeof gamesPlayed === "number" && gamesPlayed < ratedGamesRequired;

  return (
    <Paper
      variant="outlined"
      sx={{
        p: 1.5,
        borderRadius: 2,
        backgroundColor: "background.paper",
      }}
    >
      <Stack
        direction="row"
        alignItems="baseline"
        justifyContent="space-between"
        spacing={1}
        sx={{ mb: 0.5, flexWrap: "wrap" }}
      >
        <Typography
          variant="subtitle2"
          sx={{ fontWeight: 700, color: "text.secondary" }}
        >
          Skill Rating History
        </Typography>
        {isProvisional && (
          <Typography variant="caption" color="text.secondary">
            Provisional: {gamesPlayed}/{ratedGamesRequired} rated games
          </Typography>
        )}
      </Stack>
      <Suspense fallback={null}>
        <RatingHistoryChart points={points} current={current} />
      </Suspense>
      <Typography
        variant="caption"
        color="text.secondary"
        sx={{ display: "block", mt: 0.5 }}
      >
        Estimated skill (μ) over time with ±σ uncertainty band; dashed baseline at 25.
      </Typography>
    </Paper>
  );
}

function FavoritedRolesPanel({
  favoriteRoles = [],
  panelStyle = {},
  headingStyle = {},
  siteInfo,
}) {
  const rolesRaw = siteInfo?.rolesRaw || {};
  const items = (favoriteRoles || [])
    .map((id) => {
      if (typeof id !== "string" || !id.includes(":")) return null;
      const [gameType, roleName] = id.split(":");
      if (!gameType || !roleName || !rolesRaw[gameType]?.[roleName])
        return null;
      return { gameType, roleName, id };
    })
    .filter(Boolean);

  return (
    <CasePanel
      title={`Favorited Roles`}
      panelStyle={panelStyle}
      headingStyle={headingStyle}
      className="box-panel favorited-roles"
      emptyMessage="No favorited roles"
    >
      {items.map(({ gameType, roleName, id }) => (
        <RoleCount key={id} role={roleName} gameType={gameType} />
      ))}
    </CasePanel>
  );
}

function RoleIconCreditsPanel({
  roleIconCredits = [],
  panelStyle = {},
  headingStyle = {},
  siteInfo,
}) {
  const rolesRaw = siteInfo?.rolesRaw || {};
  const items = (roleIconCredits || [])
    .map((entry) => {
      if (typeof entry !== "string") return null;
      const i = entry.lastIndexOf(":");
      if (i <= 0) return null;
      const roleName = entry.slice(0, i);
      const skin = entry.slice(i + 1);
      if (!roleName || !skin || !rolesRaw.Mafia?.[roleName]) return null;
      return { roleName, skin, key: entry };
    })
    .filter(Boolean);

  return (
    <CasePanel
      title={`Role Icon Credits (${items.length})`}
      panelStyle={panelStyle}
      headingStyle={headingStyle}
      className="box-panel role-icon-credits"
      emptyMessage="No role icon credits"
    >
      {items.map(({ roleName, skin, key }) => (
        <RoleCount key={key} role={roleName} gameType="Mafia" skin={skin} />
      ))}
    </CasePanel>
  );
}

export default function Profile() {
  const theme = useTheme();
  const goldColor = theme.palette.mode === "light" ? "#b8860b" : "gold";

  const [profileLoaded, setProfileLoaded] = useState(false);
  const [profileProblemState, setProfileProblemState] = useState(null);
  const [name, setName] = useState();
  const [profileGuest, setProfileGuest] = useState(false);
  const [avatar, setAvatar] = useState();
  const [banner, setBanner] = useState();
  const [bannerExt, setBannerExt] = useState("webp");
  const [profileBackground, setProfileBackground] = useState(false);
  const [skillRating, setSkillRating] = useState(null);
  const [ratingHistory, setRatingHistory] = useState({
    points: [],
    current: null,
    minRatedGames: null,
  });
  const [bio, setBio] = useState("");
  const [oldBio, setOldBio] = useState();
  const [editingBio, setEditingBio] = useState(false);
  const [pronouns, setPronouns] = useState("");
  const [isFriend, setIsFriend] = useState(false);
  const [isFriendRequested, setIsFriendRequested] = useState(false);
  const [isLove, setIsLove] = useState(false);
  const [isMarried, setIsMarried] = useState(false);
  const [kudos, setKudos] = useState(0);
  const [points, setPoints] = useState(0);
  const [pointsNegative, setPointsNegative] = useState(0);
  const [championshipPoints, setChampionshipPoints] = useState(0);
  const [achievements, setAchievements] = useState([]);
  const [favoriteRoles, setFavoriteRoles] = useState([]);
  const [roleIconCredits, setRoleIconCredits] = useState([]);
  const [stamps, setStamps] = useState([]);
  const [hiddenStamps, setHiddenStamps] = useState([]);
  const [lockedCountsByRoleKey, setLockedCountsByRoleKey] = useState({});
  const [pendingConfirmationTrades, setPendingConfirmationTrades] = useState([]);
  const [profileRefetchKey, setProfileRefetchKey] = useState(0);
  const [trophies, setTrophies] = useState([]);
  const [karmaInfo, setKarmaInfo] = useState({});
  const [settings, setSettings] = useState({});
  const [recentGames, setRecentGames] = useState([]);
  const [recentGamesPage, setRecentGamesPage] = useState(1);
  const [recentGamesMaxPage, setRecentGamesMaxPage] = useState(1);
  const [recentGamesLoading, setRecentGamesLoading] = useState(false);
  const [archivedGames, setArchivedGames] = useState([]);
  const [editingArchivedGames, setEditingArchivedGames] = useState(false);
  const [createdSetups, setCreatedSetups] = useState([]);
  const [setupsPage, setSetupsPage] = useState(1);
  const [setupsMaxPage, setSetupsMaxPage] = useState(1);
  const [setupsLoading, setSetupsLoading] = useState(false);
  const [bustCache, setBustCache] = useState(false);
  const [friendsPage, setFriendsPage] = useState(1);
  // const [maxFriendsPage, setMaxFriendsPage] = useState(1);
  const [friends, setFriends] = useState([]);
  const [love, setLove] = useState({});
  const [married, setMarried] = useState({});
  const [friendRequests, setFriendRequests] = useState([]);
  const [stats, setStats] = useState();
  /** All finished games in DB (any mode); from GET /api/user/:id/profile `totalGames`. */
  const [profileTotalGames, setProfileTotalGames] = useState(0);
  const [groups, setGroups] = useState([]);
  const [showStatsModal, setShowStatsModal] = useState(false);
  const [ratingsTab, setRatingsTab] = useState("wins");
  const [statsBucket, setStatsBucket] = useState("ranked");
  const [mediaUrl, setMediaUrl] = useState("");
  const [autoplay, setAutoplay] = useState(false);
  const [collapseMedia, setCollapseMedia] = useState(false);
  const [saved, setSaved] = useState(false);
  const [reportDialogOpen, setReportDialogOpen] = useState(false);
  const [currentUserLove, setCurrentUserLove] = useState({});
  const [status, setStatus] = useState("offline");
  const [lastActive, setLastActive] = useState(null);
  const [userFamily, setUserFamily] = useState(null);
  const [profileFamily, setProfileFamily] = useState(null);
  const [inGame, setInGame] = useState(null);
  const [canonicalUserId, setCanonicalUserId] = useState(null);
  const [nameHistoryAnchor, setNameHistoryAnchor] = useState(null);
  const [nameHistory, setNameHistory] = useState([]);
  const [nameHistoryLoading, setNameHistoryLoading] = useState(false);
  const [joined, setJoined] = useState(null);
  const [pokeStatus, setPokeStatus] = useState({ status: "none" });
  const [pokesDisabled, setPokesDisabled] = useState(false);
  const [incomingPokes, setIncomingPokes] = useState([]);

  // Stock Trading States
  const [stockInfo, setStockInfo] = useState(null);
  const [tradeModalOpen, setTradeModalOpen] = useState(false);

  const user = useContext(UserContext);
  const siteInfo = useContext(SiteInfoContext);
  const errorAlert = useErrorAlert();
  const { userId } = useParams();
  const isPhoneDevice = useIsPhoneDevice();

  const profileUserId = canonicalUserId || userId;
  const isSelf = profileUserId === user.id;
  const isBlocked = !isSelf && user.blockedUsers.indexOf(profileUserId) !== -1;
  const canViewNameHistory = user.perms.seeModPanel;
  const canUseProfileModCommands = hasProfileModCommands(user.perms);



  // userId is the id of the current profile
  // user.id is the id of the current user
  const showDelete = profileUserId === user.id;

  const showDeleteArchivedGame = showDelete && editingArchivedGames;

  useEffect(() => {
    if (bustCache) setBustCache(false);
  }, [bustCache]);

  useEffect(() => {
    const siteWrapper = document.querySelector(".site-wrapper");
    if (!siteWrapper || !profileBackground || !settings?.backgroundRepeatMode)
      return;

    const backgroundUrl = `/uploads/${profileUserId}_profileBackground.webp?t=${
      siteInfo?.cacheVal || Date.now()
    }`;
    siteWrapper.style.setProperty("--profile-background", `url(${backgroundUrl})`);
    siteWrapper.dataset.profileBackground = settings.backgroundRepeatMode;

    return () => {
      delete siteWrapper.dataset.profileBackground;
      siteWrapper.style.removeProperty("--profile-background");
    };
  }, [
    profileBackground,
    settings?.backgroundRepeatMode,
    profileUserId,
    siteInfo?.cacheVal,
  ]);

  useEffect(() => {
    setEditingBio(false);
    setUserFamily(null);
    setProfileFamily(null);
    // Stop previous profile's player immediately; otherwise the iframe
    // keeps playing user A's track on user B's page until the next fetch.
    setMediaUrl("");
    setAutoplay(false);
    setCollapseMedia(false);

    if (userId) {
      setProfileLoaded(false);
      setProfileProblemState(null);
      setCanonicalUserId(null);
      setProfileTotalGames(0);
      setStockInfo(null);
      setSkillRating(null);
      setRatingHistory({ points: [], current: null, minRatedGames: null });

      const controller = new AbortController();

      axios
        .get(`/api/user/${userId}/profile`, { signal: controller.signal })
        .then((res) => {
          setProfileProblemState(null);
          // React 17 only batches state updates inside its own event handlers,
          // not inside promise callbacks. This one runs 59 setState calls, so
          // without batching the whole profile re-renders 59 times before it
          // settles -- measured at ~3.4s of a ~4.3s profile load, roughly 80% of
          // everything the page does. React 18 batches this automatically and
          // this wrapper can go away with the upgrade.
          unstable_batchedUpdates(() => {
          const resolvedId = res.data.id;
          setCanonicalUserId(resolvedId);
          setProfileLoaded(true);
          setProfileTotalGames(res.data.totalGames ?? 0);
          setName(res.data.name);
          setProfileGuest(res.data.guest === true);
          setAvatar(res.data.avatar);
          setBanner(res.data.banner);
          setBannerExt(res.data.bannerExt || "webp");
          setProfileBackground(res.data.profileBackground || false);
          setBio(filterProfanity(res.data.bio, user.settings, "\\*") || "");
          setPronouns(
            filterProfanity(res.data.pronouns, user.settings, "\\*") || ""
          );
          setIsFriend(res.data.isFriend);
          setIsFriendRequested(res.data.isFriendRequested);
          setIsLove(res.data.isLove);
          setIsMarried(res.data.isMarried);
          setSettings(res.data.settings);
          setRecentGames(res.data.games);
          setRecentGamesPage(1);
          setRecentGamesMaxPage(res.data.maxGamesPage || 1);
          setArchivedGames(res.data.archivedGames);
          setCreatedSetups(res.data.setups);
          setSetupsPage(1);
          setSetupsMaxPage(res.data.maxSetupsPage || 1);
          // setMaxFriendsPage(res.data.maxFriendsPage);
          setFriendRequests(res.data.friendRequests);
          setFriendsPage(1);
          setStats(res.data.stats);
          setKudos(res.data.kudos);
          setChampionshipPoints(res.data.championshipPoints);
          setPoints(res.data.points);
          setPointsNegative(res.data.pointsNegative);
          setKarmaInfo(res.data.karmaInfo);
          setGroups(res.data.groups);
          setStatus(res.data.status || "offline");
          setLastActive(res.data.lastActive);
          setInGame(res.data.inGame);
          // Set media once at final values so the player can mount already collapsed
          // (avoids open→close animation when collapseMedia is enabled).
          if (res.data.settings.youtube) {
            setMediaUrl(res.data.settings.youtube);
            setAutoplay(!!res.data.settings.autoplay);
            setCollapseMedia(!!res.data.settings.collapseMedia);
          } else {
            setMediaUrl("");
            setAutoplay(false);
            setCollapseMedia(false);
          }
          setSaved(res.data.saved);
          setLove(res.data.love);
          setCurrentUserLove(res.data.currentLove);
          setAchievements(res.data.achievements);
          setFavoriteRoles(
            Array.isArray(res.data.favoriteRoles) ? res.data.favoriteRoles : []
          );
          setRoleIconCredits(
            Array.isArray(res.data.roleIconCredits)
              ? res.data.roleIconCredits
              : []
          );
          setTrophies(res.data.trophies || []);
          setStamps(res.data.stamps || []);
          setHiddenStamps(res.data.hiddenStamps || []);
          setLockedCountsByRoleKey(res.data.lockedCountsByRoleKey || {});
          setPendingConfirmationTrades(
            res.data.pendingConfirmationTrades || []
          );
          setProfileFamily(res.data.family || null);
          setJoined(res.data.joined || null);
          setPokeStatus(res.data.pokeStatus || { status: "none" });
          setPokesDisabled(res.data.pokesDisabled || false);
          setIncomingPokes(res.data.incomingPokes || []);
          setStockInfo(res.data.stockInfo || null);
          setSkillRating(res.data.skillRating || null);
          setFriendsPage(1);
          loadFriends(resolvedId, "", 1);

          if (!res.data.settings?.hideStatistics) {
            axios
              .get(`/api/user/${encodeURIComponent(resolvedId)}/rating-history`, {
                signal: controller.signal,
              })
              .then((histRes) => {
                const histData = histRes.data || {};
                setRatingHistory({
                  points: Array.isArray(histData.points) ? histData.points : [],
                  current: histData.current || null,
                  minRatedGames: histData.minRatedGames ?? null,
                });
              })
              .catch(() => {});
          }

          // Load current user's family info if viewing another user's profile
          const isSelf = user.loggedIn && resolvedId === user.id;
          if (!isSelf && user.loggedIn) {
            loadUserFamily();
          }
          document.title = `${res.data.name}'s Profile | UltiMafia`;
          });
        })
        .catch((e) => {
          if (
            e.code === "ERR_CANCELED" ||
            e.name === "CanceledError" ||
            e.name === "AbortError"
          ) {
            return;
          }
          const kind = e?.response?.status === 404 ? "not-found" : "retry";
          setProfileLoaded(false);
          setProfileProblemState({ userId, kind });
          document.title =
            kind === "not-found"
              ? "User not found | UltiMafia"
              : "Couldn't load profile | UltiMafia";
        });

      return () => controller.abort();
    }
  }, [userId, profileRefetchKey, user.id, user.loggedIn]);

  const refetchProfile = () => setProfileRefetchKey((k) => k + 1);

  function onEditBanner(files, type) {
    if (
      !user.itemsOwned.customProfile &&
      !user.itemsOwned.animatedBanner
    ) {
      errorAlert(
        "You must purchase Profile Customization or Animated Profile Banner from the Shop."
      );
      return false;
    }

    return true;
  }

  function onClearBanner(e) {
    e.stopPropagation();
    e.preventDefault();
    if (
      !window.confirm(
        "Remove your profile banner?"
      )
    ) {
      return;
    }
    axios
      .post("/api/user/banner/clear")
      .then(() => {
        setBanner(false);
        setBannerExt("webp");
        siteInfo.clearCache();
        siteInfo.showAlert("Banner removed", "success");
      })
      .catch((e) => {
        errorAlert(e);
      });
  }

  function onFileUpload(files, type) {
    if (files.length) {
      const formData = new FormData();
      formData.append("image", files[0]);

      for (let el of document.getElementsByClassName("hidden-upload"))
        el.value = "";

      axios
        .post(`/api/user/${type}`, formData)
        .then((res) => {
          switch (type) {
            case "avatar":
              setAvatar(true);
              siteInfo.clearCache();
              break;
            case "banner":
              setBanner(true);
              // Extension comes back via profile refetch; optimistically keep cache bust
              refetchProfile();
              siteInfo.clearCache();
              break;
          }
        })
        .catch((e) => {
          if (e.response == null || e.response.status === 413)
            errorAlert(
              type === "banner"
                ? "File too large, banner must be less than 20 MB."
                : user.itemsOwned?.animatedAvatar
                  ? "File too large, animated avatar must be less than 25 MB."
                  : "File too large, avatar must be less than 1 MB."
            );
          else errorAlert(e);
        });
    }
  }

  function onAvatarRemove() {
    if (
      !window.confirm(
        "Remove your avatar and return to the default letter avatar?"
      )
    ) {
      return;
    }

    axios
      .post("/api/user/avatar/delete")
      .then(() => {
        setAvatar(false);
        siteInfo.clearCache();
        siteInfo.showAlert("Avatar removed", "success");
      })
      .catch(errorAlert);
  }

  function onFriendUserClick() {
    if (isFriend || isFriendRequested) {
      var shouldUnfriend = window.confirm(
        "Are you sure you wish to unfriend or cancel your friend request?"
      );
      if (!shouldUnfriend) return;
    }

    axios
      .post("/api/user/friend", { user: profileUserId })
      .then((res) => {
        if (isFriend) {
          setIsFriend(false);
        } else if (isFriendRequested) {
          setIsFriendRequested(false);
        } else {
          setIsFriendRequested(true);
        }
        siteInfo.showAlert(res.data, "success");
      })
      .catch(errorAlert);
  }

  function onDeleteFriend(friendId) {
    return () => {
      var shouldUnfriend = window.confirm(
        "Are you sure you wish to delete this friend?"
      );
      if (!shouldUnfriend) return;

      axios
        .post("/api/user/friend", { user: friendId })
        .then((res) => {
          setIsFriend(false);
          siteInfo.showAlert(res.data, "success");
        })
        .catch(errorAlert);
    };
  }

  function onUnarchiveGame(gameId, description) {
    return () => {
      var shouldDelete = window.confirm(
        `Are you sure you wish to unarchive ${description}? If the game is old enough to be expired then it will eventually be deleted.`
      );
      if (!shouldDelete) return;

      axios
        .delete(`/api/game/${gameId}/archive`)
        .then((res) => {
          siteInfo.showAlert(res.data, "success");
        })
        .catch(errorAlert);
    };
  }

  function onEditArchivedGamesClick() {
    return () => {
      setEditingArchivedGames(editingArchivedGames ? false : true);
    };
  }

  function onLoveUserClick() {
    if (isLove) {
      if (love === null || love === undefined) {
        var shouldCancel = window.confirm(
          "Are you sure you want to cancel your love?"
        );
        if (!shouldCancel) {
          return;
        }
      } else if (love.type === "Lover") {
        var shouldBreakup = window.confirm(
          "Are you sure you want to break up?"
        );
        if (!shouldBreakup) {
          return;
        }
      }
    } else {
      if (!window.confirm("Are you sure you wish to send a love request?")) {
        return;
      }
    }

    axios
      .post("/api/user/love", {
        user: profileUserId,
        type: love.type,
        reqType: "Love",
      })
      .then((res) => {
        setIsLove(!isLove);
        siteInfo.showAlert(res.data.message, "success");
        if (res.data.love != undefined) {
          setLove(res.data.love);
        } else {
          if (res.data.requestType != undefined) {
            if (res.data.requestType === "Married") {
              setIsMarried(true);
              setIsLove(false);
            } else if (res.data.requestType === "Lover") {
              setIsLove(true);
              setIsMarried(false);
            }
          }
        }
      })
      .catch(errorAlert);
  }

  function onMarryUserClick() {
    if (isMarried && love.type === "Lover") {
      var shouldCancel = window.confirm(
        "Are you sure you want to stop proposing?"
      );
      if (!shouldCancel) {
        return;
      }
    }
    if (isMarried && love.type === "Married") {
      var shouldDivorce = window.confirm("Are you sure you want to divorce?");
      if (!shouldDivorce) {
        return;
      }
    }

    axios
      .post("/api/user/love", {
        user: profileUserId,
        type: love.type,
        reqType: "Marry",
      })
      .then((res) => {
        setIsMarried(!isMarried);
        setIsLove(!isLove);
        siteInfo.showAlert(res.data.message, "success");
        if (res.data.love != undefined) {
          setLove(res.data.love);
        } else {
          if (res.data.requestType != undefined) {
            if (res.data.requestType === "Married") {
              setIsMarried(true);
              setIsLove(false);
            } else if (res.data.requestType === "Lover") {
              setIsLove(true);
              setIsMarried(false);
            }
          }
        }
      })
      .catch(errorAlert);
  }

  function onBlockUserClick() {
    if (!isBlocked) {
      var shouldBlock = window.confirm(
        "Block this user? Neither of you will be able to send the other DMs or comment on each other's profile. Keeping them out of your games also needs a moderator to approve the block."
      );
      if (!shouldBlock) return;
    }

    axios
      .post("/api/user/block", { user: profileUserId })
      .then(() => {
        user.blockUserToggle(profileUserId);

        if (isBlocked) siteInfo.showAlert("User unblocked.", "success");
        else
          siteInfo.showAlert(
            "User blocked. A moderator will review blocking them from your games.",
            "success"
          );
      })
      .catch(errorAlert);
  }

  function onFamilyJoinRequestClick() {
    if (!userFamily) return;

    if (
      !window.confirm(
        `Are you sure you want to invite ${name} to join ${userFamily.name}?`
      )
    ) {
      return;
    }

    axios
      .post(`/api/family/${userFamily.id}/requestJoin`, {
        targetUserId: profileUserId,
      })
      .then(() => {
        siteInfo.showAlert("Family join request sent!", "success");
      })
      .catch(errorAlert);
  }

  function onReportClick() {
    setReportDialogOpen(true);
  }

  function onNameClick(event) {
    if (canViewNameHistory) {
      setNameHistoryAnchor(event.currentTarget);
      loadNameHistory();
    }
  }

  function onNameHistoryClose() {
    setNameHistoryAnchor(null);
    setNameHistory([]);
  }

  function loadNameHistory() {
    if (!profileUserId || nameHistoryLoading) return;

    setNameHistoryLoading(true);
    axios
      .get(`/api/user/${profileUserId}/nameHistory`)
      .then((res) => {
        setNameHistory(res.data);
        setNameHistoryLoading(false);
      })
      .catch((e) => {
        errorAlert(e);
        setNameHistoryLoading(false);
        setNameHistoryAnchor(null);
      });
  }

  function onBioClick() {
    setEditingBio(isSelf);
    setOldBio(bio);
  }

  function onEditBio(e) {
    axios
      .post(`/api/user/bio`, { bio: bio })
      .then(() => {
        setEditingBio(false);
        setBio(filterProfanity(bio, user.settings, "\\*"));
      })
      .catch(errorAlert);
  }

  function onCancelEditBio(e) {
    e.stopPropagation();
    setEditingBio(false);
    setBio(oldBio);
  }

  function onAcceptFriend(_userId) {
    axios
      .post("/api/user/friend", { user: _userId })
      .then((res) => {
        var newFriendRequests = friendRequests
          .slice()
          .filter((u) => u.id !== _userId);
        setFriendRequests(newFriendRequests);
        siteInfo.showAlert(res.data, "success");
      })
      .catch(errorAlert);
  }

  function onRejectFriend(_userId) {
    axios
      .post("/api/user/friend/reject", { user: _userId })
      .then((res) => {
        var newFriendRequests = friendRequests
          .slice()
          .filter((u) => u.id !== _userId);
        setFriendRequests(newFriendRequests);
        siteInfo.showAlert(res.data, "success");
      })
      .catch(errorAlert);
  }

  function onPokeClick() {
    axios
      .post("/api/user/poke", { targetId: userId })
      .then((res) => {
        setPokeStatus({ status: "pending_sent" });
        siteInfo.showAlert(res.data, "success");
      })
      .catch((e) => {
        siteInfo.showAlert(e.response?.data || "Error sending poke");
      });
  }

  function onPokeBackClick(fromUserId) {
    axios
      .post("/api/user/poke/back", { targetId: fromUserId })
      .then((res) => {
        setIncomingPokes((prev) =>
          prev.filter((p) => p.from.id !== fromUserId)
        );
        siteInfo.showAlert(res.data, "success");
      })
      .catch((e) => {
        siteInfo.showAlert(e.response?.data || "Error poking back");
      });
  }

  function onPokeDismissClick(fromUserId) {
    if (
      !window.confirm(
        "Dismiss this poke? They won't be able to poke you again for 30 days."
      )
    )
      return;
    axios
      .post("/api/user/poke/dismiss", { targetId: fromUserId })
      .then((res) => {
        setIncomingPokes((prev) =>
          prev.filter((p) => p.from.id !== fromUserId)
        );
        siteInfo.showAlert(res.data, "success");
      })
      .catch((e) => {
        siteInfo.showAlert(e.response?.data || "Error dismissing poke");
      });
  }

  function loadFriends(id, filterArg = "", pageToSet) {
    if (!id) return;
    const query = filterArg ? `?${filterArg}` : "";

    axios
      .get(`/api/user/${id}/friends${query}`)
      .then((res) => {
        if (res.data.length || pageToSet === 1) {
          setFriends(res.data);
          if (pageToSet != null) {
            setFriendsPage(pageToSet);
          }
        }
      })
      .catch(errorAlert);
  }

  function loadUserFamily() {
    axios
      .get("/api/family/user/family")
      .then((res) => {
        if (res.data.family && res.data.family.isLeader) {
          setUserFamily(res.data.family);
        }
      })
      .catch(() => {
        // Ignore errors
      });
  }

  function loadRecentGames(id, pageToLoad = 1) {
    if (!id) return;
    setRecentGamesLoading(true);

    axios
      .get(`/api/user/${id}/games`, {
        params: {
          page: pageToLoad,
        },
      })
      .then((res) => {
        setRecentGames(res.data.games || []);
        if (res.data.pages != null) {
          setRecentGamesMaxPage(res.data.pages || 1);
        }
        if (res.data.page != null) {
          setRecentGamesPage(res.data.page || pageToLoad);
        } else {
          setRecentGamesPage(pageToLoad);
        }
      })
      .catch(errorAlert)
      .finally(() => {
        setRecentGamesLoading(false);
      });
  }

  function loadSetups(id, pageToLoad = 1) {
    if (!id) return;
    setSetupsLoading(true);

    axios
      .get(`/api/user/${id}/setups`, {
        params: {
          page: pageToLoad,
        },
      })
      .then((res) => {
        setCreatedSetups(res.data.setups || []);
        if (res.data.pages != null) {
          setSetupsMaxPage(res.data.pages || 1);
        }
        if (res.data.page != null) {
          setSetupsPage(res.data.page || pageToLoad);
        } else {
          setSetupsPage(pageToLoad);
        }
      })
      .catch(errorAlert)
      .finally(() => {
        setSetupsLoading(false);
      });
  }

  function onFriendsPageNav(page) {
    var filterArg = getPageNavFilterArg(
      page,
      friendsPage,
      friends,
      "lastActive"
    );

    if (filterArg == null) return;

    loadFriends(profileUserId, filterArg, page);
  }

  function onRecentGamesPageNav(page) {
    if (page === recentGamesPage) return;
    if (!profileUserId) return;

    const maxPage = recentGamesMaxPage || 1;
    const targetPage = Math.min(Math.max(page, 1), maxPage);

    loadRecentGames(profileUserId, targetPage);
  }

  function onSetupsPageNav(page) {
    if (page === setupsPage) return;
    if (!profileUserId) return;

    const maxPage = setupsMaxPage || 1;
    const targetPage = Math.min(Math.max(page, 1), maxPage);

    loadSetups(profileUserId, targetPage);
  }

  const panelStyle = {
    position: "relative",
    zIndex: 1,
  };
  const headingStyle = {};
  // Body text that sits directly on the panel rather than on a Paper surface.
  // MUI's text.primary/text.secondary are resolved against the theme background,
  // not against a custom profile backgroundColor, so text drawn straight onto the
  // panel needs the same treatment the headings already get.
  const panelTextStyle = {};
  const bannerStyle = {};

  if (settings.backgroundColor) {
    panelStyle.backgroundColor = settings.backgroundColor;

    // ensure good color contrast for headings
    if (colorContrast(settings.backgroundColor, "#000") > 7) {
      headingStyle.color = "#000";
    } else {
      headingStyle.color = "#fff";
    }
    panelTextStyle.color = headingStyle.color;
  }

  // Change the surface paint only: opacity on the panel element would also fade
  // its text, images and controls. Older profiles keep their existing solid look.
  const savedPanelOpacity = Number(settings.profilePanelOpacity ?? 100);
  const panelOpacity =
    [100, 90, 75, 50, 25, 0].includes(savedPanelOpacity)
      ? savedPanelOpacity
      : 100;
  // The existing contrast choice uses the solid base color. An arbitrary
  // background image cannot be reliably contrast-corrected after blending;
  // Settings warns about readability and offers the unchanged solid setting.
  const transparentPanels = panelOpacity < 100;
  const profileStyle = transparentPanels
    ? {
        "--profile-panel-opacity": `${panelOpacity}%`,
        "--profile-panel-background":
          settings.backgroundColor || "var(--scheme-color-sec)",
        "--profile-panel-text": headingStyle.color || "var(--scheme-color-text)",
      }
    : undefined;
  if (transparentPanels) {
    panelStyle.backgroundColor =
      "color-mix(in srgb, var(--profile-panel-background) var(--profile-panel-opacity), transparent)";
  }

  const bannerExtSafe = ["webp", "gif", "png", "jpg", "jpeg"].includes(bannerExt)
    ? bannerExt
    : "webp";
  const bannerUrl = banner
    ? `/uploads/${profileUserId}_banner.${bannerExtSafe}?t=${siteInfo.cacheVal}`
    : null;

  // Prefer <img> for all banners so GIF/animated WebP play reliably
  if (settings.bannerFormat === "stretch") {
    bannerStyle.backgroundSize = "100% 100%";
  } else {
    bannerStyle.backgroundSize = "contain";
  }
  bannerStyle.position = "relative";
  bannerStyle.overflow = "hidden";

  var ratings = [];
  var totalGames = 0;
  var hasAnyStats = false;

  const ratedGames = skillRating?.gamesPlayed ?? 0;
  const ratedGamesRequired =
    skillRating?.required ?? ratingHistory.minRatedGames ?? MIN_RATED_GAMES;
  const historyGamesPlayed =
    skillRating?.gamesPlayed ?? ratingHistory.current?.gamesPlayed;
  const hasRatingHistory =
    !settings.hideStatistics && ratingHistory.points.length >= 2;
  const isInactiveDecayed =
    Number.isFinite(skillRating?.lastRatedAt) &&
    Date.now() - skillRating.lastRatedAt > INACTIVITY_DECAY_MS;
  const rankingScore =
    skillRating?.conservativeRank != null
      ? Number(skillRating.conservativeRank).toFixed(2)
      : getConservativeRank(skillRating?.mu, skillRating?.sigma);

  if (stats && stats["Mafia"] && stats["Mafia"].all) {
    hasAnyStats = getTotalGames(stats["Mafia"].all) >= RequiredTotalForStats;
    var mafiaStats =
      statsBucket === "ranked"
        ? stats["Mafia"].all
        : statsBucket === "unranked"
          ? stats["Mafia"].unranked || {}
          : mergeStatsBuckets(stats["Mafia"].all, stats["Mafia"].unranked);
    totalGames = getTotalGames(mafiaStats);

    ratings = Object.keys(RatingThresholds).map((statName) => {
      var stat = mafiaStats[statName];

      if (RatingThresholds[statName] == null) return <></>;
      else if (totalGames < RequiredTotalForStats) stat = "-";
      else if (statName === "wins")
        stat = `${Math.round((getWins(mafiaStats) / totalGames) * 100)}%`;
      else if (statName === "abandons")
        stat = `${Math.round((getAbandons(mafiaStats) / totalGames) * 100)}%`;
      else if (statName === "losses")
        stat = `${Math.round((getLosses(mafiaStats) / totalGames) * 100)}%`;

      return (
        <div className="rating" key={statName}>
          <div className="name">{capitalize(statName)}</div>
          <div className="score">{stat}</div>
        </div>
      );
    });
  }

  const recentGamesRows = recentGames.map((game, index) => {
    return (
      <div key={game.id} style={{ display: "flex", alignItems: "center" }}>
        <div style={{ width: "20px", textAlign: "center", flexShrink: 0 }}>
          {game.won === true && (
            <i
              className="fas fa-check"
              style={{ color: "#4caf50", fontSize: "14px" }}
              title="Win"
            />
          )}
          {game.won === false && (
            <i
              className="fas fa-times"
              style={{ color: "#f44336", fontSize: "14px" }}
              title="Loss"
            />
          )}
        </div>
        <div style={{ flex: 1, minWidth: 0 }}>
          <GameRow
            game={game}
            type={game.status || "Finished"}
            odd={index % 2 === 1}
            small
          />
        </div>
      </div>
    );
  });

  const archivedGamesRows = archivedGames.map((game) => {
    return (
      <div className="archived-game" key={game.id}>
        {showDeleteArchivedGame && (
          <div className="btns-wrapper">
            <i
              className="fas fa-trash"
              onClick={onUnarchiveGame(game.id, game.description)}
            />
          </div>
        )}
        <GameRow game={game} type={game.status || "Finished"} small />
      </div>
    );
  });

  const createdSetupRows = createdSetups.map((setup) => (
    <Setup setup={setup} key={setup.id} />
  ));

  const friendRequestRows = friendRequests.map((user) => (
    <div className="friend-request" key={user.id}>
      <NameWithAvatar
        id={user.id}
        name={user.name}
        guest={user.guest === true}
        avatar={user.avatar}
        vanityUrl={user.vanityUrl}
      />
      <div className="btns">
        <i className="fas fa-check" onClick={() => onAcceptFriend(user.id)} />
        <i className="fas fa-times" onClick={() => onRejectFriend(user.id)} />
      </div>
    </div>
  ));

  const friendRows = friends.map((friend) => (
    <div className="friend" key={friend.id}>
      <div className="friend-avatar">
        <NameWithAvatar
          id={friend.id}
          name={friend.name}
          guest={friend.guest === true}
          avatar={friend.avatar}
          vanityUrl={friend.vanityUrl}
        />
        {showDelete && (
          <div className="btns-wrapper">
            <i className="fas fa-trash" onClick={onDeleteFriend(friend.id)} />
          </div>
        )}
      </div>
      <div className="last-active">
        <Time minSec millisec={Date.now() - friend.lastActive} suffix=" ago" />
      </div>
    </div>
  ));

  const profileProblem =
    profileProblemState && profileProblemState.userId === userId
      ? profileProblemState.kind
      : null;

  if (user.loaded && !user.loggedIn && !userId) {
    return (
      <SignInRequired
        title="Log in to view your profile"
        message="Your profile shows your games, stats, friends, and settings. Log in to open yours."
      />
    );
  }

  if (user.loaded && user.loggedIn && !userId) {
    // Use vanity URL if available, otherwise use user ID
    const profilePath = user.vanityUrl
      ? `/user/${user.vanityUrl}`
      : `/user/${user.id}`;
    return <Navigate to={profilePath} replace />;
  }

  if (profileProblem === "not-found") {
    return (
      <StatusPage
        icon="user"
        title="User not found"
        message={`We couldn't find a user named “${userId}”. The account may have been deleted, or the link may be wrong.`}
        actions={
          <Button component={Link} to="/play">
            Browse lobbies
          </Button>
        }
      />
    );
  }

  if (profileProblem === "retry") {
    return (
      <StatusPage
        icon="exclamation-triangle"
        title="Couldn't load this profile"
        message="Something went wrong while loading this profile. Check your connection and try again."
        actions={
          <>
            <Button onClick={refetchProfile}>Retry</Button>
            <Button component={Link} to="/play" variant="outlined">
              Browse lobbies
            </Button>
          </>
        }
      />
    );
  }

  if (!profileLoaded || !user.loaded) return <ProfileSkeleton />;

  const handleOpenTrade = () => {
    setTradeModalOpen(true);
  };

  const buttonsBox = (
    <Grid
      item
      xs={12}
      sx={{
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <Stack direction="column" spacing={0.5} sx={{ alignItems: "center" }}>
        <Stack direction="row" className="options">
          {!isSelf && user.loggedIn && (
            <>
              <IconButton aria-label="friend user" onClick={onFriendUserClick}>
                <i
                  className={`fas fa-user-plus ${isFriend || isFriendRequested ? "sel" : ""}`}
                />
              </IconButton>
              {userFamily &&
                userFamily.isLeader &&
                userFamily.memberCount < (userFamily.memberLimit || 20) && (
                  <IconButton
                    aria-label="request to join family"
                    title={`Invite to ${userFamily.name}`}
                    onClick={onFamilyJoinRequestClick}
                  >
                    <i className="fas fa-users" />
                  </IconButton>
                )}
              <LoveIcon
                isLove={isLove}
                userId={user.id}
                isMarried={isMarried}
                love={love}
                currentUserLove={currentUserLove}
                onClick={onLoveUserClick}
              />
              <MarriedIcon
                isLove={isLove}
                saved={saved}
                userId={user.id}
                love={love}
                isMarried={isMarried}
                onClick={onMarryUserClick}
              />
              <IconButton
                aria-label="block user"
                onClick={onBlockUserClick}
                title="Block user"
                sx={{ cursor: "pointer", touchAction: "manipulation" }}
              >
                <i className={`fas fa-ban ${isBlocked ? "sel" : ""}`} />
              </IconButton>
              <IconButton
                size="small"
                onClick={onReportClick}
                sx={{ cursor: "pointer", touchAction: "manipulation" }}
              >
                <i className="fas fa-flag" />
              </IconButton>
              {reportDialogOpen && (
                <Suspense fallback={null}>
                  <ReportDialog
                    open={reportDialogOpen}
                    onClose={() => setReportDialogOpen(false)}
                    prefilledArgs={{ userId: profileUserId, userName: name }}
                  />
                </Suspense>
              )}
              {isFriend && !pokesDisabled && !user.settings?.disablePokes && (
                <>
                  {pokeStatus.status === "none" && (
                    <IconButton
                      aria-label="poke user"
                      title="Poke"
                      onClick={onPokeClick}
                    >
                      <i className="fas fa-hand-pointer btn-poke" />
                    </IconButton>
                  )}
                  {pokeStatus.status === "pending_sent" && (
                    <IconButton
                      aria-label="poke sent"
                      title="You already poked this person."
                      disabled
                    >
                      <i className="fas fa-hand-pointer btn-poke disabled" />
                    </IconButton>
                  )}
                  {pokeStatus.status === "pending_received" && (
                    <IconButton
                      aria-label="poke back"
                      title={`Poke back${pokeStatus.count > 1 ? ` (streak: ${pokeStatus.count})` : ""}`}
                      onClick={() => onPokeBackClick(userId)}
                    >
                      <i className="fas fa-hand-pointer btn-poke sel" />
                    </IconButton>
                  )}
                  {pokeStatus.status === "cooldown" && (
                    <IconButton
                      aria-label="poke cooldown"
                      title="You cannot poke this person yet."
                      disabled
                    >
                      <i className="fas fa-hand-pointer btn-poke disabled" />
                    </IconButton>
                  )}
                </>
              )}
            </>
          )}
        </Stack>
        <AdminVisuals profileUserId={profileUserId} />
      </Stack>
    </Grid>
  );

  const badges = groups
    .filter((g) => g.badge)
    .sort((a, b) => a.rank - b.rank)
    .map((g) => (
      <Badge
        icon={g.badge}
        color={g.badgeColor || "black"}
        name={g.name}
        key={g.name}
      />
    ));

  const trophyCase = (
    <TrophyCase
      trophies={trophies}
      panelStyle={panelStyle}
      headingStyle={headingStyle}
    />
  );

  const avatarUpliftPx = !banner ? 0 : isPhoneDevice ? 38 : 58;
  const avatarPaddingPx = !banner
    ? isPhoneDevice
      ? 60
      : 100
    : isPhoneDevice
    ? 22
    : 50;

  const nameBox = (
    <Grid item xs={12} md={6} className="avi-name">
      <Box
        sx={{
          display: "flex",
          position: "relative",
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        <Box
          sx={{
            position: "absolute",
            top: `-${avatarUpliftPx}px`,
          }}
        >
          {!bustCache && (
            <Avatar
              mediumlarge={isPhoneDevice}
              large={!isPhoneDevice}
              id={profileUserId}
              hasImage={avatar}
              bustCache={bustCache}
              name={name}
              edit={isSelf}
              onUpload={onFileUpload}
              onRemove={isSelf && avatar ? onAvatarRemove : undefined}
              border={`4px var(--scheme-color) solid`}
              isSquare={settings.avatarShape === "square"}
              onlineStatus={status}
              lastActive={lastActive}
              inGame={inGame}
              keepAnimation={!!user.itemsOwned?.animatedAvatar}
            />
          )}
        </Box>
        <Stack
          direction="column"
          spacing={0.5}
          sx={{
            alignItems: "center",
            justifyContent: "center",
            mt: `${avatarPaddingPx}px`,
            p: 1,
            width: "100%",
          }}
        >
          <Stack
            direction="row"
            spacing={1}
            sx={{
              alignItems: "center",
              justifyContent: "center",
              width: "100%",
            }}
          >
            {badges}
            <Typography
              variant="h2"
              onClick={canViewNameHistory ? onNameClick : undefined}
              sx={{
                flexShrink: "2",
                fontWeight: "600",
                cursor: canViewNameHistory ? "pointer" : "default",
                "&:hover": canViewNameHistory
                  ? {
                      textDecoration: "underline",
                      opacity: 0.8,
                    }
                  : {},
              }}
            >
              {name}
              {profileGuest && <GuestLeaf />}
            </Typography>
            {pronouns && (
              <Typography
                variant="caption"
                sx={{
                  flexShrink: "1",
                  filter: "opacity(.75)",
                  minWidth: "40px",
                  wordBreak: pronouns.includes("/") ? "normal" : "break-word",
                }}
              >
                ({pronouns})
              </Typography>
            )}
          </Stack>
          {joined && (
            <Typography
              variant="caption"
              sx={{
                filter: "opacity(.75)",
                fontSize: "0.75rem",
              }}
            >
              Joined {new Date(joined).toLocaleDateString()}
            </Typography>
          )}
        </Stack>
      </Box>
    </Grid>
  );

  const inLoveBox = (
    <Grid item xs={12} md={3}>
      {love.id != null && (isLove || isMarried) && (
        <Link
          className={`name-with-avatar`}
          to={`/user/${love.id}`}
          target={""}
          style={{ height: "100%" }}
        >
          <Stack
            direction="row"
            sx={{
              width: "100%",
              position: "relative",
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <Stack
              direction={isPhoneDevice ? "row" : "column"}
              spacing={isPhoneDevice ? 1 : 0}
              sx={{
                mb: 1,
                height: "100%",
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <Typography variant="italicRelation">
                {getLoveTitle(love.type)}
              </Typography>
              <Avatar hasImage={love.avatar} id={love.id} name={love.name} mediumlarge={!isPhoneDevice} />
              <Typography>{love.name}</Typography>
            </Stack>
          </Stack>
        </Link>
      )}
    </Grid>
  );

  const familyBox = (
    <Grid item xs={12} md={3}>
      {profileFamily && (
        <Link
          className={`name-with-avatar`}
          to={`/user/family/${profileFamily.id}`}
          target={""}
          style={{ height: "100%" }}
        >
          <Stack
            direction="row"
            sx={{
              width: "100%",
              position: "relative",
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <Stack
              direction={isPhoneDevice ? "row" : "column"}
              spacing={isPhoneDevice ? 1 : 0}
              sx={{
                mb: 1,
                height: "100%",
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <Typography variant="italicRelation">Member of</Typography>
              {profileFamily.avatar && (
                <FamilyAvatarImage
                  id={profileFamily.id}
                  size={isPhoneDevice ? 40 : 60}
                  cacheVal={siteInfo.cacheVal}
                />
              )}
              <Typography>{profileFamily.name}</Typography>
            </Stack>
          </Stack>
        </Link>
      )}
    </Grid>
  );

  const aviGridItems = isPhoneDevice ? (
    <>
      {nameBox}
      {inLoveBox}
      {familyBox}
      {buttonsBox}
    </>
  ) : (
    <>
      {familyBox}
      {nameBox}
      {inLoveBox}
      {buttonsBox}
    </>
  );

  const bannerUpload = (
    <>
      {isSelf && (
        <div className="edit banner-edit-overlay">
          <BannerUpload
            className="banner-edit-action"
            name="banner"
            onClick={onEditBanner}
            onFileUpload={onFileUpload}
            keepAnimation={!!user.itemsOwned?.animatedBanner}
          >
            <i
              className="far fa-file-image"
              title={
                user.itemsOwned?.animatedBanner
                  ? "Upload / crop banner (GIF/WebP can keep animation)"
                  : "Upload / crop banner"
              }
            />
          </BannerUpload>
          {banner && (
            <button
              type="button"
              className="banner-edit-action banner-remove"
              title="Remove banner"
              aria-label="Remove banner"
              onClick={onClearBanner}
            >
              <i className="fas fa-trash" />
            </button>
          )}
        </div>
      )}
    </>
  );

  return (
    <>
      <TradeDialog
        open={tradeModalOpen}
        onClose={() => setTradeModalOpen(false)}
        stock={stockInfo ? {
          targetType: "player",
          id: profileUserId,
          name: name,
          avatar: avatar,
          shareSupply: stockInfo.shareSupply,
          sharesOwned: stockInfo.sharesOwned
        } : null}
        onSuccess={refetchProfile}
      />
      {stats && (
        <StatsModal
          stats={stats}
          statsBucket={statsBucket}
          show={showStatsModal}
          setShow={setShowStatsModal}
        />
      )}
      {canUseProfileModCommands && (
        <ProfileModerationDrawer userId={profileUserId} />
      )}
      <Grid
        container
        rowSpacing={1}
        columnSpacing={1}
        className={`profile${transparentPanels ? " profile--transparent-panels" : ""}`}
        style={profileStyle}
      >
        <Grid item xs={12}>
          <Stack
            direction="row"
            sx={{
              justifyContent: "center",
            }}
          >
            {/* 900px max banner size + 16px padding on box-panel + 8px padding on content = 924px */}
            <div
              className="box-panel"
              style={{ ...panelStyle, width: "100%", maxWidth: "924px" }}
            >
              <div className="content" style={{ gap: "8px" }}>
                {banner && (
                  <div className="banner" style={bannerStyle}>
                    <img
                      className="banner-media"
                      src={bannerUrl}
                      alt=""
                      style={{
                        width: "100%",
                        height: "100%",
                        objectFit:
                          settings.bannerFormat === "stretch"
                            ? "fill"
                            : "contain",
                        display: "block",
                        position: "absolute",
                        inset: 0,
                      }}
                    />
                    {bannerUpload}
                  </div>
                )}
                {!banner && (
                  <Box
                    className="banner no-banner"
                    sx={{ width: "100%", height: "24px !important" }}
                  >
                    {bannerUpload}
                  </Box>
                )}
                <Grid container>{aviGridItems}</Grid>
              </div>
            </div>
          </Stack>
        </Grid>
        <Grid item xs={12} md={8}>
          <Stack direction="column" spacing={1}>
            <div className="box-panel" style={panelStyle}>
              <div
                className={`bio${isSelf && !editingBio ? " edit" : ""}`}
                onClick={onBioClick}
              >
                {!editingBio && (
                  <div className="md-content">
                    <CustomMarkdown>{bio}</CustomMarkdown>
                  </div>
                )}
                {editingBio && (
                  <>
                    <TextEditor value={bio} onChange={setBio} />
                    <Stack direction="row" spacing={1} sx={{ mt: 1.25 }}>
                      <Button variant="contained" onClick={onEditBio}>
                        Submit
                      </Button>
                      <Button variant="text" onClick={onCancelEditBio}>
                        Cancel
                      </Button>
                    </Stack>
                  </>
                )}
              </div>
            </div>
            <Scrapbook
              stamps={stamps}
              hiddenStamps={hiddenStamps}
              isSelf={isSelf}
              lockedCountsByRoleKey={lockedCountsByRoleKey}
              onTradeAction={refetchProfile}
              profileUserId={profileUserId}
              profileUserName={name}
              panelStyle={panelStyle}
              headingStyle={headingStyle}
            />
            {!isPhoneDevice && (
              <Box
                sx={{
                  mt: "16px !important",
                  px: 2,
                }}
              >
                <Comments fullWidth location={profileUserId} guestCannotPost />
              </Box>
            )}
          </Stack>
        </Grid>
        <Grid item xs={12} md={4}>
          <Stack direction="column" spacing={1}>
            {mediaUrl && (
              <div className="box-panel" style={panelStyle}>
                <MediaEmbed
                  key={`${profileUserId}:${mediaUrl}`}
                  mediaUrl={mediaUrl}
                  autoplay={autoplay}
                  collapsible
                  collapsed={collapseMedia}
                ></MediaEmbed>
              </div>
            )}
            <div className="box-panel" style={panelStyle}>
              <div className="content trophies-content">
                {karmaInfo && (
                  <div className="karma-vote-wrap">
                    <KarmaVoteWidget
                      item={karmaInfo}
                      setItem={setKarmaInfo}
                      userId={profileUserId}
                    />
                  </div>
                )}
                <ProfileTrophies
                  kudos={kudos}
                  karmaInfo={karmaInfo}
                  points={points}
                  pointsNegative={pointsNegative}
                  championshipPoints={championshipPoints}
                />
              </div>
            </div>
            {(isSelf || user.perms.seeModPanel) && (
              <RapSheet userId={profileUserId} />
            )}
            {trophyCase}
            {stockInfo && (
              <div className="box-panel" style={panelStyle}>
                <Typography variant="h3" sx={headingStyle}>
                  Stock & Equity
                </Typography>
                <div className="content" style={{ display: "flex", flexDirection: "column", gap: "12px", padding: "16px" }}>
                  <Stack direction="row" justifyContent="space-between" alignItems="center">
                    <Box>
                      <Typography variant="caption" color="text.secondary" display="block">
                        Current Price
                      </Typography>
                      <Typography variant="h4" sx={{ fontWeight: "bold", color: goldColor, display: "flex", alignItems: "center", gap: 0.5 }}>
                        {stockInfo.buyPrice.toFixed(2)} <CoinIcon size={24} />
                      </Typography>
                    </Box>
                    <Box>
                      <Sparkline history={stockInfo.priceHistory} />
                    </Box>
                  </Stack>
                  <Box sx={{ borderTop: "1px solid rgba(255, 255, 255, 0.08)", mt: -0.5, mb: -1 }} />
                  <Grid container spacing={2}>
                    <Grid item xs={6}>
                      <Typography variant="caption" color="text.secondary" display="block">
                        Total Supply
                      </Typography>
                      <Typography variant="body2" sx={{ fontWeight: "bold" }}>
                        {stockInfo.shareSupply} Shares
                      </Typography>
                    </Grid>
                    <Grid item xs={6}>
                      <Typography variant="caption" color="text.secondary" display="block">
                        Market Cap
                      </Typography>
                      <Typography variant="body2" sx={{ fontWeight: "bold", color: goldColor, display: "flex", alignItems: "center", gap: 0.5 }}>
                        {stockInfo.marketCap.toFixed(2)} <CoinIcon size={14} />
                      </Typography>
                    </Grid>
                    <Grid item xs={6}>
                      <Typography variant="caption" color="text.secondary" display="block">
                        Your Holdings
                      </Typography>
                      <Typography variant="body2" sx={{ fontWeight: "bold", color: stockInfo.sharesOwned > 0 ? "success.main" : "text.secondary" }}>
                        {stockInfo.sharesOwned} Shares
                      </Typography>
                    </Grid>
                    <Grid item xs={6}>
                      <Typography variant="caption" color="text.secondary" display="block">
                        Dividends Paid
                      </Typography>
                      <Typography variant="body2" sx={{ fontWeight: "bold", color: goldColor, display: "flex", alignItems: "center", gap: 0.5 }}>
                        {(stockInfo.dividendsPaidOut || 0).toFixed(2)} <CoinIcon size={14} />
                      </Typography>
                    </Grid>
                  </Grid>

                  {user.loggedIn && (
                    <Button
                      variant="contained"
                      color="primary"
                      fullWidth
                      onClick={handleOpenTrade}
                      sx={{ mt: 1, fontWeight: "bold" }}
                      startIcon={<i className="fas fa-chart-line" />}
                    >
                      Trade Shares
                    </Button>
                  )}
                </div>
              </div>
            )}
            {hasAnyStats &&
              !settings.hideStatistics && (
                <div className="box-panel ratings" style={panelStyle}>
                  <Typography variant="h3" sx={headingStyle}>
                    Mafia Ratings
                    <Typography component="span" variant="body2" sx={{ opacity: 0.5, ml: 1 }}>
                      {profileTotalGames.toLocaleString()} total games
                      {totalGames !== profileTotalGames ? (
                        <>
                          {" "}
                          · {totalGames} in this view
                        </>
                      ) : null}
                    </Typography>
                  </Typography>
                  <ToggleButtonGroup
                    size="small"
                    exclusive
                    value={statsBucket}
                    onChange={(e, v) => v && setStatsBucket(v)}
                    sx={{
                      mb: 1,
                      display: "flex",
                      justifyContent: "center",
                      "& .MuiToggleButton-root": {
                        px: 1.5,
                        py: 0.25,
                        fontSize: "0.7rem",
                        textTransform: "none",
                        border: "1px solid",
                        borderColor: "divider",
                        // Match the panel heading on custom profile backgrounds
                        // (MUI text.* colors are resolved against the theme, not
                        // the user's panel color).
                        color: panelTextStyle.color || "text.secondary",
                      },
                      "& .MuiToggleButton-root:hover": {
                        color: panelTextStyle.color || "text.primary",
                      },
                      "& .MuiToggleButton-root.Mui-selected": {
                        backgroundColor: "action.selected",
                        color: panelTextStyle.color || "text.primary",
                      },
                      "& .MuiToggleButton-root.Mui-selected:hover": {
                        backgroundColor: "action.selected",
                        color: panelTextStyle.color || "text.primary",
                      },
                    }}
                  >
                    <ToggleButton value="ranked">Ranked + Comp</ToggleButton>
                    <ToggleButton value="unranked">Unranked</ToggleButton>
                    <ToggleButton value="combined">All Games</ToggleButton>
                  </ToggleButtonGroup>
                  {totalGames < RequiredTotalForStats ? (
                    <Typography
                      variant="body2"
                      sx={{ textAlign: "center", opacity: 0.5, py: 2, ...panelTextStyle }}
                    >
                      No data yet.
                    </Typography>
                  ) : (
                    <>
                      <Stack spacing={2} sx={{ px: 1, py: 1 }}>
                        <Paper variant="outlined" sx={{ p: 2, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", borderRadius: 2, backgroundColor: "background.paper" }}>
                          <Typography variant="subtitle2" sx={{ fontWeight: 700, mb: 1, color: "text.secondary" }}>
                            Win/Loss Distribution
                          </Typography>
                          <Box sx={{ my: 1, display: "flex", justifyContent: "center" }}>
                            <Suspense fallback={null}>
                              <PieChart
                                wins={getWins(mafiaStats)}
                                losses={getLosses(mafiaStats)}
                                abandons={getAbandons(mafiaStats)}
                              />
                            </Suspense>
                          </Box>
                          <Typography variant="body2" sx={{ mt: 1, fontWeight: "bold" }}>
                            Wins: {Math.round((getWins(mafiaStats) / totalGames) * 100)}% ({getWins(mafiaStats)}W / {getLosses(mafiaStats)}L)
                          </Typography>
                        </Paper>

                        {statsBucket === "ranked" && skillRating?.tier ? (
                          <Paper
                            variant="outlined"
                            sx={{
                              p: 1.5,
                              display: "flex",
                              alignItems: "center",
                              gap: 1,
                              backgroundColor: "background.paper",
                              borderColor: "divider",
                              borderRadius: 2
                            }}
                          >
                            {TIER_ICONS[skillRating.tier] && (
                              <Box sx={{ display: "flex", alignItems: "center", justifyContent: "center" }}>
                                <img
                                  src={TIER_ICONS[skillRating.tier]}
                                  alt={skillRating.tier}
                                  style={{ width: 80, height: 80, objectFit: "contain", imageRendering: "pixelated" }}
                                />
                              </Box>
                            )}
                            <Stack spacing={0.5} sx={{ width: "100%" }}>
                              <Stack direction="row" alignItems="center" spacing={1}>
                                <Typography variant="h5" sx={{ fontWeight: 800, color: "text.primary" }}>
                                  {skillRating.tier}
                                </Typography>
                                {skillRating.rank && (
                                  <Paper
                                    sx={{
                                      px: 1,
                                      py: 0.25,
                                      fontSize: "0.75rem",
                                      fontWeight: "bold",
                                      backgroundColor: "primary.main",
                                      color: "primary.contrastText",
                                      borderRadius: 1
                                    }}
                                  >
                                    Rank #{skillRating.rank}
                                  </Paper>
                                )}
                              </Stack>
                              
                              <Tooltip title="μ − 0.5σ">
                                <Typography variant="body2" color="text.primary" sx={{ fontWeight: 600 }}>
                                  Ranking Score:{" "}
                                  <span style={{ fontSize: "1.1rem", fontWeight: 800, color: goldColor }}>
                                    {rankingScore}
                                  </span>
                                </Typography>
                              </Tooltip>
                              <Typography variant="caption" color="text.secondary" sx={{ display: "block", lineHeight: 1.2 }}>
                                μ − 0.5σ
                                {isInactiveDecayed ? " · Rating decayed while inactive" : ""}
                              </Typography>
                              
                              <Divider sx={{ my: 0.5 }} />
                              
                              <Grid container spacing={1}>
                                <Grid item xs={6}>
                                  <Typography variant="caption" color="text.secondary" display="block">
                                    Rating (μ)
                                  </Typography>
                                  <Typography variant="body2" sx={{ fontWeight: "bold" }}>
                                    {parseFloat((skillRating.mu ?? 25).toFixed(2))}
                                  </Typography>
                                </Grid>
                                <Grid item xs={6}>
                                  <Typography variant="caption" color="text.secondary" display="block">
                                    Uncertainty (σ)
                                  </Typography>
                                  <Typography variant="body2" sx={{ fontWeight: "bold" }}>
                                    {parseFloat((skillRating.sigma ?? 8.33).toFixed(2))}
                                  </Typography>
                                </Grid>
                                <Grid item xs={12}>
                                  <Typography variant="caption" color="text.secondary" display="block">
                                    Rated Matches
                                  </Typography>
                                  <Typography variant="body2" sx={{ fontWeight: "bold" }}>
                                    {skillRating.gamesPlayed} games played
                                  </Typography>
                                </Grid>
                              </Grid>
                            </Stack>
                          </Paper>
                        ) : statsBucket === "ranked" ? (
                          <Paper variant="outlined" sx={{ p: 2, display: "flex", justifyContent: "center", alignItems: "center", borderRadius: 2, backgroundColor: "background.paper" }}>
                            <Typography variant="body2" color="text.secondary" sx={{ fontStyle: "italic", textAlign: "center", p: 1 }}>
                              {/* Counts rated games from the rating system itself, not the
                                  profile's total game count -- the two differ, and for players
                                  from before the rating system they differ by thousands. */}
                              {ratedGames > 0
                                ? `Not enough rated games played (${ratedGames}/${ratedGamesRequired}). Play at least ${ratedGamesRequired} ranked or competitive games to establish a skill rating.`
                                : `No rated games played yet. Play at least ${ratedGamesRequired} ranked or competitive games to establish a skill rating.`
                              }
                            </Typography>
                          </Paper>
                        ) : null}

                        {statsBucket === "ranked" && hasRatingHistory && (
                          <SkillRatingHistoryCard
                            points={ratingHistory.points}
                            current={ratingHistory.current}
                            gamesPlayed={historyGamesPlayed}
                            ratedGamesRequired={ratedGamesRequired}
                          />
                        )}
                      </Stack>

                      <Box sx={{ mt: 2, display: "flex", justifyContent: "center" }}>
                        <Button
                          variant="text"
                          size="small"
                          onClick={() => setRatingsTab(ratingsTab === "query" ? "wins" : "query")}
                          startIcon={<i className={ratingsTab === "query" ? "fas fa-chevron-up" : "fas fa-chevron-down"} />}
                          sx={{ textTransform: "none", fontWeight: 700 }}
                        >
                          {ratingsTab === "query" ? "Hide Detailed Stats Breakdown" : "Show Detailed Stats Breakdown"}
                        </Button>
                      </Box>

                      {ratingsTab === "query" && (
                        <Box sx={{ mt: 2, borderTop: "1px solid", borderColor: "divider", pt: 2 }}>
                          <StatsQueryView stats={stats} statsBucket={statsBucket} />
                        </Box>
                      )}
                    </>
                  )}
                  {totalGames < RequiredTotalForStats &&
                    statsBucket === "ranked" &&
                    hasRatingHistory && (
                      <Box sx={{ px: 1, py: 1 }}>
                        <SkillRatingHistoryCard
                          points={ratingHistory.points}
                          current={ratingHistory.current}
                          gamesPlayed={historyGamesPlayed}
                          ratedGamesRequired={ratedGamesRequired}
                        />
                      </Box>
                    )}
                </div>
              )}
            {!hasAnyStats && hasRatingHistory && (
              <div className="box-panel ratings" style={panelStyle}>
                <Typography variant="h3" sx={headingStyle}>
                  Skill Rating History
                </Typography>
                <Stack spacing={1} sx={{ px: 1, py: 1 }}>
                  <SkillRatingHistoryCard
                    points={ratingHistory.points}
                    current={ratingHistory.current}
                    gamesPlayed={historyGamesPlayed}
                    ratedGamesRequired={ratedGamesRequired}
                  />
                </Stack>
              </div>
            )}
            {isSelf && pendingConfirmationTrades.length > 0 && (
              <PendingTradeConfirmations
                trades={pendingConfirmationTrades}
                stamps={stamps}
                lockedCountsByRoleKey={lockedCountsByRoleKey}
                onAction={refetchProfile}
                panelStyle={panelStyle}
                headingStyle={headingStyle}
              />
            )}
            <div className="box-panel recent-games" style={panelStyle}>
              <Typography variant="h3" style={headingStyle}>
                Recent Games
              </Typography>
              <div className="content" style={{ padding: "0px" }}>
                {recentGamesMaxPage > 1 && (
                  <PageNav
                    inverted
                    page={recentGamesPage}
                    maxPage={recentGamesMaxPage}
                    onNav={onRecentGamesPageNav}
                  />
                )}
                {recentGamesLoading && (
                  <Typography
                    sx={{
                      p: 1,
                    }}
                  >
                    Loading...
                  </Typography>
                )}
                {recentGamesRows}
                {!recentGamesLoading && recentGames.length === 0 && (
                  <Typography
                    sx={{
                      p: 1,
                    }}
                  >
                    No games
                  </Typography>
                )}
                {recentGamesMaxPage > 1 && (
                  <PageNav
                    inverted
                    page={recentGamesPage}
                    maxPage={recentGamesMaxPage}
                    onNav={onRecentGamesPageNav}
                  />
                )}
              </div>
            </div>
            {friendRequests.length > 0 && (
              <div className="box-panel" style={panelStyle}>
                <Typography variant="h3" style={headingStyle}>
                  Friend Requests
                </Typography>
                <div className="content">{friendRequestRows}</div>
              </div>
            )}
            {incomingPokes.length > 0 && !user.settings?.disablePokes && (
              <div className="box-panel" style={panelStyle}>
                <Typography variant="h3" style={headingStyle}>
                  Pokes
                </Typography>
                <div className="content">
                  {incomingPokes.map((poke) => (
                    <div className="poke-item" key={poke.from.id}>
                      <div className="poke-name-wrapper">
                        <NameWithAvatar
                          id={poke.from.id}
                          name={poke.from.name}
                          avatar={poke.from.avatar}
                        />
                        {poke.count >= 1000000 ? (
                          <span className="poke-streak-badge trophy" title="1,000,000 pokes!">
                            <i className="fas fa-trophy" />
                          </span>
                        ) : poke.count > 1 ? (
                          <span className="poke-streak-badge">
                            {poke.count}
                          </span>
                        ) : null}
                      </div>
                      <i
                        className="fas fa-hand-pointer poke-back-btn"
                        title="Poke Back"
                        onClick={() => onPokeBackClick(poke.from.id)}
                      />
                      <i
                        className="fas fa-times poke-dismiss"
                        title="Dismiss"
                        onClick={() => onPokeDismissClick(poke.from.id)}
                      />
                    </div>
                  ))}
                </div>
              </div>
            )}
            <div className="box-panel" style={panelStyle}>
              <Typography variant="h3" style={headingStyle}>
                Friends
              </Typography>
              <div className="content">
                <PageNav inverted page={friendsPage} onNav={onFriendsPageNav} />
                {friendRows}
                {friends.length === 0 && (
                  <Typography
                    sx={{
                      p: 1,
                    }}
                  >
                    No friends yet
                  </Typography>
                )}
                <PageNav inverted page={friendsPage} onNav={onFriendsPageNav} />
              </div>
            </div>
            <div className="box-panel" style={panelStyle}>
              <Typography variant="h3" style={headingStyle}>
                Setups Created
              </Typography>
              <div className="content">
                {setupsMaxPage > 1 && (
                  <PageNav
                    inverted
                    page={setupsPage}
                    maxPage={setupsMaxPage}
                    onNav={onSetupsPageNav}
                  />
                )}
                {setupsLoading && (
                  <Typography
                    sx={{
                      p: 1,
                    }}
                  >
                    Loading...
                  </Typography>
                )}
                {createdSetupRows}
                {!setupsLoading && createdSetups.length === 0 && "No setups"}
                {setupsMaxPage > 1 && (
                  <PageNav
                    inverted
                    page={setupsPage}
                    maxPage={setupsMaxPage}
                    onNav={onSetupsPageNav}
                  />
                )}
              </div>
            </div>
            <AchievementPanel
              achievements={achievements}
              panelStyle={panelStyle}
              headingStyle={headingStyle}
            />
            <FavoritedRolesPanel
              favoriteRoles={favoriteRoles}
              panelStyle={panelStyle}
              headingStyle={headingStyle}
              siteInfo={siteInfo}
            />
            <RoleIconCreditsPanel
              roleIconCredits={roleIconCredits}
              panelStyle={panelStyle}
              headingStyle={headingStyle}
              siteInfo={siteInfo}
            />
            {archivedGamesRows.length !== 0 && (
              <div className="box-panel archived-games" style={panelStyle}>
                <Typography variant="h3" sx={headingStyle}>
                  Archived Games{" "}
                  {showDelete && (
                    <i
                      className="fas fa-edit"
                      onClick={onEditArchivedGamesClick()}
                    />
                  )}
                </Typography>
                <div className="content" style={{ padding: "0px" }}>
                  <Stack direction="column" spacing={0}>
                    {archivedGamesRows}
                  </Stack>
                </div>
              </div>
            )}
          </Stack>
        </Grid>
        {isPhoneDevice && (
          <Grid item xs={12} sx={{ mt: 1 }}>
            <Comments fullWidth location={profileUserId} guestCannotPost />
          </Grid>
        )}
      </Grid>
      <Popover
        open={Boolean(nameHistoryAnchor)}
        anchorEl={nameHistoryAnchor}
        onClose={onNameHistoryClose}
        anchorOrigin={{
          vertical: "bottom",
          horizontal: "left",
        }}
        transformOrigin={{
          vertical: "top",
          horizontal: "left",
        }}
      >
        <Box
          sx={{
            p: 2,
            minWidth: 300,
            maxWidth: 400,
            maxHeight: 400,
            overflow: "auto",
          }}
        >
          <Typography variant="h6" sx={{ mb: 1 }}>
            Name History
          </Typography>
          {nameHistoryLoading ? (
            <Typography variant="body2" color="textSecondary">
              Loading...
            </Typography>
          ) : nameHistory.length === 0 ? (
            <Typography variant="body2" color="textSecondary">
              No name history available.
            </Typography>
          ) : (
            <Stack spacing={1}>
              {nameHistory.map((entry, index) => (
                <Box key={index}>
                  <Typography
                    variant="body2"
                    sx={{
                      fontWeight: entry.isCurrent ? 600 : 400,
                      color: entry.isCurrent ? "primary.main" : "text.primary",
                    }}
                  >
                    {entry.name}
                    {entry.isCurrent && " (Current)"}
                  </Typography>
                  {entry.changedAt && (
                    <Typography variant="caption" color="textSecondary">
                      Changed: {new Date(entry.changedAt).toLocaleString()}
                    </Typography>
                  )}
                </Box>
              ))}
            </Stack>
          )}
        </Box>
      </Popover>
    </>
  );
}

export function KarmaVoteWidget(props) {
  const theme = useTheme();
  const item = props.item;
  const setItem = props.setItem;
  const userId = props.userId;

  const user = useContext(UserContext);
  const errorAlert = useErrorAlert();
  const widgetRef = useRef();

  function updateItemVoteCount(direction, newDirection) {
    var voteCount = item.voteCount;

    if (item.vote === 0) voteCount += direction;
    else if (item.vote === direction) voteCount += -1 * direction;
    else voteCount += 2 * direction;

    return update(item, {
      vote: {
        $set: newDirection,
      },
      voteCount: {
        $set: voteCount,
      },
    });
  }

  function onVote(direction) {
    if (!user.perms.vote) return;

    axios
      .post("/api/user/karma", {
        targetId: userId,
        direction,
      })
      .then((res) => {
        var newDirection = Number(res.data);
        var newItem = updateItemVoteCount(direction, newDirection);
        setItem(newItem);
      })
      .catch(errorAlert);
  }

  const canVote = Boolean(user.perms && user.perms.vote);
  const voteTitle = !user.loggedIn
    ? "Log in to vote on profiles."
    : canVote
      ? undefined
      : "You don't have permission to vote.";

  return (
    <Stack direction="column" spacing={1}>
      <IconButton
        className={`fas fa-arrow-up`}
        style={{
          fontSize: "16px",
          ...(item.vote === 1 ? { color: theme.palette.info.main } : {}),
        }}
        onClick={() => onVote(1)}
        disabled={!canVote}
        title={voteTitle}
        aria-label="Vote up"
      />
      <IconButton
        className={`fas fa-arrow-down`}
        style={{
          fontSize: "16px",
          ...(item.vote === -1 ? { color: theme.palette.info.main } : {}),
        }}
        onClick={() => onVote(-1)}
        disabled={!canVote}
        title={voteTitle}
        aria-label="Vote down"
      />
    </Stack>
  );
}

function StatsModal(props) {
  const [statsFilter, setStatsFilter] = useState("all");
  const [statsFilterQuery, setStatsFilterQuery] = useState("");

  const statsFilters = ["all", "bySetup", "byRole", "byAlignment"];
  const statsFilterNames = {
    all: "All",
    bySetup: "Setup",
    byRole: "Role",
    byAlignment: "Alignment",
  };
  const statsKeyNames = {
    totalGames: "Total Games",
    wins: "Wins",
    abandons: "Abandons",
  };

  var statsRowNames;
  const mafia = props.stats["Mafia"] || {};
  const bucket =
    props.statsBucket === "ranked"
      ? mafia.all || {}
      : props.statsBucket === "unranked"
        ? mafia.unranked || {}
        : mergeStatsBuckets(mafia.all || {}, mafia.unranked || {});
  var stats =
    statsFilter === "all"
      ? bucket
      : bucket?.[statsFilter];

  if (stats == null) {
    stats = [];
    statsRowNames = [];
  }
  if (statsFilter === "all") {
    stats = [stats];
    statsRowNames = ["All"];
  } else {
    statsRowNames = Object.keys(stats).filter((key) =>
      key.toLowerCase().includes(statsFilterQuery)
    );
    stats = statsRowNames.map((key) => stats[key]);
    statsRowNames = statsRowNames.map(
      (key) => `${statsFilterNames[statsFilter]}: ${key}`
    );
  }

  const filterDropdownOptions = statsFilters.map((filter) => (
    <option key={filter} value={filter}>
      {statsFilterNames[filter]}
    </option>
  ));

  const statsRows = stats.map((statsObj, i) => {
    let totalGames = getTotalGames(statsObj);
    let statsList = Object.keys(statsObj).map((statKey) => {
      let statData = statsObj[statKey];

      switch (statKey) {
        case "totalGames":
          // statsObj.totalGames is not accurate for legacy data — it was
          // added after "wins" was already being tracked, so older games
          // have wins.total > statsObj.totalGames. Derive from helpers.
          statData = <div className="stat-data">{totalGames}</div>;
          break;
        case "wins":
        case "abandons":
          statData = (
            <div className="stat-data">
              {statData.count}/{totalGames}
            </div>
          );
          break;
        case "reads":
        case "survival":
          statData = <div></div>;
          break;
      }

      return (
        <div className="stat" key={statKey}>
          <div className="stat-name">{statsKeyNames[statKey]}</div>
          {statData}
        </div>
      );
    });

    return (
      <div className="stats-row" key={statsRowNames[i]}>
        <div className="stats-row-name">{statsRowNames[i]}</div>
        <div className="stats-list">{statsList}</div>
      </div>
    );
  });

  const header = "Ranked Stats";

  const content = (
    <div className="stats-wrapper">
      <div className="filter">
        <select
          value={statsFilter}
          onChange={(e) => setStatsFilter(e.target.value)}
        >
          {filterDropdownOptions}
        </select>
        <input
          type="text"
          placeholder="Query"
          onChange={(e) => setStatsFilterQuery(e.target.value.toLowerCase())}
        />
      </div>
      <div className="stats">{statsRows}</div>
    </div>
  );

  const footer = (
    <div className="control">
      <Button
        className="post"
        variant="contained"
        onClick={() => props.setShow(false)}
      >
        Close
      </Button>
    </div>
  );

  function onCancel() {
    props.setShow(false);
  }

  return (
    <Modal
      className="stats-modal"
      show={props.show}
      onBgClick={onCancel}
      header={header}
      content={content}
      footer={footer}
    />
  );
}

export function StatsQueryView({ stats, statsBucket }) {
  const [queryType, setQueryType] = useState("bySetup");
  const [selectedKey, setSelectedKey] = useState("");
  const [setupNames, setSetupNames] = useState({});

  const typeNames = {
    bySetup: "Setup",
    byRole: "Role",
    byAlignment: "Alignment",
  };

  const bucketData =
    statsBucket === "ranked"
      ? stats?.["Mafia"]?.all
      : statsBucket === "unranked"
        ? stats?.["Mafia"]?.unranked || {}
        : mergeStatsBuckets(stats?.["Mafia"]?.all, stats?.["Mafia"]?.unranked);
  const data = bucketData?.[queryType] || {};
  const keys = Object.keys(data);

  // fetch setup names when viewing Setup tab
  useEffect(() => {
    if (queryType !== "bySetup") return;
    const setupKeys = Object.keys(bucketData?.bySetup || {});
    const missing = setupKeys.filter((id) => !(id in setupNames));
    if (missing.length === 0) return;

    Promise.all(
      missing.map((id) =>
        axios
          .get(`/api/setup/${id}`)
          .then((res) => [id, res.data?.name || id])
          .catch(() => [id, id])
      )
    ).then((pairs) => {
      setSetupNames((prev) => {
        const next = { ...prev };
        pairs.forEach(([id, name]) => (next[id] = name));
        return next;
      });
    });
  }, [queryType, stats]);

  const displayKey = (k) =>
    queryType === "bySetup" ? setupNames[k] || k : k;

  // default to first available key when type changes
  useEffect(() => {
    if (keys.length > 0 && !keys.includes(selectedKey)) {
      setSelectedKey(keys[0]);
    } else if (keys.length === 0) {
      setSelectedKey("");
    }
  }, [queryType, keys.join("|")]);

  const selectedStats = selectedKey ? data[selectedKey] : null;
  const totalGames = getTotalGames(selectedStats);
  const winPct = totalGames
    ? Math.round((getWins(selectedStats) / totalGames) * 100)
    : 0;
  const abandonPct = totalGames
    ? Math.round((getAbandons(selectedStats) / totalGames) * 100)
    : 0;
  const lossPct = totalGames
    ? Math.round((getLosses(selectedStats) / totalGames) * 100)
    : 0;

  return (
    <div className="stats-query">
      <div className="query-type-tabs">
        {Object.keys(typeNames).map((t) => (
          <div
            key={t}
            className={"query-type-tab" + (queryType === t ? " active" : "")}
            onClick={() => setQueryType(t)}
          >
            {typeNames[t]}
          </div>
        ))}
      </div>
      {keys.length === 0 ? (
        <div className="query-empty">No {typeNames[queryType]} data yet.</div>
      ) : (
        <>
          <select
            className="query-select"
            value={selectedKey}
            onChange={(e) => setSelectedKey(e.target.value)}
          >
            {keys.map((k) => (
              <option key={k} value={k}>
                {displayKey(k)}
              </option>
            ))}
          </select>
          {selectedStats && (
            <div className="query-stats">
              <div className="query-stat">
                <span className="query-stat-label">Games</span>
                <span className="query-stat-value">
                  {totalGames}
                </span>
              </div>
              <div className="query-stat">
                <span className="query-stat-label">Wins</span>
                <span className="query-stat-value">{winPct}%</span>
              </div>
              <div className="query-stat">
                <span className="query-stat-label">Losses</span>
                <span className="query-stat-value">{lossPct}%</span>
              </div>
              <div className="query-stat">
                <span className="query-stat-label">Abandons</span>
                <span className="query-stat-value">{abandonPct}%</span>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
