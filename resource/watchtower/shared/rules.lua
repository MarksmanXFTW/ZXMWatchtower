-- Watchtower by marksmanx
-- What each tool needs from ZexM. The config.cfg setting is written next to each one.
-- A tool whose function does not exist is reported as "missing" and shows "Awaiting ZexM Native".
WT = { version = '0.1.0', author = 'marksmanx' }

WT.Tools = {
  ['player.freeze'] = { fn = 'SixM.SetPlayerFrozen', set = '6m_natives_joueur' },
  ['player.heal'] = { fn = 'SixM.SetPlayerHealth', set = '6m_natives_joueur' },
  ['player.god'] = { fn = 'SixM.SetPlayerInvincible', set = '6m_natives_joueur' },
  ['player.noclip'] = { fn = 'SixM.SetPlayerNoclip', set = '6m_outils' },
  ['player.invisible'] = { fn = 'SixM.HidePlayer', note = 'Their vehicle and what they carry stay visible.' },
  ['player.spectate'] = { fn = 'SixM.SetPlayerSpectate', set = '6m_outils' },
  ['player.names'] = { fn = 'SixM.SetPlayerNameTag', set = '6m_outils' },
  ['player.teleport'] = { fn = 'SixM.TeleportPlayer' },
  ['player.drunk'] = { fn = 'SixM.SetPlayerWalkStyle', set = '6m_demarches' },
  ['player.fire'] = { fn = 'SixM.StartEntityFire', set = '6m_feu_script' },
  ['player.bucket'] = { fn = 'SetPlayerRoutingBucket' },
  ['vehicle.spawn'] = {},   -- CreateVehicle, in the game of the admin
  ['vehicle.repair'] = { fn = 'SixM.RepairVehicle' },
  ['vehicle.delete'] = { fn = 'SixM.DeleteNetworkEntity' },
  ['world.clear'] = { fn = 'ClearArea', set = '6m_outils' },
  ['world.time'] = { fn = 'SixM.SetWorldTime' },
  ['world.weather'] = { fn = 'SixM.SetWorldWeather', note = 'ZexM has no snow.' },
  ['log.death'] = { set = '6m_natives_joueur' },
  ['log.explosion'] = { set = '6m_outils', also = '6m_synchro_explosions' },
}
-- Not possible in ZexM today.
WT.Missing = {
  ['self.superjump'] = 'ZexM has no super jump function.',
  ['player.attack'] = 'In ZexM, a character made by a script does not fight.',
  ['vehicle.refuel'] = 'ZexM has no fuel level. It works when the zex_fuel resource is running.',
  ['ban.hardware'] = 'ZexM does not give servers an IP address or a hardware ID.',
}
