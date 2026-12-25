import { resolveDisplayNameColor } from "../../utils/accessibleNameColors.js";

// Props for <NameWithAvatar> that render a game player the way the player
// list does (avatar or anonymous deck avatar, name color, animated name
// color, font). With `square`, players who own and enabled the square avatar
// shape get a square avatar.
export function playerNameWithAvatarProps(
  player,
  { user, theme, square } = {}
) {
  if (!player) return { name: "?" };
  const accessibleNameColors = user?.settings?.accessibleNameColors;
  const anonymous = player.anonId !== undefined;
  return {
    id: anonymous ? undefined : player.userId,
    avatarId: anonymous ? player.anonId : player.userId,
    name: player.name,
    guest: anonymous ? undefined : player.guest === true ? true : undefined,
    avatar: player.avatar,
    isSquare: !anonymous && !!square && player.avatarShape === "square",
    color: resolveDisplayNameColor({
      accessibleNameColors,
      ignoreTextColor: user?.settings?.ignoreTextColor,
      rawNameColor: anonymous ? null : player.nameColor,
      autoContrastColor: user.autoContrastColor.bind(user),
      theme,
    }),
    nameColorSwatch:
      !anonymous && accessibleNameColors && player.nameColor
        ? player.nameColor
        : undefined,
    nameFont: anonymous ? undefined : player.nameFont,
    animatedNameColor: anonymous ? undefined : player.animatedNameColor,
    nameGradientColorA: anonymous ? undefined : player.nameGradientColorA,
    nameGradientColorB: anonymous ? undefined : player.nameGradientColorB,
    nameGradientColorC: anonymous ? undefined : player.nameGradientColorC,
  };
}
