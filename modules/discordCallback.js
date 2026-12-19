/**
 * Callback URL registered with the Discord OAuth application.
 *
 * DISCORD_CALLBACK_URL, when set, is used as is. Otherwise the previous
 * behavior applies: a fixed local address when NODE_ENV contains
 * "development", and BASE_URL + /auth/discord/redirect everywhere else.
 */
function resolveDiscordCallbackUrl(env = process.env) {
  const override = String(env.DISCORD_CALLBACK_URL || "").trim();
  if (override) return override;

  if (String(env.NODE_ENV || "").includes("development")) {
    return "http://127.0.0.1:3000/auth/discord/redirect";
  }

  return env.BASE_URL + "/auth/discord/redirect";
}

module.exports = { resolveDiscordCallbackUrl };
