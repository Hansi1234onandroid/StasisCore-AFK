# Änderungsprotokoll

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
