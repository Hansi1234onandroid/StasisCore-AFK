# stasiscore-afk

A lightweight, headless **Minecraft Java client with a web interface** for Linux devices such as the Raspberry Pi (Windows experimental). It keeps one or more accounts on a server around the clock, runs your commands after joining (e.g. `/afk`), stays still while AFK (optional jump/wiggle against anti-AFK kicks), and reconnects by itself after kicks, server restarts or lobby switches.

> **Project status:** hobby project. Installation and operation were tested on a Raspberry Pi 3B+ with Raspberry Pi OS Lite (Debian 13). Other Linux systems should work (see *Requirements*) but are untested. The **Windows installer is experimental** and the Discord bot has not been tested against a real server yet. Newer features (server redirects, update window) were mostly tested against a simulated server. Feedback and bug reports are welcome (see *Issues*).

## Features

- **Auto-AFK:** wait after joining → optional lobby command (e.g. `/server smp`) → `/afk` → no movement by default. The client recognizes that it is really in the AFK state because its position stays unchanged.
- **Self-healing:** after a kick, connection loss, server restart or lobby switch the sequence restarts automatically (configurable pause). If the account is still logged in ("already online"), it waits longer.
- **Multiple accounts** (up to 5), each with its own connection, settings and optional SOCKS5/HTTP proxy.
- **Auto-Eat:** eats allowed hotbar items at low hunger/health, then switches back to the previous item.
- **Auto-Sell:** sells allowed items via a command (e.g. `/sell`).
- **Inventory manager:** drops unwanted items (Auto-Sell items and food stay protected).
- **Auto-Clicker:** mine (left), right-click block, or use item, with timing options.
- **Jump/wiggle (anti-AFK kick):** optional, configurable interval and style; can also run in the `/afk` state.
- **Shard tracker and history charts:** health, hunger, money and shards over 6 h / 24 h / 7 d.
- **Alerts and emergency rule:** Discord alerts (kick/ban, death, low health); at or below a health value the client disconnects or sends a command.
- **Discord bot (DM):** control and live chat by private message, only for your own user ID; the token stays on the device.
- **2FA (TOTP)** for the web login, login log, health page and self-test after start.
- **Server redirects:** supports the transfer mechanism of modern servers (Minecraft 1.20.5+), including cookies.
- **Web interface** (phone and PC, light/dark, **English and German**): start/stop switch, live chat, command line, status (health, hunger, position), all settings, an info icon with an explanation for every option.
- **Light on resources:** no rendering, no world, no physics, just network packets. Memory usage is shown on the dashboard.
- **Updates without a terminal:** upload an update file in the browser; only digitally signed updates are accepted; automatic fallback.
- **Runs permanently:** starts by itself after a power loss or reboot (systemd).

## Requirements

- A **Linux** device with **systemd** and **apt** (Raspberry Pi OS, Debian, Ubuntu and derivatives). Supported CPU architectures: ARMv7, ARM64, x86-64.
  - Tested: Raspberry Pi 3B+ with Raspberry Pi OS Lite.
  - Expected to work, untested: other Raspberry Pi models, other ARM boards, mini PCs, home servers, VPS.
- A user with `sudo` rights.
- Internet connection during installation (Node.js ≥ 18 and the dependencies are downloaded).
- A Minecraft Java account (Microsoft login, once, with a code in your browser).
- **Windows (experimental):** a PowerShell installer is provided (service via Task Scheduler, runs as `LOCAL SERVICE`). It is untested for recent versions. macOS is not supported.

## Installation

### 1. Download the installer

Open the **Releases** page of this repository and download `stasiscore-afk-setup-v….sh`.

### 2. Copy it to your Linux device and run it

If you are sitting at the device itself, simply open a terminal in the folder with the file. Otherwise copy it over the network from another computer (replace `USER` and `HOSTNAME-OR-IP`):

```bash
scp stasiscore-afk-setup-v3.7.2-….sh USER@HOSTNAME-OR-IP:~
ssh USER@HOSTNAME-OR-IP
```

Then run it **as a normal user, without `sudo` in front**:

```bash
bash stasiscore-afk-setup-v3.7.2-….sh
```

Add `de` at the end for German installer messages (`bash …sh de`).

No file transfer possible (for example from a phone SSH app)? Open `stasiscore-afk-paste-v….txt` from the release, copy the whole text and paste it into your SSH session.

The installer asks once for your `sudo` password and takes a few minutes. At the end it shows the **address** (`https://<device-IP>:8080`, the port may differ if 8080 is in use) and a **setup code**.

### 3. Set it up in the browser

1. Open the address. The browser warns once ("Not secure") because the HTTPS certificate was generated on the device itself: *Advanced → Continue*. The connection is still encrypted (the installer prints the fingerprint so you can compare).
2. Enter the **setup code** and choose a password (at least 10 characters).
3. In the welcome assistant enter the **server address** and your **Microsoft email** → *Save & connect*. On first use a Microsoft code appears; enter it on the page that is shown. The login is stored locally.
4. The main switch **▶ Start** starts everything (connect + auto-AFK).

Language: the switch at the top right of the web interface changes between English and German instantly. English is the default.

### Windows (experimental)

Windows 10/11 (x64, arm64). Installer tested on Windows with v3.7.2; other setups untested. Use at your own risk.

1. Download `stasiscore-afk-setup-windows-v….ps1` from the **Releases** page and compare `Get-FileHash` with `SHA256SUMS-windows.txt`.
2. Open PowerShell in the folder with the file and run (add `de` for German):

```powershell
powershell -ExecutionPolicy Bypass -File .\stasiscore-afk-setup-windows-v3.7.2-….ps1
```

The installer asks for administrator rights (UAC), downloads its own copy of Node.js (checksum verified, the system is not changed), installs to `C:\Program Files\StasisCore-AFK`, starts the program at boot via Task Scheduler (task `stasiscore-afk`, runs as `LOCAL SERVICE`), and opens the port only for the home network/VPN in the Windows Firewall. At the end it shows the address and setup code; continue with step 3 above.

Rollback (as administrator): `"C:\Program Files\StasisCore-AFK\stasiscore-afk-rollback.cmd"`. Uninstall (as administrator):

```powershell
Stop-ScheduledTask -TaskName stasiscore-afk
Unregister-ScheduledTask -TaskName stasiscore-afk -Confirm:$false
Remove-NetFirewallRule -DisplayName stasiscore-afk
Remove-Item "$env:ProgramFiles\StasisCore-AFK" -Recurse -Force
```

## Auto-AFK in detail

Sequence after every join: **wait → (lobby command → wait for server switch →) `/afk` → watch position.**
"In AFK" means the position stayed unchanged for the configured time. If the server later changes position or world (lobby, restart, kick), the sequence starts again. After `/afk` the client sends no movement or look packets, unless the optional *Jump/wiggle* feature is enabled.

| Setting | Default | Meaning |
|---|---|---|
| Delay before `/afk` | 4 s | Time after joining before the first command is sent |
| Lobby command | empty | Optional, sent before `/afk` (e.g. `/server smp`) |
| Max. wait for server switch | 6 s | How long it waits after the lobby command |
| AFK command | `/afk` | Command that triggers the AFK state |
| Position calm for | 8 s | After this the client counts as "in AFK" |
| Lost beyond deviation | 5 blocks | If the position deviates further, the sequence restarts |
| Grace period after AFK start | 30 s | Late teleports still count as part of the sequence |
| Timeout when entering | 45 s | After this it counts as a failed attempt |
| Max. attempts | 5 | Then a 5 minute pause instead of command spam |
| Confirmation / kick-out text | empty | Optional text snippets (comma-separated) from server messages |
| Reconnect pause | 30 s | Wait between connection attempts |

## Updates

- **In the browser:** card **Updates** → *Select update file* (`.tgz`). The file is checked (signature, content, version); it is only installed after you confirm. Settings, password and login are kept.
- **Signed updates only:** the client only accepts updates signed with the private key that matches the installer (Ed25519). The signature is checked again on every start. Older versions are rejected.
- **Fallback:** if an update does not start, the client switches back to the previous version by itself. Manually: button *Previous version* or `sudo stasiscore-afk-rollback`.
- **With the installer:** run the installer file of a newer version again. Settings are kept; if the new version does not start, the installer restores the old one.

Useful commands on the device:

```bash
journalctl -u stasiscore-afk -f          # live log
sudo systemctl restart stasiscore-afk    # restart
sudo stasiscore-afk-rollback             # switch to the previous version
```

### Uninstall

```bash
sudo systemctl disable --now stasiscore-afk
sudo rm -f /etc/systemd/system/stasiscore-afk.service /usr/local/bin/stasiscore-afk-rollback
sudo rm -rf /opt/stasiscore-afk
sudo systemctl daemon-reload
```

## Security

- Setup only with the setup code from the device; password stored with **scrypt**; login lockout after failed attempts
- **HTTPS**, session cookie (`__Host-`, `HttpOnly`, `SameSite=Strict`), strict security headers (including CSP with nonce)
- The web interface is **only reachable from your home network** by default
- The program runs as its own system user under `/opt/stasiscore-afk`; the program code belongs to `root` and cannot be changed by the service; systemd hardening; dependencies are installed without install scripts (`--ignore-scripts`)
- The Microsoft login, Discord token and proxy passwords are stored locally, encrypted (AES-256-GCM, key in `data/auth.key`), and readable only by the service user

**Limits:** the project has not been reviewed by third parties. The certificate is self-generated (browser warning). Anyone with administrator access to the device can read the stored login. The web interface does not belong on the open internet; for access from outside use a VPN (e.g. Tailscale or WireGuard). Details and how to report problems: [SECURITY.md](SECURITY.md).

## FAQ

**The server says "Server is full" or does not let me in.** The server decides that. The client retries automatically every few seconds (reconnect pause is configurable).

**"You are already online/logged in".** The account is still logged in somewhere else (PC, phone, another program) or an old connection is still hanging. Close it; the client waits longer and tries again. A dedicated account for the bot is safest.

**There are empty lines or boxes in the chat.** Servers with their own texture pack use special characters as images. The web interface cannot display them.

**Does it work with my Minecraft version?** Protocol support comes from the library [`minecraft-protocol`](https://github.com/PrismarineJS/node-minecraft-protocol). Very new Minecraft versions are often supported there only a little later. You can set the version in the settings (empty = automatic).

**Which Linux devices work?** Any Linux with systemd and apt and one of the CPU types above should. Only the Raspberry Pi 3B+ was tested so far. Reports for other devices are welcome.

## For developers

```
src/          program (index.js), launcher with signature check (launcher.js), signature module (verify.js)
public/       web interface (index.html) and login page (login.html), one file each, no external resources
installer/    templates of the single-file installers (linux/header.sh, windows/header.ps1, windows/mkcert.js)
tools/        build-installer.sh, build-installer-win.sh, generate-key.js, make-update.js
```

Try it locally (without a Pi): `npm install`, then `node src/index.js` and open `http://localhost:8080`. A folder `data/` is created (never commit it). There are no automated tests yet.

**Build the installer** (needs bash, tar, base64, sha256sum, Node.js):

```bash
bash tools/build-installer.sh      # result in dist/
```

If a `package-lock.json` lies in the project folder (create it with `npm install --package-lock-only`), it is packed and the installer installs exactly these versions (`npm ci`).

**Create your own update key** (if you want to publish your own updates):

```bash
node tools/generate-key.js                          # creates the private key in ~/.hugo-afk-signing/ and writes the public key into src/verify.js
bash tools/build-installer.sh                       # build and install a new installer
node tools/make-update.js 3.7.2 "Notes" stasiscore-afk-update-v3.7.2.tgz   # signed update for the browser window
```

The private key **never** belongs in the repository or on the device. Without your own key, a self-built installer only accepts updates from the original publisher. Tool and installer messages are English by default; set `STASISCORE_LANG=de` for German.

## Notes

- This project is **not affiliated with Mojang, Microsoft or any Minecraft server**. "Minecraft" is a trademark of Mojang.
- **Check the rules of the server.** Many servers forbid AFK clients/bots or custom clients; a violation can get your account banned on that server. Use at your own risk.
- The software is provided without warranty (see license).

## License

[MIT](LICENSE)
