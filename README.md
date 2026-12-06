# stasiscore-afk

Ein sparsamer, grafikloser **Minecraft-Java-Client mit Web-Oberfläche** für den Raspberry Pi. Er hält ein Konto dauerhaft auf einem
Server, führt nach dem Beitritt automatisch deine Befehle aus (z. B. `/afk`), bewegt sich danach nie mehr und verbindet sich nach
Kick, Server-Neustart oder Lobby-Wechsel von selbst wieder.

<p>
  <img src="docs/screenshot-desktop.png" alt="Web-Oberfläche am PC" width="62%">
  <img src="docs/screenshot-mobile.png" alt="Web-Oberfläche am Handy (dunkel)" width="26%">
</p>

> **Projektstatus:** Hobbyprojekt, frühe Version. Die Installation und der Betrieb auf einem Raspberry Pi 3B+ mit Raspberry Pi OS
> Lite (Debian 13) wurden ausprobiert. Neuere Funktionen (Server-Weiterleitung, Update-Fenster) wurden bisher vor allem gegen einen
> simulierten Server getestet. Rückmeldungen und Fehlerberichte sind willkommen (Reiter *Issues*).

## Was kann es?

- **Auto-AFK:** Nach dem Beitritt kurz warten → optional ein Lobby-Befehl (z. B. `/server smp`) → `/afk` → **keinerlei Bewegung**.
  Ob der Client wirklich im AFK-Zustand ist, erkennt er daran, dass seine Position unverändert bleibt.
- **Selbstheilend:** Bei Kick, Verbindungsabbruch, Server-Neustart oder Lobby-Wechsel startet der Ablauf automatisch neu
  (einstellbare Wartezeit). Ist das Konto noch angemeldet („bereits online“), wartet er länger.
- **Server-Weiterleitungen:** Versteht den Transfer-Mechanismus moderner Server (ab Minecraft 1.20.5) samt Cookies.
- **Web-Oberfläche** (Handy und PC, hell/dunkel): Start/Stop-Hauptschalter, Live-Chat, Befehlszeile, Status (Gesundheit, Hunger,
  Position), alle Einstellungen, zu jeder Funktion ein Info-Symbol mit Erklärung.
- **Ressourcenschonend:** Kein Rendering, keine Welt-Berechnung, keine Physik – nur Netzwerkpakete. Der Speicherverbrauch steht im
  Dashboard.
- **Updates ohne Terminal:** Update-Datei im Browser hochladen, nur digital signierte Updates, automatischer Rückfall.
- **Läuft dauerhaft:** Startet nach Stromausfall/Neustart von selbst (systemd).

## Voraussetzungen

- Raspberry Pi (getestet: 3B+) mit **Raspberry Pi OS** (Lite reicht) – andere Debian/Ubuntu-Systeme sollten ebenfalls funktionieren
- Internetverbindung bei der Installation (lädt Node.js ≥ 18 und die Abhängigkeiten)
- Ein Minecraft-Java-Konto (Microsoft-Login, einmalig per Code im Browser)
- **Nur Linux.** Die Kernanwendung (Node.js) ist plattformunabhängig, der Installer ist es nicht (siehe FAQ).

## Installation

### 1. Installer herunterladen

Rechts auf der Projektseite unter **Releases** die Datei `stasiscore-afk-setup-v….sh` herunterladen.
*(Alternativ selbst bauen: siehe „Für Entwickler“.)*

### 2. Auf den Pi bringen und starten

**Vom PC** (Windows PowerShell, Mac oder Linux Terminal) – `BENUTZER` und `PI-NAME` durch deine Angaben ersetzen:

```bash
scp stasiscore-afk-setup-v3.4.0-….sh BENUTZER@PI-NAME:~
ssh BENUTZER@PI-NAME
bash stasiscore-afk-setup-v3.4.0-….sh        # optional: add "de" for German installer messages
```

**Vom Handy:** In Termux (oder einer anderen SSH-App) genauso. Alternativ die Datei `stasiscore-afk-paste-v….txt` aus dem Release
öffnen, den gesamten Text kopieren und in der SSH-Sitzung auf dem Pi einfügen.

Der Installer fragt einmal nach dem `sudo`-Passwort deines Pi-Benutzers und dauert einige Minuten. Am Ende zeigt er die **Adresse**
(`https://<IP-des-Pi>:8080`) und einen **Einrichtungs-Code**.

### 3. Im Browser einrichten

1. Adresse öffnen. Der Browser warnt einmalig („Nicht sicher“), weil das HTTPS-Zertifikat auf dem Pi selbst erzeugt wurde:
   *Erweitert → Weiter*. Die Verbindung ist trotzdem verschlüsselt (der Installer zeigt den Fingerabdruck zum Vergleichen).
2. **Einrichtungs-Code** eingeben und ein Passwort (mindestens 10 Zeichen) wählen.
3. Im Willkommens-Assistenten **Server-Adresse** und **Microsoft-E-Mail** eintragen → *Speichern & verbinden*.
   Beim ersten Mal erscheint ein Microsoft-Code, den du auf der angezeigten Seite eingibst. Der Login wird lokal gespeichert.
4. Mit dem Hauptschalter **▶ Start** startet alles (Verbinden + Auto-AFK).

## Auto-AFK im Detail

Ablauf nach jedem Beitritt: **Warten → (Lobby-Befehl → auf Server-Wechsel warten →) `/afk` → Position beobachten.**
„Im AFK“ gilt, sobald die Position für eine eingestellte Zeit unverändert bleibt. Ändert der Server später Position oder Welt
(Lobby, Restart, Kick), startet der Ablauf neu. Der Client sendet nach `/afk` **nie** Bewegungs- oder Blickpakete.

| Einstellung | Standard | Bedeutung |
|---|---|---|
| Wartezeit vor `/afk` | 4 s | Zeit nach dem Beitritt, bevor der erste Befehl gesendet wird |
| Lobby-Befehl | leer | Optional, wird vor `/afk` gesendet (z. B. `/server smp`) |
| Max. Wartezeit auf Server-Wechsel | 6 s | So lange wartet er nach dem Lobby-Befehl |
| AFK-Befehl | `/afk` | Befehl, der den AFK-Zustand auslöst |
| Position ruhig für | 8 s | Ab dann gilt der Client als „im AFK“ |
| Verloren ab Abweichung | 5 Blöcke | Weicht die Position weiter ab, startet der Ablauf neu |
| Schonfrist nach AFK-Start | 30 s | Späte Teleports zählen noch zum Ablauf |
| Timeout beim Betreten | 45 s | Danach zählt es als Fehlversuch |
| Max. Versuche | 5 | Danach 5 Minuten Pause statt Befehls-Spam |
| Bestätigungs-/Rauswurf-Text | leer | Optionale Textbausteine (mit Komma getrennt) aus Server-Meldungen |
| Reconnect-Pause | 30 s | Wartezeit zwischen Verbindungsversuchen |

## Updates

- **Im Browser:** Karte **Updates** → *Update-Datei auswählen* (`.tgz`). Die Datei wird geprüft (Signatur, Inhalt, Version),
  installiert wird erst nach deiner Bestätigung. Einstellungen, Passwort und Login bleiben erhalten.
- **Nur signierte Updates:** Der Client akzeptiert ausschließlich Updates, die mit dem zum Installer passenden privaten Schlüssel
  signiert sind (Ed25519). Die Signatur wird bei jedem Start erneut geprüft. Ältere Versionen werden abgelehnt.
- **Rückfall:** Startet ein Update nicht, wechselt der Client selbst zur vorherigen Version. Von Hand: Knopf *Vorherige Version*
  oder `sudo stasiscore-afk-rollback`.
- **Per Installer:** Die Installer-Datei einer neueren Version erneut ausführen. Einstellungen bleiben erhalten; startet die neue
  Version nicht, stellt der Installer die alte wieder her.

## Sicherheit

- Einrichtung nur mit Einrichtungs-Code vom Pi, Passwort mit **scrypt** gespeichert, Anmeldesperre nach Fehlversuchen
- **HTTPS**, Sitzungs-Cookie (`__Host-`, `HttpOnly`, `SameSite=Strict`), strenge Sicherheits-Header (u. a. CSP mit Nonce)
- Web-Interface standardmäßig **nur aus dem Heimnetz** erreichbar
- Programm läuft als eigener Systembenutzer unter `/opt/stasiscore-afk`; der Programmcode gehört `root` und ist für den Dienst nicht
  veränderbar; systemd-Härtung; Abhängigkeiten werden ohne Installationsskripte installiert (`--ignore-scripts`)
- Der Microsoft-Login liegt (wie bei jedem Client) lokal in `data/auth` und ist nur für den Dienstbenutzer lesbar

**Grenzen:** Das Projekt wurde nicht von Dritten geprüft. Das Zertifikat ist selbst erzeugt (Browser-Warnung). Wer Administrator-Zugriff
auf den Pi hat, kann den gespeicherten Login auslesen. Das Web-Interface gehört nicht ins offene Internet – für Zugriff von
unterwegs ein VPN (z. B. Tailscale) nutzen. Details und Meldeweg: [SECURITY.md](SECURITY.md).

## FAQ

**Der Server sagt „Server ist voll“ oder lässt mich nicht rein.** Das entscheidet der Server. Der Client versucht es automatisch
alle paar Sekunden erneut (Reconnect-Pause einstellbar).

**„Du bist bereits online/angemeldet“.** Das Konto ist noch woanders angemeldet (PC, Handy, anderes Programm) oder eine alte
Verbindung hängt noch. Beenden, dann wartet der Client länger und versucht es erneut. Für den Bot ist ein eigenes Konto am sichersten.

**Im Chat stehen leere Zeilen oder Kästchen.** Server mit eigenem Texture Pack nutzen Sonderzeichen als Bilder. Die kann die
Web-Oberfläche nicht darstellen.

**Läuft es auf Windows?** Noch nicht. Der Programmkern läuft mit Node.js auch unter Windows, aber Installer, Dienst-Einrichtung,
Zertifikat-Erzeugung und Dateirechte sind für Linux gebaut. Eine Windows-Version wäre möglich, ist aber noch nicht umgesetzt.

**Bekommt der Pi Probleme mit meiner Minecraft-Version?** Die Protokoll-Unterstützung kommt von der Bibliothek
[`minecraft-protocol`](https://github.com/PrismarineJS/node-minecraft-protocol). Sehr neue Minecraft-Versionen werden dort oft erst
etwas später unterstützt. Die Version kann in den Einstellungen festgelegt werden (leer = automatisch).

## Für Entwickler

```
src/          Programm (index.js), Starter mit Signaturprüfung (launcher.js), Signatur-Modul (verify.js)
public/       Web-Oberfläche (index.html) und Anmeldeseite (login.html) – je eine Datei, ohne externe Ressourcen
installer/    Vorlage des Ein-Datei-Installers (header.sh)
tools/        build-installer.sh, generate-key.js, make-update.js
docs/         Screenshots
```

Lokal ausprobieren (ohne Pi): `npm install`, dann `node src/index.js` und `http://localhost:8080` öffnen. Es entsteht ein Ordner
`data/` (nicht ins Repository!). Es gibt noch **keine automatisierten Tests**.

**Installer bauen** (Linux, Mac, Windows mit *Git Bash* oder WSL):

```bash
bash tools/build-installer.sh      # Ergebnis im Ordner dist/
```

Wenn im Projektordner eine `package-lock.json` liegt (mit `npm install --package-lock-only` erzeugen), wird sie eingepackt und
der Installer installiert exakt diese Versionen (`npm ci`).

**Eigenen Update-Schlüssel erzeugen** (wenn du eigene Updates veröffentlichen willst):

```bash
node tools/generate-key.js                          # erzeugt den privaten Schlüssel in ~/.hugo-afk-signing/ und trägt den öffentlichen in src/verify.js ein
bash tools/build-installer.sh                       # neuen Installer bauen und installieren
node tools/make-update.js 3.4.0 "Hinweise" stasiscore-afk-update-v3.4.0.tgz   # signiertes Update für das Browser-Fenster
```

Der private Schlüssel gehört **nie** ins Repository und nie auf den Pi. Ohne eigenen Schlüssel akzeptiert ein selbst gebauter
Installer nur Updates des ursprünglichen Herausgebers.

## Sprache / Language

Die Weboberfläche ist standardmäßig **Englisch**; oben rechts schaltet ein Auswahlfeld (EN/DE) sofort um. Die Auswahl wird im Browser (`localStorage`) und in `data/config.json` (`lang`, steuert Logs und Fehlermeldungen des Servers) gespeichert. Installer und Tools: `STASISCORE_LANG=de` bzw. Argument `de`.

The web interface is **English by default**; the EN/DE selector at the top right switches instantly. The choice is stored in the browser (`localStorage`) and in `data/config.json` (`lang`, controls server logs and error messages). Installer and tools: `STASISCORE_LANG=de` or the argument `de`.

## Hinweise

- Dieses Projekt steht in **keiner Verbindung zu Mojang, Microsoft oder einem Minecraft-Server**. „Minecraft“ ist eine Marke von Mojang.
- **Prüfe die Regeln des Servers.** Viele Server verbieten AFK-Clients/Bots oder eigene Clients; ein Verstoß kann zur Sperre des
  Kontos auf dem Server führen. Nutzung auf eigene Verantwortung.
- Die Software wird ohne Gewähr bereitgestellt (siehe Lizenz).

## Lizenz

[MIT](LICENSE)
