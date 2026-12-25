import assert from "node:assert/strict";
import test from "node:test";
import { playerNameWithAvatarProps } from "../src/pages/Game/playerDisplay.js";

const theme = { palette: { mode: "dark" } };
const user = {
  settings: { accessibleNameColors: false, ignoreTextColor: false },
  autoContrastColor: (color) => color,
};

test("anonymous deck seats hide account name cosmetics and identity links", () => {
  const props = playerNameWithAvatarProps(
    {
      anonId: "deck-profile-1",
      userId: "account1",
      name: "Deck Name",
      avatar: "/decks/profile.webp",
      avatarShape: "square",
      nameColor: "#123456",
      nameFont: "slab",
      animatedNameColor: "rainbow",
      nameGradientColorA: "#111",
      nameGradientColorB: "#222",
      nameGradientColorC: "#333",
    },
    { user, theme, square: true },
  );
  assert.equal(props.id, undefined);
  assert.equal(props.avatarId, "deck-profile-1");
  assert.equal(props.isSquare, false);
  assert.equal(props.color, "");
  assert.equal(props.nameColorSwatch, undefined);
  assert.equal(props.nameFont, undefined);
  assert.equal(props.animatedNameColor, undefined);
  assert.equal(props.nameGradientColorA, undefined);
  assert.equal(props.nameGradientColorB, undefined);
  assert.equal(props.nameGradientColorC, undefined);
});

test("normal seats keep their name cosmetics", () => {
  const props = playerNameWithAvatarProps(
    {
      userId: "account1",
      name: "RealAccount",
      avatar: true,
      avatarShape: "square",
      nameColor: "#123456",
      nameFont: "slab",
      animatedNameColor: "rainbow",
    },
    { user, theme, square: true },
  );
  assert.equal(props.id, "account1");
  assert.equal(props.avatarId, "account1");
  assert.equal(props.isSquare, true);
  assert.equal(props.color, "#123456");
  assert.equal(props.nameFont, "slab");
  assert.equal(props.animatedNameColor, "rainbow");
});
