import React from "react";

export const gamesIcons = {
  Mafia: require("images/game_icons/Mafia.png"),
  Resistance: require("images/game_icons/Resistance.png"),
  Jotto: require("images/game_icons/Jotto.png"),
  Acrotopia: require("images/game_icons/Acrotopia.png"),
  "Secret Dictator": require("images/game_icons/SecretDictator.png"),
  "Wacky Words": require("images/game_icons/WackyWords.png"),
  "Draw It": require("images/game_icons/DrawIt.png"),
  "Liars Dice": require("images/game_icons/LiarsDice.png"),
  "Texas Hold Em": require("images/game_icons/TexasHoldEm.png"),
  Cheat: require("images/game_icons/Cheat.png"),
  Ratscrew: require("images/game_icons/Ratscrew.png"),
  Battlesnakes: require("images/game_icons/Battlesnakes.png"),
  "Connect Four": require("images/game_icons/ConnectFour.png"),
  "Dice Wars": require("images/game_icons/DiceWars.png"),
  "Spot It": require("images/game_icons/SpotIt.png"),
  Battleship: require("images/game_icons/Battleship.png"),
  Chess: require("images/game_icons/Chess.png"),
  Bounce: require("images/game_icons/Bounce.png"),
};

export default function GameIcon(props) {
  const gameType = props.gameType;
  const size = props.size;

  return (
    <img
      className="game-icon pixel-art"
      src={gamesIcons[gameType]}
      alt={gameType}
      width={size}
      height={size}
    />
  );
}
