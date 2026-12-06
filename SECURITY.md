# Sicherheit

## Sicherheitslücke melden

Bitte melde Sicherheitslücken **nicht** als öffentliches Issue, sondern privat:
Reiter **Security** → **Report a vulnerability** (die Funktion muss in den Repository-Einstellungen unter
*Settings → Code security* aktiviert sein). Beschreibe kurz, was du gefunden hast und wie man es nachvollziehen kann.

## Unterstützte Versionen

Sicherheitskorrekturen gibt es nur für die jeweils neueste Version (siehe *Releases*).

## Was du selbst beachten solltest

- Das Web-Interface gehört **nicht** ins offene Internet. Standardmäßig ist es nur aus dem Heimnetz erreichbar – lass das so.
  Für Zugriff von unterwegs nutze ein VPN (z. B. Tailscale oder WireGuard) statt einer Portfreigabe.
- Lade niemals den Ordner `data/` hoch oder teile ihn: Er enthält deinen Passwort-Hash, den Microsoft-Login und das Zertifikat.
- Spiele Updates nur aus vertrauenswürdiger Quelle ein. Das Programm akzeptiert ohnehin nur signierte Updates.
