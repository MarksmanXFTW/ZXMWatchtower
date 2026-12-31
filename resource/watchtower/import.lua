-- Watchtower by marksmanx
-- For your own scripts. In their fxmanifest.lua:  server_scripts { '@watchtower/import.lua', 'server.lua' }
-- Then, on the server:  Logger.log(source, 'money.add', 'Received $50', { reason = 'salary' })
-- When Watchtower is not started the log goes to the console, so your script never breaks.
Logger = Logger or {}

---@param source? integer the player it is about; 0 or nil for none
---@param category string such as 'money.add'
---@param message string
---@param metadata? table details worth keeping
---@return boolean done
function Logger.log(source, category, message, metadata)
  if GetResourceState('watchtower') == 'started' then
    local fine, done = pcall(function() return exports.watchtower:Log(source, category, message, metadata) end)
    if fine then return done == true end
  end
  print((('%s (%s) %s'):format(tostring(category), tostring(source or 0), tostring(message)):gsub('%c', ' ')))
  return true
end
