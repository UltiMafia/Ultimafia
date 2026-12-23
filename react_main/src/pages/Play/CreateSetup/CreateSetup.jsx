import React, { useState, useEffect, useContext } from "react";
import { useLocation } from "react-router-dom";
import { useViewNavigate as useNavigate } from "hooks/useViewActivity";
import {
  List,
  ListItemText,
  ListItemIcon,
  Box,
  ListItemButton,
  Typography,
} from "@mui/material";

import CreateMafiaSetup from "./CreateMafiaSetup";
import CreateJottoSetup from "./CreateJottoSetup";
import CreateAcrotopiaSetup from "./CreateAcrotopiaSetup";
import CreateSecretDictatorSetup from "./CreateSecretDictatorSetup";
import CreateWackyWordsSetup from "./CreateWackyWordsSetup";
import CreateDrawItSetup from "./CreateDrawItSetup";
import CreateLiarsDiceSetup from "./CreateLiarsDiceSetup";
import CreateTexasHoldEmSetup from "./CreateTexasHoldEmSetup";
import CreateCheatSetup from "./CreateCheatSetup";
import CreateRatscrewSetup from "./CreateRatscrewSetup";
import CreateBattlesnakesSetup from "./CreateBattlesnakesSetup";
import CreateDiceWarsSetup from "./CreateDiceWarsSetup";
import CreateConnectFourSetup from "./CreateConnectFourSetup";
import CreateSpotItSetup from "./CreateSpotItSetup";
import CreateBattleshipSetup from "./CreateBattleshipSetup";
import CreateChessSetup from "./CreateChessSetup";
import CreateBounceSetup from "./CreateBounceSetup";

import { ActiveGameTypes, DisabledGameTypes } from "Constants";
import { UserContext } from "Contexts";
import GameIcon from "components/GameIcon";
import ContextualDrawer, { ContextualDrawerTrigger } from "components/ui/ContextualDrawer";

export default function CreateSetup() {
  const user = useContext(UserContext);
  const defaultGameType = "Mafia";
  const location = useLocation();
  const params = new URLSearchParams(location.search);
  const requestedGameType =
    params.get("game") || localStorage.getItem("gameType") || defaultGameType;
  const [gameType, setGameType] = useState(
    DisabledGameTypes.includes(requestedGameType)
      ? defaultGameType
      : requestedGameType
  );
  const [drawerOpen, setDrawerOpen] = useState(false);
  const navigate = useNavigate();

  useEffect(() => {
    const gameParam = new URLSearchParams(location.search).get("game");
    if (gameParam && gameParam !== gameType) {
      setGameType(gameParam);
      localStorage.setItem("gameType", gameParam);
    }
  }, [location.search]);

  const handleListItemClick = (newValue) => {
    setGameType(newValue);
    localStorage.setItem("gameType", newValue);
    const params = new URLSearchParams(location.search);
    params.set("game", newValue);
    // Replace, not push: picking a game type filters this page, it is not a
    // navigation, and a pushed entry would need extra Back presses to leave.
    navigate(
      { pathname: location.pathname, search: params.toString() },
      { replace: true }
    );
    setDrawerOpen(false);
  };

  if (user.guest) {
    return (
      <Box sx={{ p: 3, maxWidth: 560, mx: "auto", mt: 4 }}>
        <Typography variant="h6" gutterBottom>
          Setups are for accounts
        </Typography>
        <Typography variant="body2" color="text.secondary">
          Guests can host games using existing setups, but creating or editing
          setups requires an account.
        </Typography>
      </Box>
    );
  }

  const openDrawer = () => setDrawerOpen(true);
  const closeDrawer = () => setDrawerOpen(false);

  function CreatePage() {
    switch (gameType) {
      case "Mafia":
        return <CreateMafiaSetup />;
      case "Jotto":
        return <CreateJottoSetup />;
      case "Acrotopia":
        return <CreateAcrotopiaSetup />;
      case "Secret Dictator":
        return <CreateSecretDictatorSetup />;
      case "Wacky Words":
        return <CreateWackyWordsSetup />;
      case "Draw It":
        return <CreateDrawItSetup />;
      case "Liars Dice":
        return <CreateLiarsDiceSetup />;
      case "Texas Hold Em":
        return <CreateTexasHoldEmSetup />;
      case "Cheat":
        return <CreateCheatSetup />;
      case "Ratscrew":
        return <CreateRatscrewSetup />;
      case "Battlesnakes":
        return <CreateBattlesnakesSetup />;
      case "Dice Wars":
        return <CreateDiceWarsSetup />;
      case "Connect Four":
        return <CreateConnectFourSetup />;
      case "Spot It":
        return <CreateSpotItSetup />;
      case "Battleship":
        return <CreateBattleshipSetup />;
      case "Chess":
        return <CreateChessSetup />;
      case "Bounce":
        return <CreateBounceSetup />;
      default:
        setGameType(defaultGameType);
        return null;
    }
  }

  return (
    <>
      <ContextualDrawerTrigger
        label="Choose game type"
        open={drawerOpen}
        onOpen={openDrawer}
      >
        <GameIcon gameType={gameType} size={24} />
      </ContextualDrawerTrigger>
      <ContextualDrawer
        title="Game type"
        open={drawerOpen}
        onClose={closeDrawer}
        onOpen={openDrawer}
      >
        <List>
          {ActiveGameTypes.map((game) => (
            <ListItemButton
              key={game}
              selected={gameType === game}
              onClick={() => handleListItemClick(game)}
            >
              <ListItemIcon>
                <GameIcon gameType={game} size={24} />
              </ListItemIcon>
              <ListItemText primary={game} />
            </ListItemButton>
          ))}
        </List>
      </ContextualDrawer>
      <Box>{CreatePage()}</Box>
    </>
  );
}
