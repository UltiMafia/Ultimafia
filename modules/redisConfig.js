/**
 * Options for the shared Redis client.
 *
 * REDIS_URL keeps working exactly as before (default redis://redis:6379).
 * REDIS_PASSWORD is an optional extra for hosts where the password is kept
 * out of the URL (for example a password with characters that would need URL
 * escaping, or a separate secrets file). It is only used when the URL does
 * not already carry credentials, so existing setups are unaffected.
 */
function buildRedisOptions(env = process.env) {
  const url = env.REDIS_URL || "redis://redis:6379";
  const options = { url };

  if (env.REDIS_PASSWORD) {
    let urlHasPassword = false;
    try {
      urlHasPassword = Boolean(new URL(url).password);
    } catch (e) {
      urlHasPassword = false;
    }
    if (!urlHasPassword) options.password = env.REDIS_PASSWORD;
  }

  return options;
}

module.exports = { buildRedisOptions };
