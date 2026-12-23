import axios from "axios";
import { getFingerprint } from "./fingerprint";

let guestSessionRequest;

export async function ensureGuestSession(user, name) {
  if (user.loggedIn) return { ok: true };

  // A rapid switch between lobbies should not create two guest accounts.
  if (!guestSessionRequest) {
    const chosenName = typeof name === "string" ? name.trim() : "";
    guestSessionRequest = (async () => {
      const fingerprint = await getFingerprint();
      const body = { fingerprint };
      if (chosenName) body.name = chosenName;
      await axios.post("/api/auth/guest", body);
      const session = await user.refreshUser();
      if (!session?.id) throw new Error("Could not load your guest session. Please try again.");
    })().finally(() => {
      guestSessionRequest = null;
    });
  }

  try {
    await guestSessionRequest;
    return { ok: true };
  } catch (e) {
    const data = e.response?.data;
    if (data && typeof data === "object" && data.nameError) {
      return { ok: false, nameError: data.nameError };
    }
    if (typeof data === "string" && data.trim()) {
      return { ok: false, message: data };
    }
    if (data && data.guestSignupsDisabled === true) {
      return { ok: false, message: "Guest play is currently unavailable. Please sign in." };
    }
    return { ok: false, message: "Could not start guest play. Please try again." };
  }
}

export async function gameConnect(gameId, spectate, options = {}) {
  const { bot, ...requestOptions } = options;
  const fingerprint = await getFingerprint();
  return axios.post(
    `/api/game/${gameId}/connect`,
    {
      ...(spectate ? { spectate: true } : {}),
      ...(bot ? { bot: true } : {}),
      ...(fingerprint ? { fingerprint } : {}),
    },
    requestOptions
  );
}

export function guestAtLimit(user) {
  return Boolean(user?.guest && user.guestGamesPlayed >= user.guestLimit);
}

export function isGuestLimitMessage(message) {
  return typeof message === "string" && message.includes("Create an account to keep playing");
}

export function isGuestLimitError(error) {
  return isGuestLimitMessage(error?.response?.data);
}
