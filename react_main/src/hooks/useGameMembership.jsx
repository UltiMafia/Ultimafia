import { useContext, useEffect, useRef } from "react";
import { UserContext } from "../Contexts";
import { subscribeSocketListeners } from "../Socket";

export function useGameMembership(socket, gameId, enabled = true) {
  const { refreshGameMembership, refreshHearts, setInGame } = useContext(UserContext);
  const enabledRef = useRef(enabled);
  enabledRef.current = enabled;
  useEffect(() => {
    if (!enabled) return;
    return subscribeSocketListeners(socket, scoped => {
      const refreshMembership = () => {
        if (!enabledRef.current) return;
        refreshGameMembership();
        refreshHearts();
      };
      scoped.on("loaded", refreshMembership);
      scoped.on("start", refreshMembership);
      const refreshBalance = () => {
        if (enabledRef.current) refreshHearts();
      };
      scoped.on("takeSeatFailed", refreshBalance);
      // Options change when integrity is lost; the balance-only reconciliation
      // also runs periodically if the refund finishes after this event.
      scoped.on("options", refreshBalance);
      const clearMatching = () => {
        if (enabledRef.current) {
          setInGame(current => current === gameId ? null : current);
          refreshHearts();
        }
      };
      scoped.on("winners", () => {
        clearMatching();
        if (enabledRef.current) refreshGameMembership();
      });
      scoped.on("finished", clearMatching);
      scoped.on("left", clearMatching);
    });
  }, [socket, gameId, refreshGameMembership, refreshHearts, setInGame, enabled]);
}
