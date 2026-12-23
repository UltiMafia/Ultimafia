import React, { useContext, useEffect, useRef } from "react";
import { useLocation } from "react-router-dom";
import axios from "axios";
import {
  getAuth,
  getRedirectResult,
  GoogleAuthProvider,
  inMemoryPersistence,
} from "firebase/auth";
import { UserContext } from "../Contexts";
import { useSnackbar } from "../hooks/useSnackbar";
import { collectFingerprint } from "../utils/fingerprint";
import { welcomeUrlFor } from "../utils/authReturn";

// Google/Apple registration uses Firebase's redirect flow and can return to
// any page (for example /play), not just /welcome. Consume that result once at
// the app level; Welcome keeps handling it when the return page is /welcome.
export default function FirebaseRedirectHandler() {
  const user = useContext(UserContext);
  const snackbarHook = useSnackbar();
  const location = useLocation();
  const startedRef = useRef(false);

  useEffect(() => {
    if (startedRef.current || location.pathname === "/welcome") return;
    startedRef.current = true;
    const auth = getAuth();
    auth.setPersistence(inMemoryPersistence);

    getRedirectResult(auth)
      .then(async (result) => {
      if (!result || !result.user) return;
      GoogleAuthProvider.credentialFromResult(result);
      const idToken = await auth.currentUser.getIdToken(true);
      const fingerprint = await collectFingerprint();
      try {
        const { data } = await axios.post("/api/auth", { idToken, fingerprint });
        if (data.signupToken) {
          window.location.replace(
            `${welcomeUrlFor(location.pathname + location.search, { signup: true })}#${data.signupToken}`
          );
          return;
        }
        await user.refreshUser();
      } catch (err) {
        console.log(err);
        if (err?.response?.status === 403 && err?.response?.data) {
          try {
            const data =
              typeof err.response.data === "string"
                ? JSON.parse(err.response.data)
                : err.response.data;
            if (data.siteBanned) {
              window.location.assign(data.banPage || "/banned");
              return;
            }
            if (data.deleted) {
              snackbarHook.popUserDeleted();
              return;
            }
            if (data.emailAliasInUse) {
              snackbarHook.popSnackbar(
                "An account already exists for this email address. Please log in with the original address instead of using a + alias.",
                "warning"
              );
              return;
            }
            if (data.signupBlocked) {
              snackbarHook.popSignupBlocked();
              return;
            }
          } catch (parseErr) {}
        }
        snackbarHook.popUnexpectedError();
      }
      })
      .catch((err) => {
        console.error("Firebase redirect result failed", err);
        snackbarHook.popUnexpectedError();
      });
  }, [location.pathname]);

  return <>{snackbarHook.SnackbarWrapped}</>;
}
