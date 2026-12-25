import { authReturnPath, normalizeReturnPath } from "../shared/authReturnPath.js";
export { normalizeReturnPath };

export function welcomeUrlFor(returnTo, options = {}) {
  const params = new URLSearchParams();
  if (options.signup) params.set("signup", "1");
  else if (options.login) params.set("login", "1");
  const path = authReturnPath(returnTo);
  if (path) params.set("redirect", path);
  const query = params.toString();
  return `/welcome${query ? `?${query}` : ""}`;
}

export function welcomeRedirectTarget(search = "", fallback = "/play") {
  return authReturnPath(new URLSearchParams(search).get("redirect")) || fallback;
}

export function currentReturnPath(
  pathname = window.location.pathname,
  search = window.location.search,
  fallback = "/play"
) {
  if (pathname === "/welcome") return welcomeRedirectTarget(search, fallback);
  return normalizeReturnPath(pathname + search) || fallback;
}
