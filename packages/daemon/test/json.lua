-- Watchtower by marksmanx
local function q(s) return '"' .. s:gsub('[%c"\\]', function(c) return ('\\u%04x'):format(c:byte()) end) .. '"' end
function jsonEncode(v, seen)
  local t = type(v)
  if t == 'nil' then return 'null' elseif t == 'boolean' then return tostring(v)
  elseif t == 'number' then assert(v == v and v ~= math.huge and v ~= -math.huge, 'not a JSON number') return math.type(v) == 'integer' and tostring(v) or ('%.14g'):format(v)
  elseif t == 'string' then return q(v)
  elseif t == 'table' then
    local out, n = {}, 0
    for _ in pairs(v) do n = n + 1 end
    if n == #v then for i = 1, n do out[i] = jsonEncode(v[i]) end return '[' .. table.concat(out, ',') .. ']' end
    for k, x in pairs(v) do if type(x) ~= 'function' then out[#out + 1] = q(tostring(k)) .. ':' .. jsonEncode(x) end end
    return '{' .. table.concat(out, ',') .. '}'
  end
  return 'null'
end
function jsonDecode(s)
  local i = 1
  local function ws() i = s:find('[^ \n\r\t]', i) or #s + 1 end
  local value
  local function str()
    local out = {} i = i + 1
    while true do
      local j = s:find('["\\]', i) out[#out + 1] = s:sub(i, j - 1)
      if s:sub(j, j) == '"' then i = j + 1 return table.concat(out) end
      local c = s:sub(j + 1, j + 1)
      if c == 'u' then out[#out + 1] = utf8.char(tonumber(s:sub(j + 2, j + 5), 16)) i = j + 6 else out[#out + 1] = ({ n = '\n', t = '\t', r = '\r', b = '\b', f = '\f' })[c] or c i = j + 2 end
    end
  end
  function value()
    ws() local c = s:sub(i, i)
    if c == '{' then local t = {} i = i + 1 ws() if s:sub(i, i) == '}' then i = i + 1 return t end
      repeat ws() local k = str() ws() i = i + 1 t[k] = value() ws() local e = s:sub(i, i) i = i + 1 until e == '}' return t
    elseif c == '[' then local t = {} i = i + 1 ws() if s:sub(i, i) == ']' then i = i + 1 return t end
      repeat t[#t + 1] = value() ws() local e = s:sub(i, i) i = i + 1 until e == ']' return t
    elseif c == '"' then return str() end
    local w = s:match('^[%w%.%+%-]+', i) assert(w, 'bad JSON') i = i + #w
    if w == 'true' then return true elseif w == 'false' then return false elseif w == 'null' then return nil end
    return math.tointeger(tonumber(w)) or tonumber(w)
  end
  return value()
end
