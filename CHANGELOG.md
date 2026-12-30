# Änderungsprotokoll

## 3.8.1

- New menu with tabs, account overview and a short tutorial (EN/DE)
- Website, GitHub and Discord links in the web interface
- Shard tracker also recognises Souls and Stars; on Bedrock it can read the scoreboard sidebar
- **Bedrock fix:** an unreadable packet is skipped instead of ending the connection
- **Bedrock fix:** a dead character is respawned automatically (likely cause of "Chat disabled in client options")
- The update file (.tgz) is for 3.8.0 only; from older versions use the installer

## 3.8.0

- Bedrock support (NetherNet), needs Node 24+ (64-bit) and a Microsoft account
- Windows installer: Node 24, correct LAN IP, certificate is kept on update
- License changed from MIT to AGPL-3.0; releases up to 3.7.2 remain MIT

## 3.7.2

- **Fix:** `TypeError: Cannot read properties of undefined (reading 'busy')` on start (`sell`/`click` were not initialized in the state object).

## 3.7.0

All additions have their own on/off switch.

- **History charts** (health, hunger, money, shards): hover for values, click to pin a point, ranges 6 h / 24 h / 7 d. Money via chat command + regex.
- **2FA (TOTP)** for the web login; secret stored encrypted. Replay-protected.
- **Login log** (last 50 sign-ins, local only).
- **Health page** (RAM, running time, delay, self-test result).
- **Soft RAM limit** (trim at 80 %, warning at 95 %, clean restart above 100 %).
- **Self-test after start**; automatic rollback if it fails during the probation period after a browser update.
- "New modules explained" card extended.
- **Discord alerts** (kick/ban/connection failures, death, low health); max. 1 per type per minute.
- **Emergency rule**: at or below a health value, disconnect (no auto-reconnect, also after a service restart) or send a command.
- **Security:** only one password/code check per IP at a time (parallel requests bypassed the 5-attempt lock).
- **Fix:** JSON bodies that are not objects (`null`, arrays) no longer cause internal errors.

## 3.6.1

- **Security:** Discord token and proxy password are now stored encrypted (AES-256-GCM, `data/auth.key`); plaintext is migrated automatically.
- **Security:** Server transfers to host names that resolve to private/local addresses are refused (unless a proxy is used).
- **Security (Windows installer):** the service runs as `LOCAL SERVICE` instead of `SYSTEM`; write access only to `data\`.
- **Web UI:** new "New modules explained" card.
- Note: after this update you cannot roll back to a version before 3.6.1 without re-entering Discord token / proxy password.

## 3.6.0

- **Auto-Sell:** verkauft erlaubte Items per Befehl (z. B. `/sell`): Items per Shift-Klick ins Fenster, grünes Item bestätigt.
- **Inventar-Manager:** wirft unerwünschte Items automatisch weg (Auto-Sell-Items und Essen bleiben geschützt).
- **Sichtweite (Chunks):** stellbar von 2 bis 32 (der Server-Wert ist die Obergrenze).
- **Auto-Clicker:** Abbauen (left), Rechtsklick auf den Block (right) oder Item benutzen (use), mit Abbauzeit, Pause und Versatz.
- **Discord-Bot (private Nachricht):** Steuerung und Live-Chat per DM, nur für die eigene Nutzer-ID, Token bleibt auf dem Gerät.

## 3.5.0

- **Windows-Installer** (`installer/windows`, PowerShell): Dienst per Aufgabenplanung, eigene Node.js-Kopie mit Prüfsumme,
  HTTPS-Zertifikat ohne OpenSSL, Firewall-Regel nur fürs Heimnetz/VPN, Rückfall wie unter Linux. Der Linux-Installer liegt jetzt
  in `installer/linux`.
- **Auto-Eat:** isst erlaubte Items aus der Hotbar bei Hunger/Leben unter dem Grenzwert, wechselt zurück aufs ursprüngliche Item,
  pausiert bei offenem Menü. Schalter und Hotkey in der Weboberfläche.
- **Springen/Wackeln (Anti-AFK-Kick):** Intervall, Springen, Wackel-Art (Kopf/Schritt), optional auch im /afk-Zustand.
- **Shard-Tracker:** misst per Befehl oder Scoreboard, Verlaufsdiagramm, Änderung pro Stunde/Tag.
- **Konsole:** grauer Hinweis mit den nutzbaren Befehlen (antippen = einfügen).
- **Mehrere Accounts + Proxy:** bis zu 5 Accounts mit eigener Verbindung/Einstellungen; pro Account SOCKS5- oder HTTP-Proxy für die
  Spielverbindung. Bestehende Einstellungen werden automatisch übernommen (Account `main`).
- **Microsoft-Login besser geschützt:** Token-Dateien verschlüsselt (AES-256-GCM, Schlüssel `data/auth.key`), Anmelde-Link nur für
  Microsoft-Adressen, Code nicht im Journal, kein Dauer-Neuanfordern von Codes, Dateirechte-Prüfung, Überschreiben beim Löschen.
- Update-Prüfung, Signaturverfahren und Schlüsselbehandlung unverändert.

## 3.4.0

- **Umbenennung:** Das Projekt heißt jetzt **stasiscore-afk** (Dienst, Installationsordner, Dateinamen). Der Installer übernimmt
  bestehende Installationen von `/opt/hugo-afk` automatisch.
- **Mehrsprachig (EN/DE):** Weboberfläche, Server-Logs, Fehlermeldungen, Tooltips, Installer und Tools. Standard ist Englisch;
  Sprachwahl oben rechts in der Weboberfläche, gespeichert im Browser und in `config.json`.
- Update-Prüfung und Signaturverfahren unverändert.

## 3.3.0 – erste veröffentlichte Version

- **Auto-AFK:** Warten nach dem Join → optionaler Lobby-Befehl → `/afk` → keinerlei Bewegung. Erkennung des AFK-Zustands über die
  Position, automatisches Neuverbinden nach Kick, Restart oder Lobby-Wechsel.
- **Weiterleitungen (Transfer, ab Minecraft 1.20.5):** Der Client folgt Server-Weiterleitungen und beantwortet Cookie-Anfragen.
- **Web-Oberfläche:** Hauptschalter Start/Stop, Live-Chat, Befehlszeile, Status (Gesundheit, Hunger, Position), Einstellungen,
  Info-Symbole mit Erklärungen, Hell-/Dunkelmodus, Handy-tauglich.
- **Updates:** Update-Datei im Browser hochladen; nur digital signierte Updates (Ed25519); automatischer Rückfall auf die
  vorherige Version; Downgrade-Schutz.
- **Installer:** Ein-Datei-Installer für Raspberry Pi OS (eigener Systembenutzer, HTTPS-Zertifikat, systemd-Härtung, automatischer
  Rückfall, wählt bei belegtem Port 8080 automatisch einen freien Port).
- **Sicherheit:** Passwort mit scrypt, Einrichtungs-Code, Anmeldesperre, Sitzungs-Cookie (`__Host-`), strenge Sicherheits-Header
  (CSP), Zugriff standardmäßig nur aus dem Heimnetz.
