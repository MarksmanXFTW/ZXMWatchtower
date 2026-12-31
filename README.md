# Watchtower

**Version 0.1.0 (beta). Made by marksmanx.**

A web panel and an in-game admin menu for [ZexM](https://getzexm.com) servers. Players, bans, warnings, whitelist, logs, console, config, restarts, backups and Discord in one place.

It is standalone: no framework, no library and no database server to install. It also works beside ZEX.

## What you need

- Windows
- [Node.js 26 or newer](https://nodejs.org)
- A ZexM server on the same PC
- Internet for the first start and for updates

## Install

1. Download **`watchtower.zip`** from the [newest release](https://github.com/MarksmanXFTW/ZXMWatchtower/releases/latest), and unzip it into a folder of its own. **Not** into the `resources` folder of your server.
2. Double-click **`start.cmd`**. The first start downloads what it needs, which takes about a minute.
3. Open <http://127.0.0.1:40125> and enter the PIN shown in the window.
4. Choose your server folder (the one with `server.cfg`), or let Watchtower build a new server.
5. **Connect the game** shows every line it wants to add to `server.cfg` and `config.cfg`. Nothing changes until you press **Apply**. Then restart the server.

Watchtower is a program and a resource. Keep the folder, and keep the window open: without it the panel and the in-game menu are closed. Step 5 installs the resource for you and adds these lines to `server.cfg`:

```cfg
exec watchtower-secrets.cfg
ensure watchtower
```

**The in-game menu:** join the server once, then open **Admins** in the panel and link your account to your `license:`, which is on your player page. Press **F9** in the game. Each player can change the key in the ZexM key settings.

## Updates

Watchtower asks GitHub for a newer version every 6 hours, and shows a notice to the master admin. Open **Settings → Updates**, read what is new, and press **Update now**.

- Nothing is installed without you, and nothing about your server is sent. You can turn the check off.
- The new version is downloaded, compared with the fingerprint GitHub gives, and tested on a copy of your database before it replaces the old one.
- Your `data` folder, settings and server files are kept. The game server keeps running.
- Afterwards, restart the game server. It then loads the new resource, and the panel can write in its console again.

**By hand:** close Watchtower, unzip the new release over the old folder, delete `node_modules`, and start it again. Never delete `data`.

## Two ways to run

| | Watchtower starts the server | The launcher starts the server |
|---|---|---|
| Players, bans, warnings, logs, in-game menu | Yes | Yes |
| Start, stop, restart, crash recovery, scheduled restarts | Yes | No |
| Console | Read and write | Read |

Choose with **Settings → Server**. Do not let `sixm-panel.exe` and Watchtower run the same server at the same time. Closing Watchtower does not stop the game server.

## Quick ways

- **Ctrl+K** finds pages and players from anywhere, and acts on them: `warn dex`, `kick dex`, `ban dex`.
- In the console, **Tab** completes a command, **Up** and **Down** bring back earlier ones, and the `.*` button searches with a regular expression.
- Click a column title to sort. Tick rows to act on several at once, and hold **Shift** to tick a range.
- **Maintenance**, at the top, lets only staff join. Turning it off brings back the whitelist you had.
- **Bans → Reason templates** keeps ready reasons with their length. The in-game menu uses them too.

## Logger

Any server script can write a log about a player. Read them in **Logs → Player Logs**, with search, filters and export.

```lua
-- source, category, message, details (optional)
exports.watchtower:Log(source, 'money.add', 'Received $50', { reason = 'salary' })
```

Or load the helper in the `fxmanifest.lua` of your script. It writes to the console when Watchtower is not started, so your script never breaks:

```lua
server_scripts { '@watchtower/import.lua', 'server.lua' }
```

```lua
Logger.log(source, 'job.set', 'Is now a medic', { old = 'taxi', new = 'medic' })
```

- **source** is the player's server number, or `0` for none. Their name, license and position are added for you.
- **category**: what is before the dot becomes a group in the panel, such as *Money* for `money.add`.
- **details** is any table. `citizenId` fills the Character column, and `old` and `new` are shown as a change.
- In `server.cfg`, put `ensure watchtower` above the scripts that use it.
- It works on the server side only, so players cannot forge logs.

Joins, leaves, chat, deaths, explosions, bans and staff actions are logged without any code.

## For other staff menus

Another resource can use the same admins, rights and history with three server exports. Watchtower checks the rights each time. They wait for an answer, so call them in a thread.

- `GetAdmin(source)`: the admin behind a player, or `false`
- `Act(source, action, target, data)`: does one action of the F9 menu
- `Staff(source, what, data)`: reads or changes history, bans, notes and logs

The server event `watchtower:adminsChanged` tells when an admin changed. The comments in `resource/watchtower/server/exports.lua` have the details.

## Known limits

- **Beta:** the tools that need a second player, such as spectate and bring, were only tested in a simulation.
- **Bans hold per account.** ZexM gives servers no IP address and no hardware ID.
- Tools marked **Awaiting ZexM Native** need something ZexM does not have yet: super jump, wild animal attack and, without `zex_fuel`, refuel.
- **Off in config.cfg** means that a tool needs a line in `config.cfg`. The menu names the exact line.
- The panel shows no join queue and no processor time per resource, because ZexM does not tell servers either one.

## When Watchtower is closed

The resource keeps the ban list. Banned players stay out, and events wait until Watchtower is back. The in-game menu is closed, because permissions are checked by Watchtower. With a whitelist, only players who were let in before can join. **Settings → Moderation** has a stricter choice that refuses everyone.

## Database

There is nothing to install or import. Watchtower uses SQLite, which is built into Node.js, and creates `data/watchtower.sqlite` at the first start. New versions update the tables by themselves, and keep a copy of the old file first. [docs/schema.sql](docs/schema.sql) shows every table, for reference.

## Settings of the program

Set these as environment variables before starting.

| Name | Default | |
|---|---|---|
| `WT_PORT` | `40125` | Port of the panel |
| `WT_HOST` | `127.0.0.1` | Another address opens the panel to the network, and needs HTTPS |
| `WT_TLS_CERT`, `WT_TLS_KEY` | | Paths of the certificate and its key. The game server then uses the next port (`WT_PORT` + 1), on this PC only |
| `WT_ALLOWED_HOSTS` | | Host names the panel answers to, separated by commas |
| `WT_DATA` | `data` | Folder of the database, keys and backups |

**Keep private:** the `data` folder, and `watchtower-secrets.cfg` in your server folder. The second one holds the key between the game server and Watchtower.

## Trouble

- **You forgot the password.** Close Watchtower, then run `start.cmd --reset-master` on this PC.
- **The panel says the resource is not connected.** Look for `watchtower` lines in the console. Run **Setup → Connect the game** again, then restart the server.
- **F9 does nothing.** Your account is not linked to an admin, or has no *Open the menu* permission. The game deliberately says nothing to other players.
- **Something else.** [Open an issue](https://github.com/MarksmanXFTW/ZXMWatchtower/issues), with the text of **Diagnostics → Copy report**. It has no address, name or password.

## For developers

```text
packages/daemon      the program: HTTP, WebSocket, database, process, Discord, updates
packages/web         the panel             packages/nui   the in-game page
packages/protocol    shared types          packages/ui    shared colours
resource/watchtower  the ZexM resource (nui/ is built from packages/nui)
```

`npm ci`, then `npm run build`, `npm run typecheck` and `npm test`. The tests that need Edge or a ZexM server package skip themselves when it is absent.

**To release a new version:** run `node tools/release.mjs 0.2.0`, write what is new under `## 0.2.0` in `CHANGELOG.md`, and push to `main`. GitHub checks it, makes the release, and every Watchtower shows the notice. A push with the same version number releases nothing. After a change of the packages, run `node tools/licenses.mjs`.

## License

[MIT](LICENSE). Made by **marksmanx**: you can use, change and share Watchtower, and you must keep the copyright notice. See [CREDITS.md](CREDITS.md) and the [licenses of the packages](THIRD-PARTY-LICENSES.txt) it uses.

Watchtower is a community project. It is not made by ZexM.
