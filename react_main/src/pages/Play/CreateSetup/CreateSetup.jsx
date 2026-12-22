import React, { useState, useEffect, useContext } from "react";
import { Route, Routes, useLocation } from "react-router-dom";
import { ViewNavigate as Navigate, useViewNavigate as useNavigate } from "hooks/useViewActivity";
import {
  SwipeableDrawer,
  List,
  ListItem,
  ListItemText,
  ListItemIcon,
  IconButton,
  Box,
  Paper,
  Typography,
  useTheme,
  ListItemButton,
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

import { ActiveGameTypes, DisabledGameTypes } from "Constants";
import { UserContext } from "Contexts";
import GameIcon from "components/GameIcon";

export default function CreateSetup(props) {
  const user = useContext(UserContext);
  const theme = useTheme();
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
      <Paper sx={{ p: 3, maxWidth: 560, mx: "auto", mt: 4 }}>
        <Typography variant="h6" gutterBottom>
          Setups are for accounts
        </Typography>
        <Typography variant="body2" color="text.secondary">
          Guests can host games using existing setups, but creating or editing
          setups requires an account.
        </Typography>
      </Paper>
    );
  }

  const toggleDrawer = (open) => (event) => {
    if (
      event &&
      event.type === "keydown" &&
      (event.key === "Tab" || event.key === "Shift")
    ) {
      return;
    }
    setDrawerOpen(open);
  };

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
      default:
        setGameType(defaultGameType);
        return null;
    }
  }

  return (
    <>
      <IconButton
        edge="start"
        color="inherit"
        aria-label="menu"
        onClick={toggleDrawer(true)}
        sx={{
          position: "fixed",
          top: "50%",
          left: 0,
          zIndex: 1201,
          visibility: drawerOpen ? "hidden" : "visible",
          backgroundColor: theme.palette.secondary.main,
          padding: "8px",
          borderRadius: "50%",
          boxShadow: "0px 2px 4px rgba(0, 0, 0, 0.2)",
        }}
      >
        <GameIcon gameType={gameType} size={30} />
      </IconButton>
      <Paper
        onClick={toggleDrawer(true)}
        sx={{
          position: "fixed",
          top: 0,
          left: 0,
          height: "100%",
          width: "10px",
          backgroundColor: "transparent",
          zIndex: 1200,
          cursor: "pointer",
        }}
      />
      <SwipeableDrawer
        anchor="left"
        open={drawerOpen}
        onClose={toggleDrawer(false)}
        onOpen={toggleDrawer(true)}
        sx={{
          width: 240,
          flexShrink: 0,
          [`& .MuiDrawer-paper`]: { width: 240, boxSizing: "border-box" },
        }}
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
      </SwipeableDrawer>
      <Box>{CreatePage()}</Box>
    </>
  );
}
