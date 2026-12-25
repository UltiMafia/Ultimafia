import React, { useContext, useEffect, useState } from "react";
import { Alert, Box, Container, Typography, Paper, Grid2 } from "@mui/material";
import { ViewNavigate as Navigate } from "hooks/useViewActivity";
import "css/main.css";
import SignupProfile from "../../components/SignupProfile";
import { Auth } from "../../components/Auth";
import IconGallery from "../../components/IconGallery";
import bannerImage from "../../images/welcome_page/banner.webp";
import welcomeImage1 from "../../images/welcome_page/welcome-page_1.png";
import welcomeImage2 from "../../images/welcome_page/welcome-page_2.png";
import welcomeImage3 from "../../images/welcome_page/welcome-page_3.png";
import welcomeImage4 from "../../images/welcome_page/welcome-page_4.png";
import {
  getAuth,
  getRedirectResult,
  GoogleAuthProvider,
  inMemoryPersistence,
} from "firebase/auth";
import axios from "axios";
import { collectFingerprint } from "../../utils/fingerprint";
import { useSnackbar } from "hooks/useSnackbar";
import { PageSkeleton } from "../../components/Skeletons";
import { useIsPhoneDevice } from "hooks/useIsPhoneDevice";
import { UserContext } from "Contexts";
import { guestAtLimit } from "../../utils/guest";
import {
  currentReturnPath,
  welcomeRedirectTarget,
  welcomeUrlFor,
} from "../../utils/authReturn";

// localStorage.setItem('firebase:debug', 'true');

if (localStorage.getItem("firebase:debug") !== null) {
  localStorage.removeItem("firebase:debug");
}
if (localStorage.getItem("showChatTab") !== null) {
  localStorage.removeItem("showChatTab");
}

export const Welcome = () => {
  const user = useContext(UserContext);
  const params = new URLSearchParams(window.location.search);
  const signupRequested = params.has("signup");
  const signupToken = signupRequested ? window.location.hash.slice(1) : null;
  const defaultTab = signupRequested || (user.guest && !params.has("login")) ? 1 : 0;
  const redirectTo = welcomeRedirectTarget(window.location.search);
  const [isLoading, setIsLoading] = useState(true);
  const isPhoneDevice = useIsPhoneDevice();
  const snackbarHook = useSnackbar();

  useEffect(() => {
    if (signupToken) return;
    const auth = getAuth();
    auth.setPersistence(inMemoryPersistence);

    getRedirectResult(auth).then(async (result) => {
      if (result && result.user) {
        const credential = GoogleAuthProvider.credentialFromResult(result);
        const idToken = await auth.currentUser.getIdToken(true);
        const fingerprint = await collectFingerprint();
        axios
          .post("/api/auth", { idToken, fingerprint })
          .then(async ({ data }) => {
            if (data.signupToken) {
              window.location.replace(
                `${welcomeUrlFor(
                  currentReturnPath(window.location.pathname, window.location.search),
                  { signup: true }
                )}#${data.signupToken}`
              );
              return;
            }
            // Refresh the session in place instead of reloading the document.
            // The Welcome page redirects once a full account is signed in.
            await user.refreshUser();
          })
          .catch((err) => {
            console.log(err);

            // Check if this is a site-ban error
            if (err?.response?.status === 403 && err?.response?.data) {
              try {
                const data =
                  typeof err.response.data === "string"
                    ? JSON.parse(err.response.data)
                    : err.response.data;
                if (data.siteBanned) {
                  window.location.assign(data.banPage || "/banned");
                  setIsLoading(false);
                  return;
                }
                if (data.deleted) {
                  snackbarHook.popUserDeleted();
                  setIsLoading(false);
                  return;
                }
                if (data.emailAliasInUse) {
                  snackbarHook.popSnackbar("An account already exists for this email address. Please log in with the original address instead of using a + alias.", "warning");
                  setIsLoading(false);
                  return;
                }
                if (data.signupBlocked) {
                  snackbarHook.popSignupBlocked();
                  setIsLoading(false);
                  return;
                }
              } catch (parseErr) {
                // Not a site-ban error, continue with regular error handling
              }
            }

            snackbarHook.popUnexpectedError();
            setIsLoading(false);
          });
      } else {
        setIsLoading(false);
      }
    });
  }, []);

  const paddingX = isPhoneDevice ? 1 : 4;

  if (user.loggedIn && !user.guest) {
    return <Navigate to={redirectTo} replace />;
  }

  if (signupToken) return <SignupProfile signupToken={signupToken} />;

  if (isLoading) {
    return <PageSkeleton />;
  }

  return (
    <>
      <Container
        maxWidth="md"
        sx={{
          paddingLeft: paddingX,
          paddingRight: paddingX,
          display: "flex",
          flexDirection: "column",
          boxSizing: "border-box",
          pb: isPhoneDevice ? 4 : 8,
        }}
      >
        <Typography
          variant={isPhoneDevice ? "body1" : "h4"}
          align="center"
          color="text.secondary"
          paragraph
          sx={{
            m: 0,
            py: 2,
          }}
        >
          The classic social deduction game, <Box component="span" sx={{ color: "primary.main" }}>online.</Box>
        </Typography>
        {user.guest && (
          <Alert severity="info" sx={{ mb: 1 }}>
            {guestAtLimit(user)
              ? `You’ve played ${user.guestLimit} games as a guest. Sign up to upgrade this account and keep playing — your name, stats, and game history carry over.`
              : "You’re playing as a guest. Sign up to upgrade this account to a full account — your name, stats, and game history carry over."}
          </Alert>
        )}
        <Grid2 container rowSpacing={1} columnSpacing={1}>
          <Grid2 size={{ xs: 12, md: 4 }}>
            <Paper
              elevation={2}
              sx={{
                p: 2,
                minHeight: isPhoneDevice ? "400px" : "500px",
                display: "flex",
                flexDirection: "column",
              }}
            >
              <Auth defaultTab={defaultTab} />
            </Paper>
          </Grid2>

          <Grid2 size={{ xs: 12, md: 8 }}>
            <Paper
              elevation={2}
              sx={{
                p: 2,
                height: "100%",
                display: "flex",
                flexDirection: "column",
                minHeight: isPhoneDevice ? "200px" : "300px",
              }}
            >
              <Box
                component="img"
                src={bannerImage}
                alt="Info on Mafia as a game AND our site"
                sx={{
                  width: "100%",
                  height: "auto",
                  objectFit: "contain",
                  mb: 2,
                }}
              />
              <Typography variant="body1" color="text.secondary" paragraph>
                UltiMafia is a community-built rendition of the classic social deduction game Mafia. Mafia, played by millions, is a captivating party game that forges friendships and sharpens cognitive skills. Join casual and competitive matches and build fully-customizable setups tailored to your needs.
              </Typography>
              <Box>
                <IconGallery />
              </Box>
            </Paper>
          </Grid2>
        </Grid2>

        <Grid2 container rowSpacing={1.5} columnSpacing={1.5} sx={{ mt: 4 }}>
          <Grid2 size={{ xs: 12, sm: 6, md: 3 }}>
            <Paper
              elevation={2}
              sx={{
                p: 1.5,
                display: "flex",
                flexDirection: "column",
                height: "100%",
              }}
            >
              <Box
                component="img"
                className="pixel-art"
                src={welcomeImage1}
                alt="Welcome feature 1"
                sx={{
                  width: "100%",
                  height: "auto",
                  objectFit: "contain",
                  mb: 1.5,
                }}
              />
              <Typography variant="body2" color="text.secondary" paragraph sx={{ flex: 1 }}>
                Experience Mafia in live-chat format. No need for bots or referees. Real-time and responsive actions facilitated by the game itself.
              </Typography>
            </Paper>
          </Grid2>

          <Grid2 size={{ xs: 12, sm: 6, md: 3 }}>
            <Paper
              elevation={2}
              sx={{
                p: 1.5,
                display: "flex",
                flexDirection: "column",
                height: "100%",
              }}
            >
              <Box
                component="img"
                className="pixel-art"
                src={welcomeImage2}
                alt="Welcome feature 2"
                sx={{
                  width: "100%",
                  height: "auto",
                  objectFit: "contain",
                  mb: 1.5,
                }}
              />
              <Typography variant="body2" color="text.secondary" paragraph sx={{ flex: 1 }}>
                Over 400 roles combined with countless modifiers and items allowing you to tailor your setups to any playstyle.
              </Typography>
            </Paper>
          </Grid2>

          <Grid2 size={{ xs: 12, sm: 6, md: 3 }}>
            <Paper
              elevation={2}
              sx={{
                p: 1.5,
                display: "flex",
                flexDirection: "column",
                height: "100%",
              }}
            >
              <Box
                component="img"
                className="pixel-art"
                src={welcomeImage3}
                alt="Welcome feature 3"
                sx={{
                  width: "100%",
                  height: "auto",
                  objectFit: "contain",
                  mb: 1.5,
                }}
              />
              <Typography variant="body2" color="text.secondary" paragraph sx={{ flex: 1 }}>
                Compete and hone your skills of deception and deduction in seasonal play. Join the community in off-season events as well.
              </Typography>
            </Paper>
          </Grid2>

          <Grid2 size={{ xs: 12, sm: 6, md: 3 }}>
            <Paper
              elevation={2}
              sx={{
                p: 1.5,
                display: "flex",
                flexDirection: "column",
                height: "100%",
              }}
            >
              <Box
                component="img"
                className="pixel-art"
                src={welcomeImage4}
                alt="Welcome feature 4"
                sx={{
                  width: "100%",
                  height: "auto",
                  objectFit: "contain",
                  mb: 1.5,
                }}
              />
              <Typography variant="body2" color="text.secondary" paragraph sx={{ flex: 1 }}>
                Take a break from Mafia and play all manner of card, dice, and word games.
              </Typography>
            </Paper>
          </Grid2>
        </Grid2>
      </Container>
    </>
  );
};

export default Welcome;
