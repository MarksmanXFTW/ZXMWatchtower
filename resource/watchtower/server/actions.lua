-- Watchtower by marksmanx
-- Everything the in-game menu and the panel can do to a player, a vehicle or the world.
-- An action from the menu runs only after Watchtower has checked the permission of the admin.
Actions = {}

local state = {}      -- player -> { noclip, god, invisible, names, spectate, frozen, back }
local world = { frozen = false }
local function of(id) state[id] = state[id] or { back = {} } return state[id] end
Actions.of = of

local function find(path)
  local v = _ENV
  for part in path:gmatch('[^.]+') do if type(v) ~= 'table' then return nil end v = v[part] end
  return type(v) == 'function' and v or nil
end
local function on(name) return GetConvar(name, '0') == '1' end
local function zexFuel() return GetResourceState('zex_fuel') == 'started' end

function Actions.caps()
  local caps = {}
  for key, t in pairs(WT.Tools) do
    if t.fn and not find(t.fn) then caps[key] = { state = 'missing', note = 'This version of ZexM does not have ' .. t.fn .. '.' }
    elseif t.set and not on(t.set) then caps[key] = { state = 'setting_off', setting = t.set .. ' 1', note = t.note }
    elseif t.also and not on(t.also) then caps[key] = { state = 'setting_off', setting = t.also .. ' 1', note = t.note }
    else caps[key] = { state = 'ready', note = t.note } end
  end
  for key, why in pairs(WT.Missing) do caps[key] = { state = 'missing', note = why } end
  if zexFuel() then caps['vehicle.refuel'] = { state = 'ready', note = 'Uses zex_fuel.' } end
  return caps
end

-- The words ZexM answers with, in plain English.
local WHY = {
  gone = 'This player is not here, or is still loading.', in_vehicle = 'Get out of the vehicle first.', dead = 'This does not work while dead.',
  spectating = 'Stop watching first.', flying = 'Turn NoClip off first.', landing = 'You are still landing.', not_flying = 'NoClip was already off.',
  other_instance = 'This player is in another dimension.', self = 'You cannot watch yourself.', watched = 'Someone is already watching this player.',
  target_spectating = 'This player is watching someone.', returning = 'You are still coming back.', not_spectating = 'You were not watching anyone.',
  cannot_hide = 'ZexM could not hide you.', disabled = 'This is turned off in config.cfg.', too_big = 'This area is too big.', coords = 'These coordinates are not valid.',
}
--- Calls a ZexM function and turns its answer into: done, reason.
local function call(path, ...)
  local f = find(path)
  if not f then return false, 'Awaiting ZexM Native.' end
  local fine, ok, why = pcall(f, ...)
  if not fine then print(path .. ' failed: ' .. tostring(ok)) return false, 'ZexM had an error. See the console.' end
  if ok == false then return false, WHY[why] or (why and 'ZexM refused: ' .. tostring(why)) or 'ZexM refused.' end
  return true
end
local function tell(id, what, data) TriggerClientEvent('wt:do', id, what, data or {}) end

function Actions.alive(id) return (GetEntityHealth(GetPlayerPed(id)) or 200) > 0 end
local function place(id)
  local p = GetEntityCoords(GetPlayerPed(id))
  return p and { x = p.x + 0.0, y = p.y + 0.0, z = p.z + 0.0 }
end
Actions.place = place

function Actions.teleport(id, x, y, z, heading, ground)
  local done, why = call('SixM.TeleportPlayer', id, x, y, z or 0.0, { heading = heading, ground = ground or nil, fade = true })
  if done then return true end
  if why == WHY.gone or why == WHY.coords then return false, why end
  if not ground then done = call('SixM.TeleportPlayer', id, x, y, z) end   -- without the options, which need 6m_natives_joueur
  if done then return true end
  -- ZexM refuses the player who hosts from their own game: their game does it.
  call('SixM.AllowPlayerTeleport', id, x, y, z or 0.0)
  tell(id, 'teleport', { x = x, y = y, z = z, ground = ground })
  return true
end
local function remember(id)
  local b, p = of(id).back, place(id)
  if p then b[#b + 1] = p end
  if #b > 10 then table.remove(b, 1) end
end

function Actions.heal(id)
  local function revive()
    if GetResourceState('zexframework') == 'started' then pcall(function() exports.zexframework:AllowRevive(id) end) end
    return call('SixM.RevivePlayer', id, { health = 100, fade = true })
  end
  if not Actions.alive(id) then return revive() end
  return call('SixM.SetPlayerHealth', id, 100, function(how) if how == 'dead' then revive() end end)
end
function Actions.freeze(id, frozen)
  local ok, why = call('SixM.SetPlayerFrozen', id, frozen or of(id).warned == true)
  if ok then of(id).frozen = frozen end
  return ok, why
end
--- A warning also holds the player in place, without touching a freeze made by an admin.
function Actions.hold(id, held) of(id).warned = held if on('6m_natives_joueur') then call('SixM.SetPlayerFrozen', id, held or of(id).frozen == true) end end

-- Names and numbers above the heads, for the admins who asked.
function Actions.names()
  local viewers = {}
  for id, s in pairs(state) do if s.names then viewers[#viewers + 1] = id end end
  local ok, why = true, nil
  for _, id in ipairs(GetPlayers()) do
    id = tonumber(id)
    local a, b
    if #viewers > 0 then a, b = call('SixM.SetPlayerNameTag', id, { text = ('[%d] %s'):format(id, GetPlayerName(id) or ''), health = true, viewers = viewers }) else a, b = call('SixM.SetPlayerNameTag', id) end
    if not a then ok, why = a, b end
  end
  return ok, why
end

local function number(v, low, high) v = tonumber(v) if v and v == v and v >= low and v <= high then return v + 0.0 end end
local function toggle(id, key, wanted, path, ...)
  local ok, why = call(path, id, wanted, ...)
  if ok then of(id)[key] = wanted end
  return ok, why
end

--- The vehicle the admin sits in, or the closest one within 8 m. Gives its shared number.
local function vehicle(id)
  local ped = GetPlayerPed(id)
  local v = GetVehiclePedIsIn(ped, false)
  if v and v ~= 0 then return v, true end
  local p, best, near = GetEntityCoords(ped), nil, 8.0
  for _, n in ipairs(SixM.GetNetworkVehicles()) do
    local d = #(p - vector3(n.x, n.y, n.z))
    if d < near then best, near = n.id, d end
  end
  return best
end
local NO_CAR = 'Sit in a vehicle, or stand next to one.'

-- Only names that the ZexM docs list as checked in the game.
local WEATHER = { am_clear_cool = true, am_highpressure_cool = true, am_mixed = true, am_overcast_light = true, am_overcast_bright = true, am_haze = true, am_misty = true, am_fog = true, am_drizzle = true, am_rain = true, am_heavyshowera = true, am_thunder_lightning = true, sandstorm = true }

-- run[action](admin, target, data) -> done, reason, extra
Actions.run = {
  ['self.noclip'] = function(id, _, d) return toggle(id, 'noclip', d.on == true, 'SixM.SetPlayerNoclip', { speed = number(d.speed, 0.1, 10) or 1.0, hidden = d.hidden == true }) end,
  ['self.god'] = function(id, _, d) return toggle(id, 'god', d.on == true, 'SixM.SetPlayerInvincible') end,
  ['self.invisible'] = function(id, _, d) return toggle(id, 'invisible', d.on == true, 'SixM.HidePlayer') end,
  ['self.heal'] = function(id) return Actions.heal(id) end,
  ['self.names'] = function(id, _, d)
    of(id).names = d.on == true
    local ok, why = Actions.names()
    if not ok then of(id).names = false end
    return ok, why
  end,
  ['self.bucket'] = function(id, _, d)
    local n = number(d.bucket, 0, 65535)
    if not n then return false, 'Choose a dimension from 0 to 65535.' end
    return call('SetPlayerRoutingBucket', id, math.floor(n))
  end,
  ['tp.waypoint'] = function(id, _, d)
    local x, y = number(d.x, -20000, 20000), number(d.y, -20000, 20000)
    if not x or not y then return false, 'Place a waypoint on the map first.' end
    remember(id)
    return Actions.teleport(id, x, y, number(d.z, -2000, 5000), nil, true)
  end,
  ['tp.coords'] = function(id, _, d)
    local x, y, z = number(d.x, -20000, 20000), number(d.y, -20000, 20000), number(d.z, -2000, 5000)
    if not x or not y or not z then return false, 'These coordinates are not valid.' end
    remember(id)
    return Actions.teleport(id, x, y, z, number(d.heading, -360, 360))
  end,
  ['tp.back'] = function(id)
    local p = table.remove(of(id).back)
    if not p then return false, 'There is no earlier place to go back to.' end
    return Actions.teleport(id, p.x, p.y, p.z)
  end,
  ['vehicle.spawn'] = function(id, _, d)
    if type(d.model) ~= 'string' or not d.model:match('^[%w_%-]+$') or #d.model > 40 then return false, 'This is not a vehicle name.' end
    tell(id, 'spawn', { model = d.model:lower() })
    return true
  end,
  ['vehicle.repair'] = function(id) local v = vehicle(id) if not v then return false, NO_CAR end return call('SixM.RepairVehicle', v) end,
  ['vehicle.delete'] = function(id) local v = vehicle(id) if not v then return false, NO_CAR end return call('SixM.DeleteNetworkEntity', v) end,
  ['vehicle.flip'] = function(id) tell(id, 'flip') return true end,
  ['vehicle.boost'] = function(id)
    -- Tell the movement check of ZexM that this speed is wanted. The docs name both words.
    if not SixM.SetPlayerAuthority(id, 'speed', 10) then SixM.SetPlayerAuthority(id, 'vitesse', 10) end
    tell(id, 'boost')
    return true
  end,
  ['vehicle.refuel'] = function(id)
    if not zexFuel() then return false, 'Awaiting ZexM Native.' end
    local v = vehicle(id)
    if not v then return false, NO_CAR end
    local fine, ok = pcall(function() return exports.zex_fuel:SetFuel(v, 100) end)
    if not fine or ok == false then return false, 'zex_fuel refused.' end
    return true
  end,
  ['world.clear'] = function(id, _, d)
    local radius = number(d.radius, 5, 500)
    if not radius then return false, 'Choose a radius from 5 to 500 metres.' end
    local p = GetEntityCoords(GetPlayerPed(id))
    local ok, why = call('ClearArea', p, radius, 0)
    if not ok or d.vehicles ~= true then return ok, why end
    local removed = 0
    for _, n in ipairs(SixM.GetNetworkVehicles()) do   -- empty ones only
      if #(p - vector3(n.x, n.y, n.z)) <= radius and next(SixM.GetVehicleOccupants(n.id) or {}) == nil and SixM.DeleteNetworkEntity(n.id) then removed = removed + 1 end
    end
    return true, nil, { removed = removed }
  end,
  ['world.time'] = function(_, _, d)
    local h, m = number(d.hour, 0, 23), number(d.minute or 0, 0, 59)
    if not h or not m then return false, 'This is not a time.' end
    return call('SixM.SetWorldTime', math.floor(h), math.floor(m))
  end,
  ['world.freeze_time'] = function(_, _, d) local ok, why = call('SixM.FreezeWorldTime', d.on == true) if ok then world.frozen = d.on == true end return ok, why end,
  ['world.weather'] = function(_, _, d) if not WEATHER[d.name] then return false, 'Unknown weather.' end return call('SixM.SetWorldWeather', d.name, 15) end,
  ['all.heal'] = function()
    local n, why = 0, nil
    for _, id in ipairs(GetPlayers()) do local ok, w = Actions.heal(tonumber(id)) if ok then n = n + 1 else why = w end end
    if n == 0 then return false, why or 'Nobody is connected.' end
    return true, nil, { count = n }
  end,
  ['player.goto'] = function(id, target)
    local p = place(target)
    if not p then return false, WHY.gone end
    remember(id)
    local there = GetPlayerRoutingBucket(target)
    if there ~= GetPlayerRoutingBucket(id) then SetPlayerRoutingBucket(id, there) end
    return Actions.teleport(id, p.x + 1.0, p.y + 1.0, p.z)
  end,
  ['player.bring'] = function(id, target)
    local p = place(id)
    if not p then return false, WHY.gone end
    remember(target)
    local here = GetPlayerRoutingBucket(id)
    if here ~= GetPlayerRoutingBucket(target) then SetPlayerRoutingBucket(target, here) end
    return Actions.teleport(target, p.x + 1.0, p.y + 1.0, p.z)
  end,
  ['player.spectate'] = function(id, target, d)
    if d.on == false then local ok, why = call('SixM.SetPlayerSpectate', id) if ok then of(id).spectate = nil end return ok, why end
    local ok, why = call('SixM.SetPlayerSpectate', id, target)
    if ok then of(id).spectate = target end
    return ok, why
  end,
  ['player.freeze'] = function(_, target, d) return Actions.freeze(target, d.on == true) end,
  ['player.heal'] = function(_, target) return Actions.heal(target) end,
  ['player.drunk'] = function(_, target)
    local ok, why = call('SixM.SetPlayerWalkStyle', target, 'drunk')
    if not ok then return ok, why end
    tell(target, 'drunk', { seconds = 60 })
    local round = (of(target).drunk or 0) + 1
    of(target).drunk = round
    SetTimeout(60000, function() if state[target] and state[target].drunk == round then call('SixM.SetPlayerWalkStyle', target, nil) end end)
    return true
  end,
  ['player.fire'] = function(_, target)
    local ped = GetPlayerPed(target)
    local ok, why = call('SixM.StartEntityFire', ped)
    if ok then SetTimeout(8000, function() if GetPlayerName(target) then call('SixM.StopEntityFire', GetPlayerPed(target)) end end) end
    return ok, why
  end,
}

function Actions.self(id)
  local s = of(id)
  return { noclip = s.noclip == true, god = s.god == true, invisible = s.invisible == true, names = s.names == true, spectate = s.spectate or nil, back = #s.back,
    bucket = GetPlayerRoutingBucket(id) or 0, timeFrozen = world.frozen }
end
function Actions.forget(id)
  local names = state[id] and state[id].names
  state[id] = nil
  for _, s in pairs(state) do if s.spectate == id then s.spectate = nil end end
  if names then Actions.names() end
end

AddEventHandler('sixm:spectateStopped', function(watcher) watcher = tonumber(watcher) if watcher and state[watcher] then state[watcher].spectate = nil end end)
