const urlParser = require("url");

/**
 * Options for the shared Redis client.
 *
 * REDIS_URL keeps working exactly as before (default redis://redis:6379).
 * REDIS_PASSWORD is an optional extra for hosts where the password is kept
 * out of the URL (for example a password with characters that would need URL
 * escaping, or a separate secrets file). It is only used when the URL does
 * not already carry credentials, so existing setups are unaffected.
 *
 * node_redis 3.1.2 reads a password from URL userinfo (`redis://:pass@host`)
 * and from the query string (`?password=...`). Either form counts as
 * URL-provided so REDIS_PASSWORD is not also set; the client throws
 * RangeError when those two values differ.
 */

// Match node_redis 3.1.2: URL.parse(url, true, true) copies query keys onto
// client options. Query values are decoded, extra params are ignored here,
// and the `password` key is case-sensitive.
function urlHasQueryPassword(url) {
  try {
    const parsed = urlParser.parse(url, true, true);
    return Boolean(
      parsed.query &&
        Object.prototype.hasOwnProperty.call(parsed.query, "password")
    );
  } catch (e) {
    return false;
  }
}

function urlHasPassword(url) {
  try {
    if (new URL(url).password) return true;
  } catch (e) {
    // Keep checking the query; node_redis uses the legacy parser.
  }
  return urlHasQueryPassword(url);
}

function buildRedisOptions(env = process.env) {
  const url = env.REDIS_URL || "redis://redis:6379";
  const options = { url };

  if (env.REDIS_PASSWORD) {
    if (!urlHasPassword(url)) options.password = env.REDIS_PASSWORD;
  }

  return options;
}

module.exports = { buildRedisOptions };
