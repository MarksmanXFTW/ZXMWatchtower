-- Watchtower by marksmanx
fx_version 'cerulean'
game 'gta6'
lua54 'yes'

name 'watchtower'
author 'marksmanx'
description 'Watchtower by marksmanx: bans at the door, logs and the in-game admin menu. Standalone: no framework and no library.'
version '0.1.0'

shared_script 'shared/rules.lua'
server_scripts { 'server/link.lua', 'server/door.lua', 'server/actions.lua', 'server/journal.lua', 'server/logger.lua', 'server/exports.lua', 'server/main.lua' }
client_script 'client/main.lua'

ui_page 'nui/index.html'
files { 'nui/index.html', 'nui/assets/*' }
