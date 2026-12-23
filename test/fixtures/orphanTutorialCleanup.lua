-- Run from the repository root: lua test/fixtures/orphanTutorialCleanup.lua
-- No Redis connection: exercise the actual atomic script with controlled keys.
local cleanup = assert(loadfile('scripts/cleanup-orphan-tutorial.lua'))
local db, settings, writes
redis = {
  error_reply = function(message) return {err = message} end,
  call = function(cmd, key, value)
    if cmd == 'GET' then return db[key] or false end
    if cmd == 'EXISTS' then return db[key] ~= nil and 1 or 0 end
    if cmd == 'SISMEMBER' then return db[key] and db[key][value] and 1 or 0 end
    if cmd == 'SMEMBERS' then
      local members = {}
      for member in pairs(db[key] or {}) do table.insert(members, member) end
      return members
    end
    if cmd == 'DEL' then writes = writes + 1; db[key] = nil; return 1 end
    if cmd == 'SREM' then writes = writes + 1; db[key][value] = nil; return 1 end
    error('Unexpected redis command: ' .. cmd)
  end,
}
cjson = {decode = function(raw) assert(raw == 'settings fixture'); return settings end}

local function seed()
  writes = 0
  settings = {private = true, ranked = false, competitive = false,
    setup = 'tutorial-frontier-justice', tutorial = {storyline = 'cop'}}
  db = {games = {old = true, other = true}, gameServers = {},
    ['game:old:type'] = 'Mafia', ['game:old:hostId'] = 'host',
    ['game:old:port'] = '3010', ['game:old:settings'] = 'settings fixture',
    ['game:old:players'] = {host = true, bot = true, alreadyMoved = true},
    ['game:other:status'] = 'In Progress', ['user:host:game'] = 'old',
    ['user:bot:game'] = 'old', ['user:alreadyMoved:game'] = 'other'}
end

local function run(mode, id, host, port)
  ARGV = {id or 'old', host or 'host', port or '3010', mode}
  return cleanup()
end

seed()
local dry = run('dry-run')
assert(dry[1] == 'dry-run' and dry[2] == 2 and writes == 0)
print('PASS dry-run identifies exact pointers without writing')

for _, case in ipairs({
    function() db.gameServers['3010'] = true; return run('apply') end,
    function() return run('apply', 'missing') end,
    function() return run('apply', 'old', 'wrong-host') end,
    function() return run('apply', 'old', 'host', '3011') end,
    function() settings.tutorial = nil; return run('apply') end,
    function() settings.private = false; return run('apply') end,
    function() settings.ranked = true; return run('apply') end,
    function() settings.competitive = true; return run('apply') end,
    function() db.scheduledGames = {old = true}; return run('apply') end,
  }) do
  seed()
  assert(case().err and writes == 0 and db.games.old)
end
print('PASS registered port, wrong IDs/port and unrelated game kinds fail closed')

seed()
-- The host can acquire a new seat between dry-run and apply.
assert(run('dry-run')[2] == 2)
db['user:host:game'] = 'other'
local applied = run('apply')
assert(applied[1] == 'apply' and applied[2] == 1)
assert(run('verify-removed') == 'removed')
assert(db['user:bot:game'] == nil and db['user:host:game'] == 'other')
assert(db['user:alreadyMoved:game'] == 'other' and db.games.other)
assert(db['game:other:status'] == 'In Progress')
print('PASS apply/readback removes only the exact orphan and matching seat')
