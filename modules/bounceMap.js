const models = require("../db/models");
const {
  DEFAULT_MAP_IDS, MAX_MAP_CODE_LENGTH, decodeMapCode, encodeMapCode, isSavedMapId, resolveMap, validateMap,
} = require("../shared/bounceMaps");

function withCreator(query) {
  return query
    .select("id creator name description code listed revision updated -_id")
    .populate("creator", "id name -_id")
    .lean();
}

// Library links, hosting and in-lobby selection share the same visibility rule.
async function getSavedMap(id, userId) {
  if (!isSavedMapId(id)) return null;
  const entry = await withCreator(models.BounceMap.findOne({ id }));
  if (!entry?.creator || (!entry.listed && entry.creator.id !== userId)) return null;
  return entry;
}

// Snapshot the geometry at selection time. Edits or deletion during a game
// cannot change what the players see or what the next round simulates.
function resolveSelection({ mapId, mapCode, map, revision }, userId) {
  if (isSavedMapId(mapId)) {
    return getSavedMap(mapId, userId).then((entry) => {
      if (!entry) return { ok: false, error: "That map is private or no longer available." };
      if (revision !== undefined && entry.revision !== revision) {
        return { ok: false, error: "This map changed. Choose it again to see the new version." };
      }
      const result = decodeMapCode(entry.code);
      if (!result.ok) return result;
      result.map.author = entry.creator.name;
      const snapshot = encodeMapCode(result.map);
      if (snapshot.length > MAX_MAP_CODE_LENGTH) return { ok: false, error: "Map code is too large." };
      return { ...result, mapId, mapCode: snapshot };
    });
  }
  if (mapId && mapId !== "custom") {
    if (!DEFAULT_MAP_IDS.includes(mapId)) return { ok: false, error: "Invalid map selection." };
    return { ...resolveMap(mapId), mapId, mapCode: "" };
  }
  const result = map ? validateMap(map) : decodeMapCode(mapCode);
  if (!result.ok) return result;
  return { ...result, mapId: "custom", mapCode: encodeMapCode(result.map) };
}

module.exports = { withCreator, getSavedMap, resolveSelection };
