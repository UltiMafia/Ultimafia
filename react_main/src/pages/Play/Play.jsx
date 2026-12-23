import React, { useState, useContext, useEffect, Suspense, lazy } from "react";
import {
  Route,
  Routes,
  useLocation,
} from "react-router-dom";

import { UserContext } from "../../Contexts";
import { ViewNavigate as Navigate, useViewNavigate as useNavigate } from "hooks/useViewActivity";
import { useViewActive } from "../../hooks/useViewActivity";

import "css/play.css";

import { PageSkeleton } from "../../components/Skeletons";
import LobbyBrowser from "./LobbyBrowser/LobbyBrowser";

// Route components must be created once, at module scope. Calling lazy() inside
// Play gives every route a new component type on each Play render, so changing
// the lobby query (?lobby=) or the game filter (?game=) unmounted and remounted
// the whole page and re-showed its loading spinner. See the same note in Main.
const CreateSetup = lazy(() => import("./CreateSetup/CreateSetup"));
const DeckSelector = lazy(() => import("./Decks/DeckSelector"));
const CreateDecks = lazy(() => import("./Decks/CreateDeck"));
const WordDeckSelector = lazy(() => import("./WordDecks/WordDeckSelector"));
const CreateWordDeck = lazy(() => import("./WordDecks/CreateWordDeck"));
const BounceMaps = lazy(() => import("./BounceMaps/BounceMaps"));
const CreateBounceMap = lazy(() => import("./BounceMaps/CreateBounceMap"));
const HostBrowser = lazy(() => import("./Host/HostBrowser"));
const TutorialPicker = lazy(() => import("./Tutorial/TutorialPicker"));

export default function Play(props) {
  const defaultGameType = "Mafia";

  const user = useContext(UserContext);
  const active = useViewActive();
  const location = useLocation();
  const navigate = useNavigate();
  const params = new URLSearchParams(location.search);
  const inLobby = location.pathname === "/play";
  const [gameType, setGameType] = useState(
    params.get("game") || localStorage.getItem("gameType") || defaultGameType
  );

  useEffect(() => {
    if (!active) return;
    // Map links carry their own game type. An already mounted Play page may
    // still have another game's filter when the member follows a Host link.
    if (location.pathname === "/play/bounceMaps" ||
        location.pathname === "/play/createBounceMap" ||
        (params.get("map") && params.get("game") === "Bounce")) return;
    localStorage.setItem("gameType", gameType);

    if (
      !inLobby &&
      !params.get("edit") &&
      !params.get("copy") &&
      params.get("game") !== gameType
    ) {
      const newParams = new URLSearchParams(location.search);
      newParams.set("game", gameType);
      // Replace, not push: the game filter is derived state that mirrors the
      // current page. Pushing it left an entry for the same page without the
      // query, so Back landed there, the effect added the query again, and
      // leaving the page took two presses. The lobby query does the same.
      navigate(location.pathname + "?" + newParams.toString(), {
        replace: true,
      });
    }
  }, [location.pathname, gameType, active]);
  // Allow logged-out users to access Play page

  function onFilterGameType(gameType) {
    setGameType(gameType);
  }

  return (
    <>
      <div className="inner-content play">
        <Suspense fallback={<PageSkeleton />}>
          <Routes>
            <Route path="/" element={<LobbyBrowser firstPage={props.firstPage} />} />
            <Route path="host" element={<HostBrowser />} />
            <Route path="tutorial" element={<TutorialPicker />} />
            <Route path="decks" element={<DeckSelector />} />
            <Route path="create" element={<CreateSetup />} />
            <Route path="createDeck" element={<CreateDecks />} />
            <Route path="wordDecks" element={<WordDeckSelector />} />
            <Route path="createWordDeck" element={<CreateWordDeck />} />
            <Route path="bounceMaps" element={<BounceMaps />} />
            <Route path="createBounceMap" element={<CreateBounceMap />} />
            <Route path="*" element={<Navigate to="/" />} />
          </Routes>
        </Suspense>
      </div>
    </>
  );
}

export function BotBarLink(props) {
  const active = props.sel.toLowerCase() === props.text.toLowerCase();

  return (
    <div
      className={`top-link ${active ? "active" : ""}`}
      onClick={props.onClick}
    >
      {props.text}
    </div>
  );
}
