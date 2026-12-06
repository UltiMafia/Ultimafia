/**
 * Controls the local-development convenience that grants every new signup
 * the Owner group (and sets user.dev).
 *
 * It used to be implied by NODE_ENV containing the substring "development"
 * (for example development_docker), which is easy to carry onto a shared or
 * public host by accident. It now needs an explicit DEV_AUTO_OWNER opt-in,
 * and it never runs when NODE_ENV is production, even if the flag is set.
 * Production deployments (NODE_ENV=production) behave exactly as before.
 */
function envFlagOn(name) {
  const v = String(process.env[name] || "")
    .trim()
    .toLowerCase();
  return v === "1" || v === "true" || v === "yes" || v === "on";
}

function isProductionEnv(nodeEnv) {
  const env = nodeEnv === undefined ? process.env.NODE_ENV : nodeEnv;
  return String(env || "") === "production";
}

function shouldAutoGrantOwner(nodeEnv) {
  const env = nodeEnv === undefined ? process.env.NODE_ENV : nodeEnv;
  if (isProductionEnv(env)) return false;
  return envFlagOn("DEV_AUTO_OWNER");
}

module.exports = {
  envFlagOn,
  isProductionEnv,
  shouldAutoGrantOwner,
};
