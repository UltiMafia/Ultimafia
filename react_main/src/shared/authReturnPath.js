// Safe return-to handling for sign-up/login prompts opened from a game link.
function normalizeReturnPath(value) {
  if (typeof value !== "string") return null;
  if (
    value.length === 0 ||
    value.length > 2048 ||
    !value.startsWith("/") ||
    value.startsWith("//") ||
    value.includes("\\") ||
    /[\x00-\x1f\x7f]/.test(value)
  ) {
    return null;
  }
  return value;
}

function authReturnPath(value) {
  const path = normalizeReturnPath(value);
  return path && !path.startsWith("/welcome") ? path : null;
}

module.exports = { authReturnPath, normalizeReturnPath };
