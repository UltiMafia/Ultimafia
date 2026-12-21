import React, { useState, useEffect, useContext } from "react";
import { Link, useParams } from "react-router-dom";
import axios from "axios";
import {
  Grid,
  Stack,
  Typography,
  Box,
  Paper,
  Button,
  IconButton,
  Tooltip,
  Chip,
  LinearProgress,
  Menu,
  MenuItem,
} from "@mui/material";

import { UserContext, SiteInfoContext } from "Contexts";
import { FamilyAvatarImage } from "utils/avatarUrl";
import { useErrorAlert } from "components/Alerts";
import { filterProfanity } from "components/Basic";
import { TextEditor } from "components/Form";
import { Avatar, NameWithAvatar, MediaEmbed } from "./UserWidgets";
import Comments from "../Community/Comments";
import { FamilySkeleton } from "components/Skeletons";
import { useIsPhoneDevice } from "hooks/useIsPhoneDevice";
import CustomMarkdown from "components/CustomMarkdown";
import TrophyCase from "components/TrophyCase";
import StatusPage from "components/StatusPage";
import { capitalize } from "utils";
import { 
  FamilyTreasury, 
  FamilyLedger, 
  FamilyApplications, 
  FamilyPerks, 
  FamilyJoinFee, 
  FamilyApply,
  CoinAmount,
  FamilyProgress,
  FamilyStockCard,
  panelStyle,
  headingStyle,
} from "./FamilyExtras";

export default function Family() {
  const { familyId } = useParams();
  const [familyLoaded, setFamilyLoaded] = useState(false);
  const [family, setFamily] = useState(null);
  const [familyProblemState, setFamilyProblemState] = useState(null);
  const [bio, setBio] = useState("");
  const [oldBio, setOldBio] = useState("");
  const [editingBio, setEditingBio] = useState(false);
  const [pendingInvite, setPendingInvite] = useState(null);
  const [ledgerRefreshKey, setLedgerRefreshKey] = useState(0);
  const [menuAnchorEl, setMenuAnchorEl] = useState(null);
  const [menuMember, setMenuMember] = useState(null);

  const user = useContext(UserContext);
  const siteInfo = useContext(SiteInfoContext);
  const errorAlert = useErrorAlert();
  const isPhoneDevice = useIsPhoneDevice();

  function loadFamilyProfile(signal) {
    axios
      .get(`/api/family/${familyId}/profile`, signal ? { signal } : undefined)
      .then((res) => {
        setFamilyProblemState(null);
        setFamily(res.data);
        setBio(res.data.bio || "");
        setFamilyLoaded(true);
        document.title = `${res.data.name} | UltiMafia`;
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
        setFamily(null);
        setFamilyProblemState({ familyId, kind });
        setFamilyLoaded(true);
        document.title =
          kind === "not-found"
            ? "Family not found | UltiMafia"
            : "Couldn't load family | UltiMafia";
      });
  }

  function refreshFamilyTools() {
    loadFamilyProfile();
    setLedgerRefreshKey((k) => k + 1);
  }

  useEffect(() => {
    if (familyId) {
      setFamilyLoaded(false);
      setFamily(null);
      setPendingInvite(null);
      const controller = new AbortController();
      loadFamilyProfile(controller.signal);

      // Check for pending invite
      if (user.loggedIn) {
        axios
          .get(`/api/family/${familyId}/pendingInvite`, {
            signal: controller.signal,
          })
          .then((res) => {
            if (res.data.hasPendingInvite) {
              setPendingInvite(res.data.family);
            }
          })
          .catch(() => {
            // Ignore errors
          });
      }

      return () => controller.abort();
    }
  }, [familyId, user.id, user.loggedIn]);

  // Apply family background to site-wrapper when viewing a family page with custom background
  // This replaces the default diamond pattern background ONLY on the Family page
  useEffect(() => {
    const siteWrapper = document.querySelector(".site-wrapper");
    if (!siteWrapper || !family) return;

    if (family.background && family.backgroundRepeatMode) {
      const backgroundUrl = `/uploads/${familyId}_familyBackground.webp?t=${
        siteInfo?.cacheVal || Date.now()
      }`;
      const repeatMode = family.backgroundRepeatMode || "checker";

      let backgroundSize, backgroundRepeat, backgroundPosition;

      if (repeatMode === "stretch") {
        backgroundSize = "cover";
        backgroundRepeat = "no-repeat";
        backgroundPosition = "center";
      } else {
        // Default: checker (tiled pattern)
        backgroundSize = "auto";
        backgroundRepeat = "repeat";
      }

      // Apply custom background to site-wrapper, replacing the default diamond pattern
      siteWrapper.style.backgroundImage = `url(${backgroundUrl})`;
      siteWrapper.style.backgroundSize = backgroundSize;
      siteWrapper.style.backgroundRepeat = backgroundRepeat;
      siteWrapper.style.backgroundPosition = backgroundPosition || "top left";
      siteWrapper.style.backgroundAttachment = "fixed";
    } else {
      // Remove inline styles to restore CSS default (white-diamond-dark.png)
      siteWrapper.style.backgroundImage = "";
      siteWrapper.style.backgroundSize = "";
      siteWrapper.style.backgroundRepeat = "";
      siteWrapper.style.backgroundPosition = "";
      siteWrapper.style.backgroundAttachment = "";
    }

    // Cleanup: restore original background when component unmounts
    return () => {
      if (siteWrapper) {
        // Remove inline styles to restore CSS default (white-diamond-dark.png)
        siteWrapper.style.backgroundImage = "";
        siteWrapper.style.backgroundSize = "";
        siteWrapper.style.backgroundRepeat = "";
        siteWrapper.style.backgroundPosition = "";
        siteWrapper.style.backgroundAttachment = "";
      }
    };
  }, [
    family?.background,
    family?.backgroundRepeatMode,
    familyId,
    siteInfo?.cacheVal,
  ]);

  function onBioClick() {
    if (!family.isLeader) return;
    setEditingBio(true);
    setOldBio(bio);
  }

  function onEditBio() {
    if (bio.length > 20000) {
      siteInfo.showAlert(
        "Family bio must be 20,000 characters or less.",
        "error"
      );
      return;
    }

    axios
      .post(`/api/family/${familyId}/bio`, { bio: bio })
      .then(() => {
        setEditingBio(false);
        setBio(filterProfanity(bio, user.settings, "\\*"));
      })
      .catch(errorAlert);
  }

  function onCancelEditBio() {
    setEditingBio(false);
    setBio(oldBio);
  }

  function onAcceptJoin() {
    axios
      .post(`/api/family/${familyId}/acceptJoin`)
      .then(() => {
        siteInfo.showAlert("You have joined the family!", "success");
        setPendingInvite(null);
        loadFamilyProfile();
      })
      .catch(errorAlert);
  }

  function onRejectJoin() {
    if (!window.confirm("Are you sure you want to reject this invitation?")) {
      return;
    }

    axios
      .post(`/api/family/${familyId}/rejectJoin`)
      .then(() => {
        siteInfo.showAlert("Invitation rejected", "success");
        setPendingInvite(null);
      })
      .catch(errorAlert);
  }

  function onRemoveMember(memberId, memberName) {
    if (
      !window.confirm(
        `Are you sure you want to remove ${memberName} from the family?`
      )
    ) {
      return;
    }

    axios
      .delete(`/api/family/${familyId}/member/${memberId}`)
      .then(() => {
        siteInfo.showAlert("Member removed from family", "success");
        loadFamilyProfile();
      })
      .catch(errorAlert);
  }

  const familyProblem =
    familyProblemState && familyProblemState.familyId === familyId
      ? familyProblemState.kind
      : null;

  if (!familyLoaded) return <FamilySkeleton />;
  if (familyProblem === "not-found") {
    return (
      <StatusPage
        icon="users"
        title="Family not found"
        message="We couldn't find a family with that link. It may have been deleted, or the link may be wrong."
        actions={
          <Button component={Link} to="/community/families">
            Browse families
          </Button>
        }
      />
    );
  }
  if (familyProblem === "retry") {
    return (
      <StatusPage
        icon="exclamation-triangle"
        title="Couldn't load this family"
        message="Something went wrong while loading this family. Check your connection and try again."
        actions={
          <>
            <Button
              onClick={() => {
                setFamilyProblemState(null);
                setFamilyLoaded(false);
                loadFamilyProfile();
              }}
            >
              Retry
            </Button>
            <Button
              component={Link}
              to="/community/families"
              variant="outlined"
            >
              Browse families
            </Button>
          </>
        }
      />
    );
  }
  if (!family) {
    return (
      <StatusPage
        icon="users"
        title="Family not found"
        message="We couldn't find a family with that link. It may have been deleted, or the link may be wrong."
        actions={
          <Button component={Link} to="/community/families">
            Browse families
          </Button>
        }
      />
    );
  }

  const hasTrophySpotlight = family.perks?.some((p) => p.key === "trophySpotlight" && p.owned);

  const rankOrder = { leader: 0, officer: 1, member: 2 };
  const sortedMembers = [...family.members].sort(
    (a, b) => (rankOrder[a.role] ?? 2) - (rankOrder[b.role] ?? 2)
  );
  const membersList = sortedMembers.map((member) => (
    <Box
      key={member.id}
      sx={{
        py: 0.75,
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        flexWrap: "wrap",
        gap: 1,
        "&:not(:last-child)": {
          borderBottom: "1px solid rgba(255, 255, 255, 0.05)",
          pb: 1,
        }
      }}
    >
      <Box sx={{ display: "flex", alignItems: "center", minWidth: 0, flex: "1 1 auto" }}>
        <NameWithAvatar
          id={member.id}
          name={member.name}
          avatar={member.avatar}
          vanityUrl={member.vanityUrl}
        />
      </Box>
      <Box sx={{ display: "flex", gap: 0.75, alignItems: "center", flexShrink: 0 }}>
        {member.isLeader && (
          <i
            className="fas fa-crown"
            style={{ color: "#FFD700", fontSize: "16px" }}
            title="Leader"
          />
        )}
        {member.isFounder && (
          <i
            className="fas fa-flag"
            style={{ color: "#4CAF50", fontSize: "16px" }}
            title="Founder"
          />
        )}
        <Chip size="small" label={capitalize(member.role || "member")} variant="outlined" />
        {family.isLeader && user.loggedIn && member.id !== user.id && (
          <IconButton
            size="small"
            onClick={(e) => {
              setMenuAnchorEl(e.currentTarget);
              setMenuMember(member);
            }}
          >
            <i className="fas fa-ellipsis-v" style={{ fontSize: "14px" }} />
          </IconButton>
        )}
      </Box>
    </Box>
  ));

  return (
    <>
      <Menu
        anchorEl={menuAnchorEl}
        open={Boolean(menuAnchorEl)}
        onClose={() => {
          setMenuAnchorEl(null);
          setMenuMember(null);
        }}
      >
        {menuMember && (
          <MenuItem
            onClick={() => {
              const action = menuMember.role === "officer" ? "demote" : "promote";
              const newRole = menuMember.role === "officer" ? "member" : "officer";
              if (window.confirm(`Are you sure you want to ${action} this member?`)) {
                axios
                  .post(`/api/family/${familyId}/member/${menuMember.id}/role`, { role: newRole })
                  .then(() => {
                    refreshFamilyTools();
                    setMenuAnchorEl(null);
                    setMenuMember(null);
                  })
                  .catch(errorAlert);
              }
            }}
          >
            {menuMember.role === "officer" ? "Demote to Member" : "Promote to Officer"}
          </MenuItem>
        )}
        {menuMember && (
          <MenuItem
            onClick={() => {
              onRemoveMember(menuMember.id, menuMember.name);
              setMenuAnchorEl(null);
              setMenuMember(null);
            }}
            sx={{ color: "error.main" }}
          >
            Remove Member
          </MenuItem>
        )}
      </Menu>
      <Grid container spacing={2}>
        <Grid item xs={12} md={8}>
          <Stack direction="column" spacing={1}>
            <Paper sx={panelStyle} className="family-profile-panel">
              {family.banner && (
                <div className="family-banner">
                  <img
                    className="family-banner-media"
                    src={`/uploads/${family.id}_family_banner.${
                      ["webp", "gif", "png", "jpg", "jpeg"].includes(
                        family.bannerExt
                      )
                        ? family.bannerExt
                        : "webp"
                    }?t=${siteInfo.cacheVal}`}
                    alt=""
                    style={{
                      width: "100%",
                      height: "100%",
                      objectFit: "cover",
                      display: "block",
                    }}
                  />
                </div>
              )}
              <Stack
                direction="row"
                spacing={2}
                alignItems="center"
                sx={{
                  mb: 2,
                  mt: family.banner ? 1.5 : 0,
                }}
              >
                {family.avatar && (
                  <FamilyAvatarImage
                    id={family.id}
                    size={100}
                    cacheVal={siteInfo.cacheVal}
                  />
                )}
                <Box>
                  <Typography variant="h2" sx={{ display: "flex", alignItems: "center", gap: 1 }}>
                    {family.name}
                  </Typography>
                  <Typography variant="body2" color="text.secondary">
                    Founded by{" "}
                    <NameWithAvatar
                      id={family.founder.id}
                      name={family.founder.name}
                      avatar={family.founder.avatar}
                      vanityUrl={family.founder.vanityUrl}
                    />
                  </Typography>
                </Box>
              </Stack>
              <div
                className={`bio${
                  family.isLeader && !editingBio ? " edit" : ""
                }`}
                onClick={onBioClick}
              >
                {!editingBio && (
                  <div className="md-content">
                    <CustomMarkdown>
                      {bio || "Click to edit your family's bio"}
                    </CustomMarkdown>
                  </div>
                )}
                {editingBio && (
                  <>
                    <TextEditor value={bio} onChange={setBio} />
                    <Typography
                      variant="caption"
                      sx={{
                        mt: 1,
                        alignSelf: "flex-end",
                        color:
                          bio.length > 20000 ? "error.main" : "text.secondary",
                      }}
                    >
                      {bio.length}/20,000 characters
                    </Typography>
                    <div className="buttons">
                      <div
                        className="btn btn-theme"
                        onClick={onEditBio}
                        style={{
                          opacity: bio.length > 20000 ? 0.5 : 1,
                          cursor:
                            bio.length > 20000 ? "not-allowed" : "pointer",
                        }}
                      >
                        Submit
                      </div>
                      <div
                        className="btn btn-theme-sec"
                        onClick={onCancelEditBio}
                      >
                        Cancel
                      </div>
                    </div>
                  </>
                )}
              </div>
            </Paper>
            {family.trophies && family.trophies.length > 0 && (
              <Paper 
                sx={{
                  ...panelStyle,
                  ...(hasTrophySpotlight && {
                    boxShadow: "0 0 25px 2px rgba(255, 215, 0, 0.4)",
                    border: "1px solid rgba(255, 215, 0, 0.6)",
                  })
                }}
              >
                <TrophyCase
                  trophies={family.trophies}
                  headingStyle={headingStyle}
                  wrapInPanel={false}
                />
              </Paper>
            )}
            {!isPhoneDevice && (
              <Box
                sx={{
                  mt: "16px !important",
                  px: 2,
                }}
              >
                <Comments fullWidth location={`family/${familyId}`} canModerateLocation={!!family.isLeader} />
              </Box>
            )}
          </Stack>
        </Grid>
        <Grid item xs={12} md={4}>
          <Stack direction="column" spacing={2}>
            {pendingInvite && (
              <Paper sx={panelStyle}>
                <Typography variant="h3" sx={headingStyle}>
                  Pending Invite
                </Typography>
                <Stack direction="column" spacing={2}>
                  <Stack direction="row" spacing={1}>
                    <Button
                      variant="contained"
                      color="success"
                      onClick={onAcceptJoin}
                      disabled={
                        family && family.members && family.members.length >= (family.memberLimit || 20)
                      }
                      sx={{ flex: 1 }}
                      title={
                        family && family.members && family.members.length >= (family.memberLimit || 20)
                          ? `This family has reached the maximum of ${family.memberLimit || 20} members.`
                          : ""
                      }
                    >
                      Accept
                    </Button>
                    <Button
                      variant="outlined"
                      color="error"
                      onClick={onRejectJoin}
                      sx={{ flex: 1 }}
                    >
                      Reject
                    </Button>
                  </Stack>
                </Stack>
              </Paper>
            )}
            
            {family.hasMusicPlayer && family.mediaUrl && (
              <Paper sx={panelStyle}>
                <MediaEmbed
                  key={`${familyId}:${family.mediaUrl}`}
                  mediaUrl={family.mediaUrl}
                  autoplay={!!family.mediaAutoplay}
                  collapsible
                  collapsed={!!family.mediaCollapse}
                />
              </Paper>
            )}

            <Paper sx={panelStyle}>
              <Typography variant="h3" sx={headingStyle}>
                Members
              </Typography>
              <Stack direction="column" spacing={1}>
                {membersList}
              </Stack>
            </Paper>
            
            <FamilyStockCard
              stockInfo={family.stockInfo}
              family={family}
              familyId={familyId}
              refreshFamilyTools={refreshFamilyTools}
            />
            <FamilyProgress family={family} />
            <FamilyApply family={family} familyId={familyId} refreshFamilyTools={refreshFamilyTools} />
            <FamilyApplications family={family} familyId={familyId} refreshFamilyTools={refreshFamilyTools} />
            <FamilyTreasury family={family} familyId={familyId} refreshFamilyTools={refreshFamilyTools} />
            <FamilyJoinFee family={family} familyId={familyId} refreshFamilyTools={refreshFamilyTools} />
            <FamilyPerks family={family} familyId={familyId} refreshFamilyTools={refreshFamilyTools} />
            {user.loggedIn && (
              <FamilyLedger familyId={familyId} refreshKey={ledgerRefreshKey} />
            )}
          </Stack>
        </Grid>
        {isPhoneDevice && (
          <Grid item xs={12} sx={{ mt: 1 }}>
            <Comments fullWidth location={`family/${familyId}`} canModerateLocation={!!family.isLeader} />
          </Grid>
        )}
      </Grid>
    </>
  );
}
