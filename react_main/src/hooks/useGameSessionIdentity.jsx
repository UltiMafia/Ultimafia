import { useContext, useEffect, useRef } from "react";
import { UserContext } from "../Contexts";

// A retained authenticated (or guest) game must not be reused after account
// identity changes. Hide its content immediately, then let its owner tear down
// the session. Refreshes for the same account do not change its identity.
export function useGameSessionIdentity(onChange, acceptingGuest = false) {
  const user = useContext(UserContext);
  const identity = user.id || null;
  const originalIdentity = useRef(identity);
  // On a full page load user.id is undefined until /api/user/info answers.
  // Capture that first resolved identity as the baseline instead of treating
  // the initial load as an identity switch (which would leave the game on
  // every refresh).
  const baselineSet = useRef(user.loaded);
  if (!baselineSet.current && user.loaded) {
    baselineSet.current = true;
    if (originalIdentity.current === null) originalIdentity.current = identity;
  }
  // The first guest identity can belong to the original entry; logout or any
  // later account switch still invalidates the retained game.
  if (acceptingGuest && originalIdentity.current === null && user.guest && identity) {
    originalIdentity.current = identity;
  }
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const valid = !user.loaded || identity === originalIdentity.current;
  useEffect(() => {
    if (!valid) onChangeRef.current();
  }, [valid]);
  return valid;
}
