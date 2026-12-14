-- Atomic verification and removal for one exact, unranked tutorial.
local id, host, port, mode = ARGV[1], ARGV[2], ARGV[3], ARGV[4]
local prefix = 'game:' .. id .. ':'
local suffixes = {'id', 'type', 'port', 'status', 'hostId', 'lobby', 'spectatorCount',
  'gameState', 'winnersInfo', 'lobbyName', 'players', 'spectators', 'dead', 'settings',
  'createTime', 'startTime', 'webhookPublished', 'reservations'}

if mode == 'verify-removed' then
  if redis.call('SISMEMBER', 'games', id) == 1 or redis.call('GET', 'user:' .. host .. ':game') == id then
    return 'still indexed'
  end
  for _, suffix in ipairs(suffixes) do
    if redis.call('EXISTS', prefix .. suffix) == 1 then return 'still has game keys' end
  end
  return 'removed'
end

if mode ~= 'apply' and mode ~= 'dry-run' then return redis.error_reply('Invalid cleanup mode') end
if redis.call('SISMEMBER', 'gameServers', port) == 1 then
  return redis.error_reply('Refusing cleanup: port is registered')
end
if redis.call('SISMEMBER', 'games', id) ~= 1 or redis.call('GET', prefix .. 'port') ~= port or
    redis.call('GET', prefix .. 'hostId') ~= host or redis.call('GET', prefix .. 'type') ~= 'Mafia' then
  return redis.error_reply('Refusing cleanup: exact game, host, type, or port mismatch')
end
local ok, settings = pcall(cjson.decode, redis.call('GET', prefix .. 'settings') or '')
if not ok or type(settings) ~= 'table' or settings.private ~= true or
    settings.ranked ~= false or settings.competitive ~= false or
    (settings.scheduled and settings.scheduled ~= 0) or
    settings.setup ~= 'tutorial-frontier-justice' or type(settings.tutorial) ~= 'table' or
    type(settings.tutorial.storyline) ~= 'string' or settings.tutorial.storyline == '' or
    redis.call('SISMEMBER', 'scheduledGames', id) == 1 then
  return redis.error_reply('Refusing cleanup: record is not an unscheduled private tutorial')
end

local users = redis.call('SMEMBERS', prefix .. 'players')
table.insert(users, host)
local memberships = {}
for _, user in ipairs(users) do
  local key = 'user:' .. user .. ':game'
  if redis.call('GET', key) == id then memberships[key] = true end
end
local count = 0
for key in pairs(memberships) do
  count = count + 1
  if mode == 'apply' then redis.call('DEL', key) end
end
if mode == 'apply' then
  redis.call('SREM', 'games', id)
  for _, suffix in ipairs(suffixes) do redis.call('DEL', prefix .. suffix) end
end
return {mode, count}
