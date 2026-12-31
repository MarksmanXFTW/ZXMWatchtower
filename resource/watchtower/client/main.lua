-- Watchtower by marksmanx
-- The page and the few things only the game of the player can do. Nothing is decided here.
local menu, warn, seq, waiting = false, nil, 0, {}

local function page(action, data) SendNUIMessage({ action = action, data = data }) end
local function focus()
  if warn or menu then SetNuiFocus(true, true) else SetNuiFocus(false, false) end
end
local closedAt = 0
local function closeMenu()
  if not menu then return end
  menu, closedAt = false, GetGameTimer()
  page('close')
  focus()
  TriggerServerEvent('wt:closed')
end

RegisterCommand('watchtower', function()
  if menu then closeMenu() elseif not warn and GetGameTimer() - closedAt > 300 then TriggerServerEvent('wt:menu') end   -- the page may have closed on the same key
end, false)
RegisterKeyMapping('watchtower', 'Watchtower: admin menu', 'keyboard', 'F9')

RegisterNetEvent('wt:menu', function(data) if warn then return end menu = true page('menu', data) focus() end)
RegisterNetEvent('wt:people', function(list, me) if menu then page('people', { players = list, self = me }) end end)
RegisterNetEvent('wt:announce', function(data) page('announce', data) end)
RegisterNetEvent('wt:message', function(data) page('message', data) end)
RegisterNetEvent('wt:warn', function(data)
  if menu then closeMenu() end
  warn = data
  page('warn', data)
  focus()
end)
RegisterNetEvent('wt:result', function(id, result) local cb = waiting[id] waiting[id] = nil if cb then cb(result) end end)

RegisterNUICallback('ready', function(_, cb) cb({ ok = true }) TriggerServerEvent('wt:ready') end)
RegisterNUICallback('close', function(_, cb) cb({ ok = true }) closeMenu() end)
RegisterNUICallback('warned', function(data, cb)
  cb({ ok = true })
  if warn and data.id == warn.id then warn = nil focus() TriggerServerEvent('wt:warn_ack', data.id) end
end)
RegisterNUICallback('where', function(_, cb)
  local p = GetEntityCoords(PlayerPedId())
  cb({ x = p.x, y = p.y, z = p.z, heading = GetEntityHeading(PlayerPedId()) })
end)
RegisterNUICallback('action', function(body, cb)
  local data = type(body.data) == 'table' and body.data or {}
  if body.action == 'tp.waypoint' then
    if not IsWaypointActive() then return cb({ ok = false, error = 'Place a waypoint on the map first.' }) end
    local p = GetBlipInfoIdCoord(GetFirstBlipInfoId(8))
    data = { x = p.x, y = p.y, z = p.z }
  end
  seq = seq + 1
  local mine = seq
  waiting[mine] = cb
  TriggerServerEvent('wt:action', mine, body.action, body.target, data)
  SetTimeout(12000, function() if waiting[mine] then waiting[mine] = nil cb({ ok = false, error = 'The server did not answer.' }) end end)
end)

-- The game can take the keyboard back, with Escape or a menu of its own.
AddEventHandler('sixm:focusLost', function(resource)
  if resource ~= GetCurrentResourceName() then return end
  if menu then closeMenu() end
end)
CreateThread(function()   -- a warning stays until it is accepted
  while true do
    Wait(warn and 400 or 1000)
    if warn and not IsNuiFocused() and not IsPauseMenuActive() then SetNuiFocus(true, true) page('warn', warn) end
  end
end)

local run = {}
RegisterNetEvent('wt:do', function(what, data) if run[what] then CreateThread(function() run[what](data) end) end end)

function run.teleport(d)
  local ped, z = PlayerPedId(), d.z
  if d.ground or not z then
    SetEntityCoords(ped, d.x, d.y, (z or 0.0) + 1.0)
    for _ = 1, 20 do   -- the ground is known once the place has loaded
      Wait(100)
      local found, ground = GetGroundZFor_3dCoord(d.x, d.y, 1000.0, false)
      if found then z = ground + 1.0 break end
    end
    if not z then return page('message', { text = 'No ground was found there.', author = 'Watchtower' }) end
  end
  SetEntityCoords(ped, d.x, d.y, z)
end
function run.spawn(d)
  local ped = PlayerPedId()
  local p = GetEntityCoords(ped)
  local vehicle, why = CreateVehicle(d.model, p.x, p.y, p.z, GetEntityHeading(ped), true, false)
  if not vehicle or vehicle == 0 then return page('message', { text = ('ZexM did not make "%s"%s.'):format(d.model, why and ': ' .. tostring(why) or ''), author = 'Watchtower' }) end
  SetPedIntoVehicle(ped, vehicle, -1)
end
local function myVehicle()
  local v = GetVehiclePedIsIn(PlayerPedId(), false)
  if v ~= 0 then return v end
  page('message', { text = 'Sit in a vehicle first.', author = 'Watchtower' })
end
function run.flip() local v = myVehicle() if v then SetVehicleOnGroundProperly(v) end end
function run.boost() local v = myVehicle() if v then SetVehicleForwardSpeed(v, math.min(GetEntitySpeed(v) + 25.0, 70.0)) end end
function run.drunk(d)
  ShakeGameplayCam('DRUNK_SHAKE', 1.0)
  Wait((tonumber(d.seconds) or 60) * 1000)
  StopGameplayCamShaking(false)
end

AddEventHandler('onResourceStop', function(name) if name == GetCurrentResourceName() then SetNuiFocus(false, false) StopGameplayCamShaking(true) end end)
