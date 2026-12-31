// Watchtower by marksmanx
import { Client, EmbedBuilder, Events, GatewayIntentBits, MessageFlags, SlashCommandBuilder, type ChatInputCommandInteraction } from 'discord.js'
import { formatDuration } from '@watchtower/protocol'
import { actorOf, can, type Auth } from './auth.ts'
import type { Bridge, Moderator } from './bridge.ts'
import type { Vault } from './crypto.ts'
import { plain } from './discord.ts'
import { AppError, denied } from './errors.ts'
import type { Moderation } from './moderation.ts'
import type { GameServer } from './server.ts'
import type { SettingsStore } from './settings.ts'

export function parseDuration(s: string): number | null | undefined {
  if (/^(perm|permanent|forever)$/i.test(s.trim())) return null
  const m = /^(\d{1,4})\s*(m|h|d|w)$/i.exec(s.trim()); return m ? Number(m[1]) * { m: 60, h: 3600, d: 86400, w: 604800 }[m[2]!.toLowerCase() as 'm']! : undefined
}
const player = (o: any) => o.setName('player').setDescription('Name, server ID or license').setRequired(true).setMaxLength(100)
const COMMANDS = [
  new SlashCommandBuilder().setName('status').setDescription('Is the server online, and who is on it?'),
  new SlashCommandBuilder().setName('link').setDescription('Link your ZexM account').addStringOption((o) => o.setName('code').setDescription('The code shown when you try to join').setRequired(true).setMaxLength(10)),
  new SlashCommandBuilder().setName('player').setDescription('Staff: look up a player').addStringOption(player),
  new SlashCommandBuilder().setName('whitelist').setDescription('Staff: give or remove access').addStringOption((o) => o.setName('action').setDescription('What to do').setRequired(true).addChoices({ name: 'add', value: 'add' }, { name: 'remove', value: 'remove' })).addStringOption(player),
  new SlashCommandBuilder().setName('ban').setDescription('Staff: ban a player').addStringOption(player).addStringOption((o) => o.setName('duration').setDescription('30m, 12h, 7d, 2w or permanent').setRequired(true)).addStringOption((o) => o.setName('reason').setDescription('Shown to the player').setRequired(true).setMaxLength(500)),
]

interface Parts { settings: SettingsStore; vault: Vault; auth: Auth; mod: Moderation; act: Moderator; bridge: Bridge; server: GameServer }
export class Bot {
  state: 'off' | 'connecting' | 'online' | 'error' = 'off'
  error: string | null = null
  #client: Client | null = null; #timer: NodeJS.Timeout | null = null
  #o: Parts
  constructor(o: Parts) { this.#o = o; o.bridge.discordAllows = (id) => this.#allows(id) }
  get hasToken() { return !!this.#o.settings.raw('bot_token') }
  setToken(t: string | null) { this.#o.settings.setRaw('bot_token', t ? this.#o.vault.seal(t.trim()) : undefined) }

  async apply() {
    await this.close()
    const s = this.#o.settings.value.discord, sealed = this.#o.settings.raw<string>('bot_token')
    if (!s.botEnabled || !sealed) return
    const token = this.#o.vault.open(sealed); if (!token) { this.state = 'error'; this.error = 'The saved bot token cannot be read. Enter it again.'; return }
    this.state = 'connecting'; this.error = null
    const c = new Client({ intents: [GatewayIntentBits.Guilds], allowedMentions: { parse: [] } }); this.#client = c
    c.on(Events.Error, (e) => { this.error = e.message })
    c.once(Events.ClientReady, async () => {
      if (this.#client !== c) return
      this.state = 'online'
      try { if (s.guildId) await (await c.guilds.fetch(s.guildId)).commands.set(COMMANDS.map((x) => x.toJSON())); else this.error = 'Add your Discord server ID so the commands appear.' } catch (e: any) { this.error = `Commands could not be added: ${e.message}` }
      void this.#status(); this.#timer = setInterval(() => void this.#status(), 60_000)
    })
    c.on(Events.InteractionCreate, (i) => { if (i.isChatInputCommand()) void this.#run(i) })
    c.login(token).catch((e) => { if (this.#client === c) { this.state = 'error'; this.error = /token/i.test(e.message) ? 'Discord did not accept this bot token.' : e.message; void c.destroy() } })
  }
  async close() { if (this.#timer) clearInterval(this.#timer); this.#timer = null; const c = this.#client; this.#client = null; this.state = 'off'; this.error = null; await c?.destroy().catch(() => {}) }

  async #allows(id: string) {
    const s = this.#o.settings.value.discord; if (this.state !== 'online' || !s.guildId || !this.#client) return false
    const g = await this.#client.guilds.fetch(s.guildId), m = await g.members.fetch({ user: id, force: true }).catch(() => null)
    return !!m && (!s.roleId || m.roles.cache.has(s.roleId))
  }
  #embed() {
    const { server, bridge } = this.#o, on = server.state === 'running'
    return new EmbedBuilder().setTitle(plain(bridge.serverName(), 200)).setColor(on ? 0x4ade80 : 0xfb7185).setDescription(on ? 'Online' : 'Offline').setTimestamp()
      .addFields({ name: 'Players', value: String(bridge.online.size), inline: true }, { name: 'Up for', value: on && server.startedAt ? formatDuration((Date.now() - server.startedAt) / 1000) : '-', inline: true })
  }
  async #status() {
    const id = this.#o.settings.value.discord.statusChannelId; if (!id || !this.#client) return
    try {
      const ch = await this.#client.channels.fetch(id); if (!ch?.isTextBased() || !('send' in ch)) throw new Error('The status channel is not a text channel.')
      const old = this.#o.settings.raw<{ channel: string; message: string }>('bot_status_message'), embeds = [this.#embed()]
      if (old?.channel === id) { const m = await ch.messages.fetch(old.message).catch(() => null); if (m) return void (await m.edit({ embeds })) }
      this.#o.settings.setRaw('bot_status_message', { channel: id, message: (await ch.send({ embeds })).id })
    } catch (e: any) { this.error = `Status message: ${e.message}` }
  }
  #find(text: string) {
    const r = this.#o.mod.searchPlayers({ text }, this.#o.bridge.onlineMap()).rows, exact = r.filter((p) => p.name.toLowerCase() === text.trim().toLowerCase()), hit = r.length === 1 ? r : exact
    if (hit.length !== 1) throw new AppError(404, 'not_found', r.length ? `${r.length} players match. Use a server ID or a license.` : 'No player matches.')
    return hit[0]!
  }
  async #run(i: ChatInputCommandInteraction) {
    const quiet = { flags: MessageFlags.Ephemeral } as const
    try {
      if (i.commandName === 'status') return void (await i.reply({ embeds: [this.#embed()] }))
      await i.deferReply(quiet)
      if (i.commandName === 'link') { const n = this.#o.mod.linkDiscord(i.options.getString('code', true), i.user.id); return void (await i.editReply(n ? `Linked to **${plain(n, 100)}**. You can join now.` : 'This code is not valid. Try to join the server again to get a new one.')) }
      const a = this.#o.auth.byDiscord(i.user.id); if (!a) throw denied('Your Discord account is not linked to a Watchtower admin.')
      const p = this.#find(i.options.getString('player', true))
      if (i.commandName === 'player') {
        if (!can(a, 'players.view')) throw denied()
        const d = this.#o.mod.dossier(p.id), ban = d.bans.find((b) => b.status === 'active')
        return void (await i.editReply({ embeds: [new EmbedBuilder().setTitle(plain(p.name, 200)).setColor(ban ? 0xfb7185 : 0xffb0c8).addFields({ name: 'Play time', value: formatDuration(p.playtime_seconds), inline: true }, { name: 'Warnings', value: String(p.warns), inline: true }, { name: 'Bans', value: String(d.bans.length), inline: true }, { name: 'Status', value: ban ? `${ban.public_id}: ${plain(ban.reason, 500)}` : this.#o.bridge.serverIdOf(p.id) !== null ? 'Online' : 'Offline' })] }))
      }
      if (i.commandName === 'whitelist') { if (!can(a, 'whitelist.manage')) throw denied(); const add = i.options.getString('action', true) === 'add'; this.#o.mod.whitelistToggle(actorOf(a, 'discord'), p.id, add); return void (await i.editReply(`${plain(p.name, 100)} was ${add ? 'added to' : 'removed from'} the whitelist.`)) }
      if (i.commandName === 'ban') {
        const d = parseDuration(i.options.getString('duration', true)); if (d === undefined) throw new AppError(400, 'invalid', 'Use a length such as 30m, 12h, 7d, 2w or permanent.')
        const b = this.#o.act.ban(a, 'discord', { playerId: p.id, durationSeconds: d, reason: i.options.getString('reason', true) }); return void (await i.editReply(`${plain(p.name, 100)} is banned: ${b.public_id}.`))
      }
    } catch (e: any) {
      const text = e instanceof AppError ? e.message : 'Something went wrong. Check the Watchtower window.'; if (!(e instanceof AppError)) console.error(e)
      await (i.deferred || i.replied ? i.editReply(text) : i.reply({ content: text, ...quiet })).catch(() => {})
    }
  }
}
