-- Watchtower by marksmanx
-- The connection to the Watchtower program on this PC.
-- The address and the key come from the environment when Watchtower starts the server,
-- and from watchtower-secrets.cfg when something else does.
Link = { up = false, config = {}, admins = {} }

local URL = os.getenv('WT_BRIDGE_URL') or GetConvar('wt_bridge_url', '')
local KEY = os.getenv('WT_BRIDGE_TOKEN') or GetConvar('wt_bridge_token', '')
local queue, results, wake = {}, {}, false
local LIMIT = 5000   -- events kept while Watchtower is away

Link.ready = URL ~= '' and KEY ~= ''

--- Answers with a table, or nil and why. Only inside a thread.
function Link.post(path, body, ms)
  if not Link.ready then return nil, 'not_set' end
  local done, status, text
  PerformHttpRequest(URL .. path, function(s, t) status, text, done = s, t, true end, 'POST', json.encode(body),
    { ['Content-Type'] = 'application/json', Authorization = 'Bearer ' .. KEY })
  local stop = GetGameTimer() + (ms or 8000)
  while not done do
    if GetGameTimer() > stop then return nil, 'timeout' end
    Wait(20)
  end
  if status ~= 200 then return nil, status end
  local ok, data = pcall(json.decode, text)
  if not ok or type(data) ~= 'table' then return nil, 'answer' end
  return data
end

--- Remembers something that happened. It is sent within a second, or when Watchtower is back.
function Link.event(kind, id, data, extra)
  if #queue >= LIMIT then table.remove(queue, 1) end
  local e = { type = kind, id = id, at = os.time() * 1000, data = data }
  for k, v in pairs(extra or {}) do e[k] = v end
  queue[#queue + 1] = e
end

function Link.flush(state)
  if #queue == 0 and not state then return true end
  local batch, rest = {}, {}
  for i, e in ipairs(queue) do if i <= 300 then batch[i] = e else rest[#rest + 1] = e end end
  queue = rest
  local answer, why = Link.post('/events', { events = batch, state = state })
  if not answer then   -- put them back, in order. A request the program refused as wrong is dropped.
    if why ~= 400 then for _, e in ipairs(queue) do batch[#batch + 1] = e end queue = batch end
    return false
  end
  if answer.config then Link.config = answer.config SetResourceKvp('config', json.encode(answer.config)) end
  if answer.admins then Link.setAdmins(answer.admins) Link.checkAdmins(answer.adminsKey) end
  return true
end

function Link.setAdmins(list)
  Link.admins = {}
  for _, license in ipairs(list) do Link.admins[license] = true end
  SetResourceKvp('admins', json.encode(list))
end

function Link.hello()
  local players = {}
  for _, id in ipairs(GetPlayers()) do
    id = tonumber(id)
    players[#players + 1] = { id = id, name = GetPlayerName(id), identifiers = GetPlayerIdentifiers(id) }
  end
  local answer, why = Link.post('/hello', {
    version = WT.version, boot = Link.boot, caps = Actions.caps(), players = players, resources = Journal.resources(),
  })
  if not answer then return false, why end
  Link.config = answer.config
  SetResourceKvp('config', json.encode(answer.config))
  Link.setAdmins(answer.admins)
  Link.checkAdmins(answer.adminsKey)
  Door.sync(answer.bans, answer.lifted or {})
  return true
end

function Link.answer(id, ok, err, data) results[#results + 1] = { id = id, ok = ok and true or false, error = err, data = data } end

--- Waits for orders and runs them, for ever.
function Link.run(orders)
  Link.boot = ('%d-%d'):format(os.time(), math.random(1, 1000000000))
  local told = false
  while true do
    Link.flush()
    local ok, why = Link.hello()
    if ok then
      if not Link.up then print('Connected to Watchtower.') end
      Link.up, told = true, false
      while Link.up do
        local send = results
        results = {}
        local answer = Link.post('/poll', { results = send }, 35000)
        if not answer then
          for _, r in ipairs(results) do send[#send + 1] = r end
          results = send
          Link.up = false
        else
          for _, o in ipairs(answer.orders or {}) do
            local run = orders[o.type]
            if not run then Link.answer(o.id, false, 'This version of the resource does not know "' .. tostring(o.type) .. '".')
            else
              local fine, done, err, data = pcall(run, o.data)
              if not fine then print('Order ' .. o.type .. ' failed: ' .. tostring(done)) Link.answer(o.id, false, 'The resource had an error. See the console.')
              else Link.answer(o.id, done, err, data) end
            end
          end
        end
      end
      print('Watchtower is not answering. Known bans still apply, and the logs are kept for later.')
    elseif not told then
      told = true
      print(why == 401 and 'Watchtower refused the key. Run the installation again from its panel.' or 'Waiting for Watchtower at ' .. URL)
    end
    Wait(3000)
  end
end
