const publicModActionNames = require("../data/publicModActionNames.json");
const publicModActionAliases = require("../data/publicModActionAliases.json");

// The public mod log is the set of actions the client can render, which is not
// quite the set of names written to the ModAction collection: a few actions are
// stored under a different name than the label the client offers for them.
// Aliases keep both vocabularies aligned in each direction, so filtering by a
// label finds the stored rows and stored rows go out under a label the client
// knows how to render.
const labelByStoredName = new Map();
for (const [label, storedNames] of Object.entries(publicModActionAliases)) {
  for (const storedName of storedNames) labelByStoredName.set(storedName, label);
}

const storedNames = Array.from(
  new Set([...publicModActionNames, ...labelByStoredName.keys()])
).sort();
const storedNameSet = new Set(storedNames);

// Reasons that are never public, even for a public action. Ban appeal vote
// justifications are for the admins only; none of the currently allowed rows
// can reach these branches, but older rows or future allowlist changes must
// not surface a stored justification.
const privateReasonActions = new Set(["Vote On Ban Appeal", "Ban Appeal Vote"]);

// Appeal decisions are public outcomes, not attributable to the deciding
// admin's ballot. New rows are stored without a modId; historical rows had the
// decisive voter's modId, so every public surface strips it by action name.
const systemActions = new Set(["Accept Ban Appeal", "Deny Ban Appeal"]);

function isSystemAction(actionName) {
  return systemActions.has(actionName);
}

function publicStoredNames() {
  return storedNames;
}

// Returns every stored name a public label stands for, or null when the label
// is not part of the public log.
function storedNamesForActionType(actionType) {
  const aliasTargets = publicModActionAliases[actionType];

  if (Array.isArray(aliasTargets) && aliasTargets.length) return aliasTargets;

  return storedNameSet.has(actionType) ? [actionType] : null;
}

// The label the client renders for a stored action name.
function displayName(actionName) {
  return labelByStoredName.get(actionName) || actionName;
}

// Rewrites a stored name to the label the client renders, leaving rows that
// need no mapping untouched (and still serializable by the route).
function toDisplayAction(action) {
  if (!action || !action.name || !labelByStoredName.has(action.name)) {
    return action;
  }

  const plain =
    typeof action.toJSON === "function" ? action.toJSON() : { ...action };
  plain.name = displayName(plain.name);
  return plain;
}

// Full public projection: private reasons are removed, system-attributed
// decisions lose any stored actor (including historical decisive-voter rows),
// and aliases are rewritten to the label the client renders.
function toPublicAction(action) {
  if (!action || !action.name) return action;
  const plain =
    typeof action.toJSON === "function" ? action.toJSON() : { ...action };
  if (privateReasonActions.has(plain.name)) delete plain.reason;
  if (systemActions.has(plain.name)) {
    delete plain.modId;
    delete plain.mod;
  }
  if (labelByStoredName.has(plain.name)) plain.name = displayName(plain.name);
  return plain;
}

function isReasonPrivate(actionName) {
  return privateReasonActions.has(actionName);
}

module.exports = {
  publicStoredNames,
  storedNamesForActionType,
  displayName,
  toDisplayAction,
  toPublicAction,
  isSystemAction,
  isReasonPrivate,
};
