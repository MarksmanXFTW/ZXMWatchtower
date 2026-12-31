-- Watchtower by marksmanx
-- The logger of Watchtower. Any script of the server can write a log about a player: money, jobs, deaths, staff actions...
-- They are read in the panel, in Logs > Player logs. No library is needed:
--   exports.watchtower:Log(source, 'money.add', 'Received $50', { reason = 'salary' })
-- or, with '@watchtower/import.lua' in the fxmanifest of the script: Logger.log(source, 'money.add', 'Received $50')
Logger = {}

local LIMIT = 3000   -- letters of JSON for the details of one log: a full batch must stay under what Watchtower accepts

local function text(v, max) return v ~= nil and (tostring(v):gsub('%c', ' '):sub(1, max)) or nil end

--- A copy with only what JSON can hold. A bad value would lose the whole batch, not only its own log.
local function plain(v, depth)
  local t = type(v)
  if t == 'string' then return v:sub(1, 1000) end
  if t == 'boolean' then return v end
  if t == 'number' then return v == v and math.abs(v) ~= math.huge and v or tostring(v) end
  if t ~= 'table' then return tostring(v) end
  if depth >= 5 then return '...' end
  local out, n = {}, 0
  if #v > 0 then
    for i = 1, math.min(#v, 100) do out[i] = plain(v[i], depth + 1) end
    return out
  end
  for k, x in pairs(v) do
    n = n + 1
    if n > 100 then break end
    out[tostring(k):sub(1, 100)] = plain(x, depth + 1)
  end
  return out
end

--- Where a player is, to the centimetre. ZexM answers 0, 0, 0 for somebody who is not in the world yet.
local function whereIs(id)
  local fine, p = pcall(Actions.place, id)
  if not fine or not p or (p.x == 0 and p.y == 0 and p.z == 0) then return nil end
  local function short(n) return math.floor(n * 100 + 0.5) / 100 end
  return { x = short(p.x), y = short(p.y), z = short(p.z) }
end

--- Writes one log. The name, the license and the place of the player are added here.
--- With Watchtower closed the log waits, and is sent later. On a server that was never connected it goes to the console.
---@param resource string the script that writes it
---@param source? integer the player it is about; 0 or nil for none
---@param category string such as 'money.add': what is before the dot becomes a group in the panel
---@param message string
---@param metadata? table details worth keeping. citizenId (the character), license, coords and resource are shown apart
---@return boolean done, string? why
function Logger.write(resource, source, category, message, metadata)
  source = tonumber(source) or 0
  local why = (type(category) ~= 'string' or category == '') and 'the category must be a text'
    or (type(message) ~= 'string' or message == '') and 'the message must be a text'
    or metadata ~= nil and type(metadata) ~= 'table' and 'the details must be a table' or nil
  if why then print(('A log of %s was refused: %s.'):format(resource, why)) return false, why end

  local name = source > 0 and GetPlayerName(source) or nil
  if not Link.ready then
    print(('[%s] %s%s %s'):format(text(resource, 64), text(category, 64), name and (' %s (%d):'):format(text(name, 100), source) or '', text(message, 1000)))
    return true
  end

  local meta = metadata or {}
  local details = plain(meta, 0)
  local fine, json_ = pcall(json.encode, details)
  if not fine or #json_ > LIMIT then
    details = { resource = text(meta.resource, 64), citizenId = text(meta.citizenId, 64), license = text(meta.license, 100), truncated = true }
  end
  Link.event('player_log', source, {
    resource = text(resource, 64), player = text(name, 100), license = name and Door.license(source) or nil, at = os.time(),
    category = text(category, 64), message = text(message, 1000), metadata = details, coords = name and whereIs(source) or nil,
  })
  return true
end

exports('Log', function(source, category, message, metadata)
  return Logger.write(GetInvokingResource() or GetCurrentResourceName(), source, category, message, metadata)
end)
