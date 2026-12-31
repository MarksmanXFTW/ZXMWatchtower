-- Watchtower by marksmanx
-- What happens on the server, for the journal of Watchtower.
Journal = {}

function Journal.resources()
  local list = {}
  for i = 0, GetNumResources() - 1 do
    local name = GetResourceByFindIndex(i)
    if name then list[name] = GetResourceState(name) end
  end
  return list
end

function Journal.players()
  local list = {}
  for _, id in ipairs(GetPlayers()) do
    id = tonumber(id)
    local p, s = Actions.place(id) or { x = 0.0, y = 0.0, z = 0.0 }, Actions.of(id)
    list[#list + 1] = {
      id = id, ping = GetPlayerPing(id) or 0, bucket = GetPlayerRoutingBucket(id) or 0, x = p.x, y = p.y, z = p.z,
      alive = Actions.alive(id), frozen = s.frozen == true, refusals = SixM.GetPlayerRefusals and SixM.GetPlayerRefusals(id) or 0,
    }
  end
  return list
end

AddEventHandler('playerJoining', function()
  local id = source
  Link.event('join', id, nil, { name = GetPlayerName(id), identifiers = GetPlayerIdentifiers(id) })
end)
AddEventHandler('playerDropped', function(reason)
  local id = source
  Link.event('leave', id, { reason = tostring(reason or '') })
  Main.left(id)
  Actions.forget(id)
end)
AddEventHandler('chatMessage', function(player, _, text)
  player = tonumber(player)
  if player and player > 0 and type(text) == 'string' then Link.event('chat', player, { text = text:sub(1, 1000) }) end
end)
AddEventHandler('sixm:playerKilled', function(victim, shooter, hit)
  hit = type(hit) == 'table' and hit or {}
  Link.event('death', tonumber(victim), { killer = tonumber(shooter), weapon = hit.weaponName, distance = tonumber(hit.distance), cause = 'bullet' })
end)
AddEventHandler('sixm:playerDied', function(player, how)
  how = type(how) == 'table' and how or {}
  Link.event('death', tonumber(player), { killer = tonumber(how.killer), weapon = how.weapon and tostring(how.weapon), distance = tonumber(how.distance), cause = how.cause and tostring(how.cause) })
end)
AddEventHandler('sixm:explosion', function(player, what)
  Link.event('explosion', tonumber(player), { kind = type(what) == 'table' and what.type ~= nil and tostring(what.type) or nil })
end)
AddEventHandler('onServerResourceStart', function(name) if name ~= GetCurrentResourceName() then Link.event('resource', nil, { name = name, on = true }) end end)
AddEventHandler('onServerResourceStop', function(name) if name ~= GetCurrentResourceName() then Link.event('resource', nil, { name = name, on = false }) end end)
