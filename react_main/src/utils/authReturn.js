// Safe return-to handling for sign-up/login prompts opened from a game link.
export function normalizeReturnPath(value) {
  if (typeof value !== "string") return null;
  if (
    value.length === 0 ||
    value.length > 2048 ||
    !value.startsWith("/") ||
    value.startsWith("//") ||
    value.includes("\\") ||
    /[\r\n]/.test(value)
  ) {
    return null;
  }
  return value;
}

export function welcomeUrlFor(returnTo, options = {}) {
  const params = new URLSearchParams();
  if (options.signup) params.set("signup", "1");
  const path = normalizeReturnPath(returnTo);
  if (path && !path.startsWith("/welcome")) params.set("redirect", path);
  const query = params.toString();
  return `/welcome${query ? `?${query}` : ""}`;
}

export function welcomeRedirectTarget(search = "", fallback = "/play") {
  const path = normalizeReturnPath(new URLSearchParams(search).get("redirect"));
  return path && !path.startsWith("/welcome") ? path : fallback;
}

export function currentReturnPath(
  pathname = window.location.pathname,
  search = window.location.search,
  fallback = "/play"
) {
  if (pathname === "/welcome") return welcomeRedirectTarget(search, fallback);
  return normalizeReturnPath(pathname + search) || fallback;
}
