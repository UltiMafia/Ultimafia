import React from "react";
import coin from "images/umcoin.png";

export default function CoinIcon({ size = 16, alt = "Coins", style }) {
  return (
    <img
      className="um-coin pixel-art"
      src={coin}
      alt={alt}
      style={{ width: size, height: size, verticalAlign: "middle", flexShrink: 0, ...style }}
    />
  );
}
