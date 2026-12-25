#!/usr/bin/env bash
# =====================================================================
#  stasiscore-afk 3.8.0 – single-file installer for Raspberry Pi OS (Lite)
#  Usage:  bash stasiscore-afk-setup.sh [de|en]     (as a normal user, NOT with sudo in front)
#  Language: English by default; German with the argument "de" or STASISCORE_LANG=de.
#
#  - First install AND update: just run it again (updates also work in the browser under "Updates"). Settings,
#    password and Microsoft login are kept. If the new version does not start, the previous one is
#    restored automatically.
#  - Everything else (password, server, account) is set up in the browser afterwards.
# =====================================================================
set -euo pipefail

UI=en; case "${STASISCORE_LANG:-${1:-}}" in de) UI=de;; esac
T() { if [ "$UI" = de ]; then printf '%s' "$2"; else printf '%s' "$1"; fi; }   # T "english" "deutsch"

if [ "$(id -u)" -eq 0 ]; then echo "$(T "Please do NOT run as root. Usage:  bash $0" "Bitte NICHT als root starten. Aufruf:  bash $0")"; exit 1; fi
command -v sudo >/dev/null 2>&1 || { echo "$(T "ERROR: 'sudo' is missing. Please run as a user with sudo rights." "FEHLER: 'sudo' fehlt. Bitte als Benutzer mit sudo-Rechten starten.")"; exit 1; }

APP=/opt/stasiscore-afk
SVC=stasiscoreafk
UNIT=/etc/systemd/system/stasiscore-afk.service
EXPECT_SHA="__SHA__"
say() { printf '\n\033[1;32m==> %s\033[0m\n' "$*"; }
# Bedrock braucht Node 24 (nur 64-Bit); 32-Bit läuft nur mit Java (ab Node 18)
case "$(uname -m)" in aarch64|x86_64) NODE_WANT=24; NODE_LINE=v24.x;; *) NODE_WANT=18; NODE_LINE=v20.x;; esac
need_node() { command -v node >/dev/null 2>&1 && [ "$(node -p 'process.versions.node.split(".")[0]')" -ge "${1:-$NODE_WANT}" ]; }

echo "$(T "Installing stasiscore-afk. You will be asked for your 'sudo' password in a moment (your Pi user password)." "stasiscore-afk wird installiert. Gleich wird dein Passwort für 'sudo' abgefragt (dein Pi-Benutzer-Passwort).")"
sudo -v

# ---------------------------------------------------------------- 1
say "$(T "1/7  Checking file" "1/7  Datei prüfen")"
ACT_SHA=$(sed '1,/^__ARCHIVE__$/d' "$0" | sha256sum | cut -d' ' -f1)
if [ "$ACT_SHA" != "$EXPECT_SHA" ]; then
  echo "$(T "ERROR: The file is incomplete or damaged (e.g. while copying/pasting)." "FEHLER: Die Datei ist unvollständig oder beschädigt (z. B. beim Kopieren/Einfügen).")"
  echo "$(T "Please copy everything again, completely, or transfer the file again." "Bitte alles erneut und vollständig kopieren bzw. die Datei neu übertragen.")"; exit 1
fi
echo "$(T "File is complete and unmodified." "Datei ist vollständig und unverändert.")"

# ---------------------------------------------------------------- 2
say "$(T "2/7  Providing Node.js and OpenSSL" "2/7  Node.js und OpenSSL bereitstellen")"
install_node_tarball() {   # Rückfall, falls das Paket aus dem Pi-OS-Archiv zu alt ist: offizielles Archiv + Prüfsumme
  local A T BASE FILE
  case "$(uname -m)" in armv7l) A=armv7l;; aarch64) A=arm64;; x86_64) A=x64;; *) echo "$(T "Unsupported architecture: $(uname -m)" "Nicht unterstützte Architektur: $(uname -m)")"; return 1;; esac
  sudo apt-get install -y curl ca-certificates xz-utils
  T=$(mktemp -d); BASE=https://nodejs.org/dist/latest-$NODE_LINE
  curl -fsSL "$BASE/SHASUMS256.txt" -o "$T/SUMS"
  FILE=$(grep -oE "node-v[0-9.]+-linux-$A\.tar\.xz" "$T/SUMS" | head -1)
  [ -n "$FILE" ] || { echo "$(T "No matching Node.js archive found." "Kein passendes Node.js-Archiv gefunden.")"; return 1; }
  curl -fsSL "$BASE/$FILE" -o "$T/$FILE"
  (cd "$T" && grep " $FILE\$" SUMS | sha256sum -c -) || { echo "$(T "Checksum of the Node.js file does NOT match – aborting." "Prüfsumme der Node.js-Datei stimmt NICHT – Abbruch.")"; return 1; }
  sudo rm -rf /usr/local/lib/nodejs/stasiscore-node; sudo mkdir -p /usr/local/lib/nodejs/stasiscore-node
  sudo tar -xJf "$T/$FILE" -C /usr/local/lib/nodejs/stasiscore-node --strip-components=1
  for b in node npm npx; do sudo ln -sf "/usr/local/lib/nodejs/stasiscore-node/bin/$b" "/usr/local/bin/$b"; done
  rm -rf "$T"
}
if ! need_node; then
  sudo apt-get update -y
  sudo apt-get install -y nodejs npm || true            # bevorzugt aus den signierten Raspberry-Pi-OS-Quellen
  need_node || install_node_tarball || true
  hash -r
fi
need_node 18 || { echo "$(T "ERROR: Node.js (version 18 or newer) could not be installed." "FEHLER: Node.js (Version 18 oder neuer) konnte nicht installiert werden.")"; exit 1; }
command -v npm >/dev/null 2>&1 || sudo apt-get install -y npm
command -v openssl >/dev/null 2>&1 || sudo apt-get install -y openssl
echo "$(T "Node.js $(node -v) ready." "Node.js $(node -v) bereit.")"

# ---------------------------------------------------------------- 3
say "$(T "3/7  Installing program to $APP" "3/7  Programm installieren nach $APP")"
TMP=$(mktemp -d); trap 'rm -rf "$TMP"' EXIT
sed '1,/^__ARCHIVE__$/d' "$0" | base64 -d | tar xz -C "$TMP"
OLD_APP=/opt/hugo-afk
if [ -d "$OLD_APP" ] && [ ! -e "$APP" ]; then   # migrate an installation made under the old name
  echo "$(T "Migrating existing installation from $OLD_APP to $APP …" "Übernehme bestehende Installation von $OLD_APP nach $APP …")"
  sudo systemctl stop hugo-afk >/dev/null 2>&1 || true
  sudo systemctl disable hugo-afk >/dev/null 2>&1 || true
  sudo rm -f /etc/systemd/system/hugo-afk.service /usr/local/bin/hugo-afk-rollback
  sudo mv "$OLD_APP" "$APP"
  sudo systemctl daemon-reload
fi
id "$SVC" >/dev/null 2>&1 || sudo useradd --system --user-group --home-dir "$APP" --no-create-home --shell /usr/sbin/nologin "$SVC"
sudo systemctl stop stasiscore-afk >/dev/null 2>&1 || true     # laufende/alte Version anhalten
sudo mkdir -p "$APP"
HAD_PREV=0
if [ -d "$APP/src" ]; then                                # vorherige Version für den Rückfall aufbewahren
  sudo rm -rf "$APP/.prev"; sudo mkdir "$APP/.prev"
  for x in src public package.json package-lock.json node_modules; do [ -e "$APP/$x" ] && sudo mv "$APP/$x" "$APP/.prev/"; done
  HAD_PREV=1
fi
sudo cp -r "$TMP/src" "$TMP/public" "$TMP/package.json" "$TMP/LICENSE" "$APP/"
[ -f "$TMP/package-lock.json" ] && sudo cp "$TMP/package-lock.json" "$APP/" || true   # festgeschriebene Abhängigkeiten (falls mitgeliefert)
sudo mkdir -p "$APP/data/tls" "$APP/data/auth"
if ! sudo test -f "$APP/data/config.json"; then                 # Einstellungen früherer Installationen übernehmen
  for OLD in "$HOME/hugo-afk-lite/data" "$HOME/hugo-afk/data"; do
    if [ -f "$OLD/config.json" ]; then sudo cp -a "$OLD/." "$APP/data/"; echo "$(T "Settings taken over from $OLD." "Einstellungen aus $OLD übernommen.")"; break; fi
  done
fi
sudo rm -rf "$APP/data/versions" "$APP/data/current.json"    # Reste der früheren Update-Funktion
sudo chown -R root:root "$APP/src" "$APP/public" "$APP/package.json" "$APP"/package-lock.json 2>/dev/null || true
sudo chmod 755 "$APP"

# ---------------------------------------------------------------- 4
say "$(T "4/7  Setting up encryption (HTTPS)" "4/7  Verschlüsselung (HTTPS) einrichten")"
if ! sudo test -f "$APP/data/tls/cert.pem"; then
  SAN="DNS:$(hostname),DNS:$(hostname).local,DNS:localhost,IP:127.0.0.1"
  for ip in $(hostname -I 2>/dev/null); do case "$ip" in *[!0-9.]*) ;; *) SAN="$SAN,IP:$ip";; esac; done
  sudo openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -nodes -days 3650 \
       -keyout "$APP/data/tls/key.pem" -out "$APP/data/tls/cert.pem" -subj "/CN=stasiscore-afk" \
       -addext "subjectAltName=$SAN" >/dev/null 2>&1 \
    || { echo "$(T "ERROR: The HTTPS certificate could not be created (OpenSSL)." "FEHLER: Das HTTPS-Zertifikat konnte nicht erstellt werden (OpenSSL).")"; exit 1; }
  echo "$(T "Certificate created." "Zertifikat erstellt.")"
else
  echo "$(T "Existing certificate is kept." "Vorhandenes Zertifikat wird weiterverwendet.")"
fi
sudo chown -R "$SVC:$SVC" "$APP/data"
sudo chmod 700 "$APP/data"; sudo chmod -R go-rwx "$APP/data"

# ---------------------------------------------------------------- 5
say "$(T "5/7  Installing dependencies (takes a few minutes on the Pi)" "5/7  Abhängigkeiten installieren (dauert auf dem Pi ein paar Minuten)")"
sudo bash -c "cd '$APP' && umask 022 && if [ -f package-lock.json ]; then npm ci --omit=dev --no-audit --no-fund --ignore-scripts --loglevel=error || npm install --omit=dev --no-audit --no-fund --ignore-scripts --loglevel=error; else npm install --omit=dev --no-audit --no-fund --ignore-scripts --loglevel=error; fi"

# Rückfall-Skript (auch manuell nutzbar: sudo stasiscore-afk-rollback)
sudo tee /usr/local/bin/stasiscore-afk-rollback >/dev/null <<'RBEOF'
#!/usr/bin/env bash
# Switches between the current and the previous program version (settings stay untouched).
set -e
APP=/opt/stasiscore-afk
UI=en; [ "${STASISCORE_LANG:-}" = de ] && UI=de
T() { if [ "$UI" = de ]; then printf '%s' "$2"; else printf '%s' "$1"; fi; }
[ "$(id -u)" -eq 0 ] || { echo "$(T "Please run with sudo:  sudo stasiscore-afk-rollback" "Bitte mit sudo starten:  sudo stasiscore-afk-rollback")"; exit 1; }
[ -d "$APP/.prev/src" ] || { echo "$(T "There is no previous version." "Es gibt keine vorherige Version.")"; exit 1; }
systemctl stop stasiscore-afk || true
rm -rf "$APP/.cur"; mkdir "$APP/.cur"
for x in src public package.json package-lock.json node_modules; do [ -e "$APP/$x" ] && mv "$APP/$x" "$APP/.cur/"; done
for x in src public package.json package-lock.json node_modules; do [ -e "$APP/.prev/$x" ] && mv "$APP/.prev/$x" "$APP/"; done
rm -rf "$APP/.prev"; mv "$APP/.cur" "$APP/.prev"
systemctl start stasiscore-afk
echo "$(T "Done: the previous version is active again." "Fertig: vorherige Version ist wieder aktiv.")"
RBEOF
sudo chmod 755 /usr/local/bin/stasiscore-afk-rollback

# ---------------------------------------------------------------- 6
say "$(T "6/7  Setting up permanent operation (starts automatically after reboot/power loss)" "6/7  Dauerbetrieb einrichten (startet automatisch nach Neustart/Stromausfall)")"
write_unit() {   # $1 = 1: volle Härtung, 0: Basis-Härtung (Rückfall, falls das System etwas nicht unterstützt)
  local HARDEN
  if [ "$1" = "1" ]; then HARDEN="NoNewPrivileges=true
PrivateTmp=true
PrivateDevices=true
ProtectSystem=strict
ProtectHome=true
ReadWritePaths=$APP/data
ProtectKernelTunables=true
ProtectKernelModules=true
ProtectControlGroups=true
RestrictAddressFamilies=AF_INET AF_INET6 AF_UNIX AF_NETLINK
RestrictNamespaces=true
RestrictRealtime=true
LockPersonality=true
CapabilityBoundingSet="
  else HARDEN="NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=full
ProtectHome=true"; fi
  sudo tee "$UNIT" >/dev/null <<UNITEOF
[Unit]
Description=stasiscore-afk Minecraft client
After=network-online.target time-sync.target
Wants=network-online.target time-sync.target
StartLimitIntervalSec=0

[Service]
Type=simple
User=$SVC
Group=$SVC
WorkingDirectory=$APP
ExecStart=$(command -v node) --max-old-space-size=160 --max-semi-space-size=1 $APP/src/launcher.js
Restart=always
RestartSec=10
Nice=5
MemoryHigh=250M
MemoryMax=350M
UMask=0077
$HARDEN

[Install]
WantedBy=multi-user.target
UNITEOF
  sudo systemctl daemon-reload
}
# Freien Port wählen: Ist der gewünschte Port (Standard 8080) von einem anderen Programm belegt, wird automatisch ein freier genommen
port_free() { node -e "const s=require('net').createServer();s.on('error',()=>process.exit(1));s.listen($1,'0.0.0.0',()=>s.close(()=>process.exit(0)))" 2>/dev/null; }
WANT=8080
sudo test -f "$APP/data/config.json" && WANT=$(sudo node -p "Number((require('$APP/data/config.json').web||{}).port)||8080" 2>/dev/null || echo 8080)
PORT=""
for p in "$WANT" 8080 8443 8081 8888 9080 9443; do
  if port_free "$p"; then PORT=$p; break; fi
done
[ -n "$PORT" ] || { echo "$(T "ERROR: No free port found (8080, 8443, 8081, 8888, 9080, 9443 are all in use)." "FEHLER: Kein freier Port gefunden (8080, 8443, 8081, 8888, 9080, 9443 sind alle belegt).")"; exit 1; }
if [ "$PORT" != "$WANT" ]; then
  echo "$(T "Note: Port $WANT is already used by another program – stasiscore-afk uses port $PORT instead." "Hinweis: Port $WANT wird bereits von einem anderen Programm benutzt – stasiscore-afk nutzt stattdessen Port $PORT.")"
  sudo ss -ltnp 2>/dev/null | grep ":$WANT " | head -2 || true
fi
sudo env PORT="$PORT" CFG="$APP/data/config.json" node -e "
const fs=require('fs');let c={};try{c=JSON.parse(fs.readFileSync(process.env.CFG,'utf8'))}catch{}
c.web=c.web||{};c.web.port=Number(process.env.PORT);fs.writeFileSync(process.env.CFG,JSON.stringify(c,null,2),{mode:0o600})"
sudo chown "$SVC:$SVC" "$APP/data/config.json"; sudo chmod 600 "$APP/data/config.json"

# Checks that stasiscore-afk (and not some other program) answers on the port
app_up() {
  node -e "
const r=require('https').get({host:'127.0.0.1',port:$PORT,path:'/session',rejectUnauthorized:false,timeout:3000},res=>{let b='';res.on('data',d=>b+=d);res.on('end',()=>process.exit(res.statusCode===401&&/unauthorized|Nicht angemeldet/.test(b)?0:1))});
r.on('error',()=>process.exit(1));r.on('timeout',()=>{r.destroy();process.exit(1)})" 2>/dev/null
}
running_ok() {   # Dienst aktiv, nicht in Neustart-Schleife, und stasiscore-afk antwortet auf dem Web-Port
  local i
  for i in $(seq 1 40); do
    sleep 1
    if systemctl is-active --quiet stasiscore-afk && [ "$(systemctl show -p NRestarts --value stasiscore-afk 2>/dev/null || echo 0)" = "0" ] && app_up; then return 0; fi
  done
  return 1
}
failed() {
  echo; echo "$(T "ERROR: stasiscore-afk does not start. Last messages:" "FEHLER: stasiscore-afk startet nicht. Letzte Meldungen:")"; journalctl -u stasiscore-afk -n 25 --no-pager || true
  if [ "$HAD_PREV" = "1" ]; then
    echo; echo "$(T "Restoring the previous version …" "Stelle die vorherige Version wieder her …")"; sudo /usr/local/bin/stasiscore-afk-rollback \
      && echo "$(T "The previous version is running again. Your settings are unchanged." "Die vorherige Version läuft wieder. Deine Einstellungen sind unverändert.")" || true
  fi
  exit 1
}

# Sicherheitsprüfung: lässt sich die Bibliothek als Dienstbenutzer laden?
( cd "$APP" && sudo -u "$SVC" node -e "require('minecraft-protocol');require('$APP/src/verify.js')" ) >/dev/null 2>&1 || { echo "$(T "ERROR: The dependencies cannot be loaded." "FEHLER: Die Abhängigkeiten sind nicht ladbar.")"; failed; }

write_unit 1
sudo systemctl enable stasiscore-afk >/dev/null 2>&1
sudo systemctl restart stasiscore-afk
if ! running_ok; then
  echo "$(T "Note: Start with full hardening not possible – trying basic hardening." "Hinweis: Start mit voller Härtung nicht möglich – versuche es mit der Basis-Härtung.")"
  write_unit 0
  sudo systemctl restart stasiscore-afk
  running_ok || failed
fi

# ---------------------------------------------------------------- 7
say "7/7  Fertig"
IP=$(hostname -I | awk '{print $1}')
FP=$(sudo openssl x509 -in "$APP/data/tls/cert.pem" -noout -fingerprint -sha256 2>/dev/null | cut -d= -f2)
CODE=$(sudo cat "$APP/data/setup-code.txt" 2>/dev/null || true)

echo
echo "  ✅  $(T "stasiscore-afk is running and starts automatically after every reboot." "stasiscore-afk läuft und startet nach jedem Neustart automatisch.")"
echo
echo "  1) $(T "Open in your browser:" "Öffne im Browser:")   https://$IP:$PORT"
echo "     $(T "The browser shows \"Not secure\" once (self-generated certificate):" "Der Browser zeigt einmalig \"Nicht sicher\" (selbst erzeugtes Zertifikat):")"
echo "     $(T "→ \"Advanced\" → \"Continue\". The connection is still encrypted." "→ \"Erweitert\" → \"Weiter\". Die Verbindung ist trotzdem verschlüsselt.")"
echo "     $(T "Fingerprint to compare (SHA-256):" "Fingerabdruck zum Vergleichen (SHA-256):")"
echo "     $FP"
if [ -n "$CODE" ]; then
echo
echo "  2) $(T "Setup code:" "Einrichtungs-Code:")  $CODE"
echo "     $(T "Enter it on the page and choose your password." "Gib ihn auf der Seite ein und wähle dein Passwort.")"
echo "     $(T "Server, account and everything else are set up in the browser afterwards." "Server, Konto und alles Weitere stellst du danach im Browser ein.")"
else
echo
echo "  2) $(T "Sign in with your existing password." "Melde dich mit deinem bisherigen Passwort an.")"
fi
echo
echo "  $(T "Update:" "Update:")        $(T "in the browser under \"Updates\" select a new update file (.tgz) – or run the installer" "im Browser unter \"Updates\" eine neue Update-Datei (.tgz) auswählen – oder die Installer-Datei")"
echo "                 $(T "of a newer version again. Settings are kept in both cases." "einer neuen Version erneut ausführen. Einstellungen bleiben in beiden Fällen erhalten.")"
echo "  $(T "Roll back:" "Zurückrollen:")  sudo stasiscore-afk-rollback"
echo "  $(T "Live log:" "Live-Log:")      journalctl -u stasiscore-afk -f"
echo "  $(T "Forgot password?" "Passwort vergessen?")  sudo systemctl stop stasiscore-afk && \\"
echo "     sudo sed -i 's/\"passHash\": *\"[^\"]*\"/\"passHash\": \"\"/' $APP/data/config.json && sudo systemctl start stasiscore-afk"
echo "     $(T "(the setup appears again afterwards; new code: sudo cat $APP/data/setup-code.txt)" "(danach erscheint wieder die Einrichtung; neuer Code: sudo cat $APP/data/setup-code.txt)")"
if [ -d "$HOME/hugo-afk" ] || [ -d "$HOME/hugo-afk-lite" ]; then
echo
echo "  $(T "Note: The old folders ~/hugo-afk and ~/hugo-afk-lite are no longer needed and can be" "Hinweis: Die alten Ordner ~/hugo-afk und ~/hugo-afk-lite werden nicht mehr gebraucht und können")"
echo "  $(T "deleted after a successful test (your data was taken over to $APP/data)." "nach einem erfolgreichen Test gelöscht werden (deine Daten wurden nach $APP/data übernommen).")"
fi
echo
exit 0
__ARCHIVE__
