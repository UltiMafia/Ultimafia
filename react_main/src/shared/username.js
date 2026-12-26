// Username rules shared by the sign-up flow (SignupProfile) and the guest
// name picker. Keep in sync with the server check in routes/auth.js
// (constants.maxUserNameLength and routeUtils.usernameRegex).
export const USERNAME_MAX_LENGTH = 20;
export const USERNAME_PATTERN = /^(?!.*[-_]{2})[\w-]{4,20}$/;
export const USERNAME_HELP =
  "4–20 characters. Use letters, numbers, and single hyphens or underscores.";
export const USERNAME_INVALID_MESSAGE =
  "Use 4–20 letters, numbers or single hyphens and underscores.";

export function isValidUsername(value) {
  return USERNAME_PATTERN.test(String(value || "").trim());
}
