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
- Lade niemals den Ordner `data/` hoch oder teile ihn: Er enthält deinen Passwort-Hash, den Microsoft-Login, das Zertifikat und den Schlüssel `auth.key`.
- Spiele Updates nur aus vertrauenswürdiger Quelle ein. Das Programm akzeptiert ohnehin nur signierte Updates.

## Was das Programm schützt

- Passwort: scrypt-Hash, Anmeldesperre pro IP (5 Fehlversuche = 15 Min.), pro IP nur eine Passwort-/Code-Prüfung gleichzeitig.
- Optional 2FA (TOTP) und Anmelde-Protokoll (letzte 50 Logins).
- Microsoft-Login, Discord-Token, Proxy-Passwort und das 2FA-Secret liegen **verschlüsselt** (AES-256-GCM, Schlüssel `data/auth.key`), nicht im Klartext.
- Updates: nur Ed25519-signierte Pakete; der private Schlüssel liegt nie auf dem Gerät.
- Server-Weiterleitungen auf private/lokale Adressen werden abgelehnt.

## Bekannte Restrisiken

- `!say` im Discord-Bot sendet beliebige Chat-Befehle: Wer dein Discord-Konto oder den Bot-Token kontrolliert, steuert den Account.
- Kein Host-Header-Check (DNS-Rebinding); Risiko gering wegen Passwort und Cookie-Schutz.
