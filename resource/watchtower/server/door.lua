-- Watchtower by marksmanx
-- Who may come in. Watchtower decides. When it is not running, the last known list does.
Door = {}

local bans, known = {}, {}   -- ban number -> ban; license -> true for people let in before
local mine = {}              -- licenses this resource is writing in ZexM's own list right now

local function load(key) local t = GetResourceKvpString(key) if not t then return nil end local ok, v = pcall(json.decode, t) return ok and v or nil end
local function saveBans() local l = {} for _, b in pairs(bans) do l[#l + 1] = b end SetResourceKvp('bans', json.encode(l)) end

function Door.load()
  for _, b in ipairs(load('bans') or {}) do bans[b.id] = b end
  for _, l in ipairs(load('known') or {}) do known[l] = true end
  Link.config = load('config') or {}
  for _, l in ipairs(load('admins') or {}) do Link.admins[l] = true end
end

function Door.license(id)
  for _, i in ipairs(GetPlayerIdentifiers(id)) do if i:sub(1, 8) == 'license:' then return i end end
end

function Door.findBan(ids)
  local now = os.time() * 1000
  for _, b in pairs(bans) do
    if not b.expiresAt or b.expiresAt > now then
      for _, i in ipairs(b.ids) do for _, mineId in ipairs(ids) do if i == mineId then return b end end end
    end
  end
end

local function left(b)
  if not b.expiresAt then return 'Never ends' end
  local s = math.max(60, b.expiresAt // 1000 - os.time())
  local d, h, m = s // 86400, s % 86400 // 3600, s % 3600 // 60
  if d > 0 then return ('Ends in %d d %d h'):format(d, h) end
  return h > 0 and ('Ends in %d h %d min'):format(h, m) or ('Ends in %d min'):format(m)
end

function Door.message(b)
  local lines = { 'You are banned from ' .. (Link.config.serverName or 'this server'), 'Ban ID: ' .. b.publicId, 'Reason: ' .. b.reason, left(b) }
  if (Link.config.appealUrl or '') ~= '' then lines[#lines + 1] = 'Appeal: ' .. Link.config.appealUrl end
  return table.concat(lines, '\n')
end

--- The answer without Watchtower: nil lets them in, a text refuses.
function Door.offline(ids)
  local b = Door.findBan(ids)
  if b then return Door.message(b) end
  local license
  for _, i in ipairs(ids) do if i:sub(1, 8) == 'license:' then license = i end end
  if license and Link.admins[license] then return nil end
  if Link.config.failClosed then return 'The server cannot check your access right now. Please try again in a few minutes.' end
  local mode = Link.config.whitelist or 'off'
  if mode == 'admin' then return 'The server is closed for maintenance.' end
  if mode ~= 'off' and not (license and known[license]) then return 'The server cannot check the whitelist right now. Please try again in a few minutes.' end
end

local function remember(ids)
  for _, i in ipairs(ids) do
    if i:sub(1, 8) == 'license:' and not known[i] then
      known[i] = true
      local l = {}
      for k in pairs(known) do if #l < 5000 then l[#l + 1] = k end end
      SetResourceKvp('known', json.encode(l))
    end
  end
end

AddEventHandler('playerConnecting', function(name, _, deferrals)
  local src = source
  deferrals.defer()   -- must come before any Wait
  CreateThread(function()
    local fine, err = pcall(function()
      local ids = GetPlayerIdentifiers(src)
      deferrals.update('Checking your access...')
      local answer = Link.post('/connect', { name = tostring(name), identifiers = ids }, 10000)
      if answer then
        if answer.allow then remember(ids) deferrals.done() else deferrals.done(answer.message) end
        return
      end
      local refuse = Door.offline(ids)
      if refuse then deferrals.done(refuse) else deferrals.done() end
    end)
    if not fine then
      print('Error at the door: ' .. tostring(err))
      deferrals.done('The server could not check your access. Please try again.')
    end
  end)
end)

-- ZexM's own ban list ---------------------------------------------------------
local function licenseOf(b) for _, i in ipairs(b.ids) do if i:sub(1, 8) == 'license:' then return i end end end
local function full(l) l = tostring(l) return l:sub(1, 8) == 'license:' and l or 'license:' .. l end

local function mirror(b)
  local license = licenseOf(b)
  if not license or not Link.config.mirrorBans or type(BanPlayer) ~= 'function' then return nil end
  local there = IsPlayerBanned(license)
  if type(there) == 'table' then return there.id end
  local minutes = b.expiresAt and math.max(1, math.ceil((b.expiresAt / 1000 - os.time()) / 60))
  mine[license] = true
  local ok, number = BanPlayer(license, minutes and ('%dm'):format(minutes) or 'perm', ('%s (%s)'):format(b.reason, b.publicId), b.author)
  mine[license] = nil
  if ok then return tonumber(number) end
  print('ZexM did not take the ban ' .. b.publicId .. ': ' .. tostring(number))
end

local function unmirror(engineId, ids)
  if type(UnbanPlayer) ~= 'function' then return true end
  local license = licenseOf({ ids = ids })
  local ok = true
  for _, e in ipairs(GetBans()) do
    if e.id == engineId or (license and full(e.license) == license) then mine[full(e.license)] = true ok = UnbanPlayer(e.id, 'Watchtower') mine[full(e.license)] = nil end
  end
  return ok
end

function Door.sync(list, lifted)
  bans = {}
  for _, b in ipairs(list) do bans[b.id] = b end
  saveBans()
  if not Link.config.mirrorBans or type(GetBans) ~= 'function' then return end
  CreateThread(function()
    for _, l in ipairs(lifted) do if unmirror(l.engineId, l.ids) then Link.event('mirrored', nil, { banId = l.id, engineId = 0 }) end end
    for _, b in ipairs(list) do if not b.engineId then local n = mirror(b) if n then Link.event('mirrored', nil, { banId = b.id, engineId = n }) end end end
    for _, e in ipairs(GetBans()) do if not Door.findBan({ full(e.license) }) then Door.report(e) end end
  end)
end

--- A ban made with another tool, such as the /ban of ZEX.
function Door.report(e)
  local ends = tonumber(e.ends) or 0
  if ends ~= 0 and ends <= os.time() then return end
  Link.event('engine_ban', nil, { license = full(e.license), reason = e.reason, author = e.author, seconds = ends ~= 0 and ends - os.time() or nil, engineId = e.id })
end
AddEventHandler('playerBanned', function(e)
  if type(e) == 'table' and e.license and Link.config.mirrorBans and not mine[full(e.license)] then Door.report(e) end
end)
AddEventHandler('playerUnbanned', function(e)
  if type(e) == 'table' and e.license and Link.config.mirrorBans and not mine[full(e.license)] then Link.event('engine_unban', nil, { license = full(e.license), engineId = e.id }) end
end)

Door.orders = {
  ['ban.add'] = function(b) bans[b.id] = b saveBans()
    if b.engineId then return true end   -- it comes from ZexM's own list. Writing it again would bring it back after an unban.
    return true, nil, { engineId = mirror(b) }
  end,
  ['ban.remove'] = function(b) bans[b.id] = nil saveBans() return unmirror(b.engineId, b.ids), 'ZexM kept its own copy of this ban.' end,
}
