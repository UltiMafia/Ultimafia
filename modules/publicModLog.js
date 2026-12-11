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

// Reasons that are never public, even for a public action. Ban appeal votes are
// for the admins only, so older entries that stored a vote justification as the
// reason must not surface it.
const privateReasonActions = new Set(["Vote On Ban Appeal", "Ban Appeal Vote"]);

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

function isReasonPrivate(actionName) {
  return privateReasonActions.has(actionName);
}

module.exports = {
  publicStoredNames,
  storedNamesForActionType,
  displayName,
  toDisplayAction,
  isReasonPrivate,
};
