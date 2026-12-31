-- Watchtower by marksmanx
-- Players, warnings and the menu. The client only asks: every request is checked here, then by Watchtower.
Main = {}

local ready, warns, menus = {}, {}, {}   -- player -> page loaded; -> list of warnings; -> menu open
local function here(id) return GetPlayerName(id) ~= nil end

-- Warnings ----------------------------------------------------------------------
local function showWarn(id)
  local w = warns[id] and warns[id][1]
  if not w then Actions.hold(id, false) return end
  if not ready[id] then return end
  if not w.shown then w.shown = GetGameTimer() Link.event('warn_shown', id, { warnId = w.warnId }) end
  Actions.hold(id, true)
  TriggerClientEvent('wt:warn', id, { id = w.warnId, publicId = w.publicId, reason = w.reason, author = w.author, seconds = Link.config.warnHoldSeconds or 5, more = #warns[id] - 1 })
end

function Main.left(id) ready[id], warns[id], menus[id] = nil, nil, nil end

local function player(d)
  local id = tonumber(d.serverId)
  if not id or not here(id) then return nil, 'This player has left.' end
  return id
end
local orders = {
  announce = function(d) TriggerClientEvent('wt:announce', -1, { text = d.text, author = d.author, style = d.style }) return true end,
  message = function(d) local id, why = player(d) if not id then return false, why end TriggerClientEvent('wt:message', id, { text = d.text, author = d.author }) return true end,
  kick = function(d) local id, why = player(d) if not id then return false, why end DropPlayer(id, d.reason) return true end,
  heal = function(d) local id, why = player(d) if not id then return false, why end return Actions.heal(id) end,
  freeze = function(d) local id, why = player(d) if not id then return false, why end return Actions.freeze(id, d.on == true) end,
  warn = function(d)
    local id, why = player(d)
    if not id then return false, why end
    warns[id] = warns[id] or {}
    for _, w in ipairs(warns[id]) do if w.warnId == d.warnId then return true end end
    table.insert(warns[id], d)
    if not ready[id] then return false, 'Shown when the player has finished loading.' end
    showWarn(id)
    return true
  end,
}
for name, run in pairs(Door.orders) do orders[name] = run end

RegisterNetEvent('wt:ready', function() ready[source] = true showWarn(source) end, { debit = 2 })
RegisterNetEvent('wt:warn_ack', function(id)
  local src = source
  local w = warns[src] and warns[src][1]
  if not w or w.warnId ~= id or not w.shown then return end
  -- The time is measured here: the page of the player could lie.
  if GetGameTimer() - w.shown < (Link.config.warnHoldSeconds or 5) * 1000 - 250 then return showWarn(src) end
  table.remove(warns[src], 1)
  Link.event('warn_ack', src, { warnId = id })
  showWarn(src)
end, { debit = 2 })

-- Menu --------------------------------------------------------------------------
local function people(id)
  local me, list = GetEntityCoords(GetPlayerPed(id)), {}
  for _, p in ipairs(GetPlayers()) do
    p = tonumber(p)
    local s = Actions.of(p)
    list[#list + 1] = { id = p, name = GetPlayerName(p), ping = GetPlayerPing(p) or 0, distance = math.floor(#(me - GetEntityCoords(GetPlayerPed(p))) + 0.5), alive = Actions.alive(p), frozen = s.frozen == true, bucket = GetPlayerRoutingBucket(p) or 0 }
  end
  return list
end

RegisterNetEvent('wt:menu', function()
  local src = source
  CreateThread(function()
    local answer = Link.post('/menu', { source = src }, 5000)
    if not here(src) then return end
    if not answer then
      if Link.admins[Door.license(src) or ''] then TriggerClientEvent('wt:message', src, { text = 'Watchtower is not running, so the admin menu is closed. Known bans still apply.', author = 'Watchtower' }) end
      return
    end
    if not answer.allowed then return end   -- say nothing to players who have no access
    menus[src] = true
    TriggerClientEvent('wt:menu', src, { admin = answer.admin, master = answer.master, permissions = answer.permissions, templates = answer.templates, favorites = answer.favorites, facts = answer.players,
      caps = Actions.caps(), players = people(src), self = Actions.self(src), me = src, server = Link.config.serverName })
  end)
end, { debit = 2 })
RegisterNetEvent('wt:closed', function() menus[source] = nil end, { debit = 5 })

--- Only plain values, and few of them: a modified game can send anything.
local function clean(data)
  local out, n = {}, 0
  for k, v in pairs(type(data) == 'table' and data or {}) do
    local t = type(v)
    n = n + 1
    if n > 20 then break end
    if type(k) == 'string' and (t == 'boolean' or (t == 'string' and #v <= 2000) or (t == 'number' and v == v and math.abs(v) < 1e12)) then out[k] = v end
  end
  return out
end

RegisterNetEvent('wt:action', function(seq, action, target, data)
  local src = source
  if type(action) ~= 'string' or #action > 40 or type(seq) ~= 'number' then return end
  data = clean(data)
  target = tonumber(target)
  local function reply(ok, err, extra) if here(src) then TriggerClientEvent('wt:result', src, seq, { ok = ok and true or false, error = err, extra = extra, self = Actions.self(src) }) end end
  if not menus[src] then return reply(false, 'Open the menu again.') end
  CreateThread(function()
    local answer = Link.post('/action', { source = src, action = action, target = target, data = data }, 8000)
    if not answer then return reply(false, 'Watchtower is not answering.') end
    if not answer.ok then return reply(false, answer.error or 'Refused.') end
    local run = Actions.run[action]
    if not run and WT.Missing[action] then return reply(false, 'Awaiting ZexM Native. ' .. WT.Missing[action]) end
    if not run then   -- Watchtower did it: ban, warn, kick, message, favorites
      return reply(true, nil, { ban = answer.ban, favorites = answer.favorites })
    end
    if target and not here(target) then return reply(false, 'This player has left.') end
    local fine, ok, err, extra = pcall(run, src, target, data)
    if not fine then print(action .. ' failed: ' .. tostring(ok)) return reply(false, 'The resource had an error. See the console.') end
    reply(ok, err, extra)
  end)
end, { debit = 10 })

-- Loops -------------------------------------------------------------------------
CreateThread(function()   -- how late scripts run: ZexM has no tick time
  local late, worst, count, sent = 0, 0, 0, GetGameTimer()
  while true do
    local before = GetGameTimer()
    Wait(100)
    local over = math.max(0, GetGameTimer() - before - 100)
    late, worst, count = late + over, math.max(worst, over), count + 1
    local passed = GetGameTimer() - sent
    if passed >= 5000 then
      if Link.up then
        local state = { delay = late / count, worst = worst, interval = passed / 1000, resources = Journal.resources(), caps = Actions.caps(), players = Journal.players() }
        CreateThread(function() Link.flush(state) end)
      end
      late, worst, count, sent = 0, 0, 0, GetGameTimer()
    end
  end
end)
CreateThread(function() while true do Wait(1000) if Link.up then Link.flush() end end end)
CreateThread(function()
  while true do
    Wait(1500)
    for id in pairs(menus) do if here(id) then TriggerClientEvent('wt:people', id, people(id), Actions.self(id)) else menus[id] = nil end end
  end
end)
AddEventHandler('playerJoining', function() SetTimeout(5000, function() Actions.refreshNames() end) end)
function Actions.refreshNames() for _, p in ipairs(GetPlayers()) do if Actions.of(tonumber(p)).names then return Actions.names() end end end

print(('Watchtower %s by %s'):format(WT.version, WT.author))
Door.load()
if Link.ready then CreateThread(function() Link.run(orders) end)
else print('Not connected: open the Watchtower panel and run the installation of this server.') end
