-- Watchtower by marksmanx
-- For the staff menus of other resources, if you have one. The rights stay here: each call is checked by Watchtower, as in the F9 menu.
-- They wait for Watchtower: call them in a thread.
-- nil and why: Watchtower cannot answer now. false and why: it refused.
local AWAY = 'Watchtower is not answering.'
local function post(path, body)
  if not Link.ready then return nil, 'Watchtower is not connected to this server.' end
  local answer, why = Link.post(path, body, 8000)
  if not answer then return nil, why == 404 and 'Restart the Watchtower program first: the one that runs is older.' or AWAY end
  return answer
end

--- The admin whose account this player is linked to: { username, master, permissions, templates, facts }. false: not an admin.
exports('GetAdmin', function(source)
  source = tonumber(source)
  if not source or not GetPlayerName(source) then return false end
  local a, why = post('/menu', { source = source })
  if not a then return nil, why end
  return a.allowed == true and { username = a.admin, master = a.master, permissions = a.permissions, templates = a.templates, facts = a.players }
end)

--- Does one action of the F9 menu, with the rights of this admin.
---@return boolean? done, string? why, table? extra such as { ban = 'WT-BAN-1001' }
exports('Act', function(source, action, target, data)
  source, target = tonumber(source), tonumber(target)
  if not source or type(action) ~= 'string' then return false, 'Unknown action.' end
  local a, why = post('/action', { source = source, action = action, target = target, data = data or {} })
  if not a then return nil, why end
  if not a.ok then return false, a.error or 'Refused.' end
  local run = Actions.run[action]
  if not run then return true, nil, { ban = a.ban } end   -- Watchtower did it
  if target and not GetPlayerName(target) then return false, 'This player has left.' end
  local fine, ok, no, extra = pcall(run, source, target, data or {})
  if not fine then print(action .. ' failed: ' .. tostring(ok)) return false, 'The resource had an error. See the console.' end
  return ok ~= false, no, extra
end)

--- Reads or changes what Watchtower keeps: 'history', 'players', 'bans', 'ban', 'unban', 'unwarn', 'note', 'logs', 'admins'.
---@return boolean? done, any result or why
exports('Staff', function(source, what, data)
  local a, why = post('/staff', { source = tonumber(source), what = what, data = data or {} })
  if not a then return nil, why end
  if not a.ok then return false, a.error or 'Refused.' end
  return true, a.data
end)

--- Says 'watchtower:adminsChanged' on the server when an admin, or their rights, changed.
function Link.checkAdmins(key)
  if type(key) ~= 'string' or key == Link.adminsKey then return end
  Link.adminsKey = key
  TriggerEvent('watchtower:adminsChanged')
end
