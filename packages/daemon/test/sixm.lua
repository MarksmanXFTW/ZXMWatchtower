-- Watchtower by marksmanx
-- A small stand-in for the ZexM server, for tests. It records what the resource asks for.
local threads, handlers, net, timers, now = {}, {}, {}, {}, 0
calls, sent, players, kvp, convars, prints, engineBans, entities = {}, {}, {}, {}, {}, {}, {}, {}
local function note(name, ...) calls[#calls + 1] = { name = name, args = { ... } } return true end
function CreateThread(f) threads[#threads + 1] = { co = coroutine.create(f), at = 0 } end
function Wait(ms) coroutine.yield(ms or 0) end
function SetTimeout(ms, f) CreateThread(function() Wait(ms) f() end) end
function GetGameTimer() return clock() end
function print(...) local t = {} for _, v in ipairs({ ... }) do t[#t + 1] = tostring(v) end prints[#prints + 1] = table.concat(t, ' ') end
function AddEventHandler(name, f) handlers[name] = handlers[name] or {} table.insert(handlers[name], f) end
function TriggerEvent(name, ...) for _, f in ipairs(handlers[name] or {}) do f(...) end end
function RegisterNetEvent(name, f, rules) assert(rules and rules.debit, name .. ' has no limit') net[name] = f end
function TriggerClientEvent(name, id, ...) sent[#sent + 1] = { name = name, id = id, args = { ... } } end
function raise(name, src, ...) source = src for _, f in ipairs(handlers[name] or {}) do f(...) end end
function fromClient(name, src, ...) source = src net[name](...) end
json = { encode = jsonEncode, decode = jsonDecode }
os.getenv = function(k) return env[k] end
function GetConvar(k, d) return convars[k] or d end
function SetResourceKvp(k, v) kvp[k] = v end
function GetResourceKvpString(k) return kvp[k] end
function GetCurrentResourceName() return 'watchtower' end
function GetInvokingResource() return invoker end
function GetNumResources() return 2 end
function GetResourceByFindIndex(i) return ({ [0] = 'chat', 'watchtower' })[i] end
function GetResourceState(n) return (n == 'chat' or n == 'watchtower') and 'started' or 'missing' end
function GetPlayers() local l = {} for id in pairs(players) do l[#l + 1] = tostring(id) end table.sort(l) return l end
function GetPlayerName(id) id = tonumber(id) return players[id] and players[id].name end
function GetPlayerIdentifiers(id) return players[tonumber(id)] and players[tonumber(id)].ids or {} end
function GetPlayerPing() return 30 end
function GetPlayerPed(id) return tonumber(id) end
function GetEntityHealth(id) return players[id] and players[id].dead and 0 or 200 end
local V = {} V.__index = V V.__sub = function(a, b) return vector3(a.x - b.x, a.y - b.y, a.z - b.z) end V.__len = function(a) return math.sqrt(a.x ^ 2 + a.y ^ 2 + a.z ^ 2) end
function vector3(x, y, z) return setmetatable({ x = x, y = y, z = z }, V) end
function GetEntityCoords(id) local p = players[id] or {} return vector3(p.x or 0.0, p.y or 0.0, p.z or 0.0) end
function GetVehiclePedIsIn(id) return players[id] and players[id].car or 0 end
function GetPlayerRoutingBucket(id) return players[tonumber(id)] and players[tonumber(id)].bucket or 0 end
function SetPlayerRoutingBucket(id, b) players[id].bucket = b return note('SetPlayerRoutingBucket', id, b) end
function ClearArea(...) note('ClearArea', ...) end   -- answers nothing when it works, as in the docs
function DropPlayer(id, why) note('DropPlayer', id, why) if players[id] then raise('playerDropped', id, why) players[id] = nil end end
function GetBans() return engineBans end
function IsPlayerBanned(l) for _, b in ipairs(engineBans) do if b.license == l then return b end end return false end
function BanPlayer(who, duration, reason, author) assert(coroutine.isyieldable(), 'BanPlayer needs a thread') nextBan = (nextBan or 0) + 1 local b = { id = nextBan, license = who, reason = reason, author = author, ends = 0, duration = duration } engineBans[#engineBans + 1] = b raise('playerBanned', 0, b) return true, b.id end
function UnbanPlayer(id) for i, b in ipairs(engineBans) do if b.id == id then table.remove(engineBans, i) raise('playerUnbanned', 0, b) return true end end return false, 'unknown' end
SixM = setmetatable({}, { __index = function(_, k)
  if k == 'GetNetworkVehicles' then return function() return entities end end
  if k == 'GetVehicleOccupants' then return function(id) return id == 77 and { [0] = 1 } or {} end end
  if k == 'GetPlayerRefusals' then return function() return 0 end end
  if missing and missing[k] then return nil end
  return function(...) note(k, ...) if refuse and refuse[k] then return false, refuse[k] end return true end
end })
shared = {}   -- what the resource shares with exports(name, fn)
exports = setmetatable({}, { __call = function(_, name, fn) shared[name] = fn end })
local http, n = {}, 0
function PerformHttpRequest(url, cb, method, body, headers) n = n + 1 http[n] = cb httpStart(n, url, body, headers.Authorization) end
function tick()
  while true do local id, status, text = httpNext() if not id or id == 0 then break end local cb = http[id] http[id] = nil cb(status, text, {}, '') end
  local t, keep = clock(), {}
  local run = threads threads = {}
  for _, th in ipairs(run) do
    if t >= th.at then local ok, ms = coroutine.resume(th.co) if not ok then error(ms .. '\n' .. debug.traceback(th.co)) end th.at = t + (ms or 0) end
    if coroutine.status(th.co) ~= 'dead' then keep[#keep + 1] = th end
  end
  for _, th in ipairs(threads) do keep[#keep + 1] = th end
  threads = keep
end
function connect(name, ids) local d = {} players[900] = { name = name, ids = ids } local r = { updates = 0 }
  raise('playerConnecting', 900, name, function() end, { defer = function() r.deferred = true end, update = function() assert(r.deferred) r.updates = r.updates + 1 end, done = function(why) assert(r.deferred) r.done, r.why = true, why players[900] = nil end }) return r end
function dump(name) return jsonEncode(_ENV[name]) end
