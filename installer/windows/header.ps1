# =====================================================================
#  stasiscore-afk 3.7.0 - single-file installer for Windows 10/11 (x64, arm64)
#  Usage:  powershell -ExecutionPolicy Bypass -File stasiscore-afk-setup.ps1 [de|en]
#  Language: English by default; German with the argument "de" or STASISCORE_LANG=de.
#  Re-run for updates (also possible in the browser under "Updates"). Settings, password and login are kept.
# =====================================================================
param([string]$Lang = '', [switch]$Elevated)
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
if (-not $Lang) { $Lang = $env:STASISCORE_LANG }
$DE = ($Lang -eq 'de')
function T($en, $de) { if ($DE) { $de } else { $en } }
function Say($m) { Write-Host ""; Write-Host "==> $m" -ForegroundColor Green }
function Fail($m) { Write-Host ""; Write-Host $m -ForegroundColor Red; if ($Elevated) { Read-Host (T 'Press Enter to close' 'Enter zum Schliessen') | Out-Null }; exit 1 }

$isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $isAdmin) {
  Write-Host (T 'Administrator rights are needed - asking for permission ...' 'Administratorrechte noetig - frage nach Erlaubnis ...')
  $a = @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', "`"$PSCommandPath`"", '-Elevated'); if ($DE) { $a += @('-Lang', 'de') }
  Start-Process powershell -Verb RunAs -ArgumentList $a
  exit 0
}

$APP = Join-Path $env:ProgramFiles 'StasisCore-AFK'
$TASK = 'stasiscore-afk'
$NODEDIR = Join-Path $APP 'runtime\node'
$NODE = Join-Path $NODEDIR 'node.exe'
$EXPECT_SHA = '__SHA__'
$ADM = '*S-1-5-32-544'; $SYS = '*S-1-5-18'; $USR = '*S-1-5-32-545'
function Icacls-Run { & icacls @args | Out-Null; if ($LASTEXITCODE -ne 0) { Fail ("icacls failed: " + ($args -join ' ')) } }

# ---------------------------------------------------------------- 1
Say (T '1/7  Checking file' '1/7  Datei pruefen')
$lines = [IO.File]::ReadAllLines($PSCommandPath)
$mark = [Array]::IndexOf($lines, '__ARCHIVE__')
if ($mark -lt 0 -or $mark -ge $lines.Length - 1) { Fail (T 'ERROR: The file is incomplete or damaged.' 'FEHLER: Die Datei ist unvollstaendig oder beschaedigt.') }
$b64 = $lines[($mark + 1)..($lines.Length - 1)] | Where-Object { $_ -ne '' -and $_ -ne '#>' }
$act = [BitConverter]::ToString([Security.Cryptography.SHA256]::Create().ComputeHash([Text.Encoding]::ASCII.GetBytes((($b64 -join "`n") + "`n")))).Replace('-', '').ToLower()
if ($act -ne $EXPECT_SHA) { Fail (T 'ERROR: The file is incomplete or damaged (e.g. when copying). Please transfer it again completely.' 'FEHLER: Die Datei ist unvollstaendig oder beschaedigt. Bitte erneut vollstaendig uebertragen.') }
Write-Host (T 'File is complete and unchanged.' 'Datei ist vollstaendig und unveraendert.')

# ---------------------------------------------------------------- 2
Say (T '2/7  Providing Node.js (own copy, system is not changed)' '2/7  Node.js bereitstellen (eigene Kopie, System bleibt unveraendert)')
function Node-Ok { (Test-Path $NODE) -and ([int](& $NODE -p 'parseInt(process.versions.node)') -ge 24) }
if (-not (Node-Ok)) {
  $arch = switch ($env:PROCESSOR_ARCHITECTURE) { 'AMD64' { 'x64' } 'ARM64' { 'arm64' } default { Fail "Unsupported architecture: $env:PROCESSOR_ARCHITECTURE" } }
  $base = 'https://nodejs.org/dist/latest-v24.x'
  $t = Join-Path $env:TEMP ('sc-node-' + [guid]::NewGuid().ToString('N')); New-Item -ItemType Directory $t | Out-Null
  try {
    Invoke-WebRequest "$base/SHASUMS256.txt" -OutFile "$t\SUMS" -UseBasicParsing
    $row = (Get-Content "$t\SUMS") | Where-Object { $_ -match "node-v[0-9.]+-win-$arch\.zip$" } | Select-Object -First 1
    if (-not $row) { Fail (T 'No matching Node.js archive found.' 'Kein passendes Node.js-Archiv gefunden.') }
    $sum, $file = $row -split '\s+', 2
    Invoke-WebRequest "$base/$file" -OutFile "$t\$file" -UseBasicParsing
    if ((Get-FileHash "$t\$file" -Algorithm SHA256).Hash.ToLower() -ne $sum.ToLower()) { Fail (T 'Checksum of the Node.js file does NOT match - aborting.' 'Pruefsumme der Node.js-Datei stimmt NICHT - Abbruch.') }
    Expand-Archive "$t\$file" -DestinationPath "$t\x" -Force
    # Update: die laufende alte node.exe ist gesperrt - erst jetzt (Download geprueft) anhalten
    Stop-ScheduledTask -TaskName $TASK -ErrorAction SilentlyContinue
    Get-Process node -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq $NODE } | Stop-Process -Force
    Start-Sleep 2
    if (Test-Path $NODEDIR) { Remove-Item $NODEDIR -Recurse -Force }
    New-Item -ItemType Directory (Split-Path $NODEDIR) -Force | Out-Null
    Move-Item (Get-ChildItem "$t\x" | Select-Object -First 1).FullName $NODEDIR
    icacls $NODEDIR /reset /T /C /Q | Out-Null
  } finally { Remove-Item $t -Recurse -Force -ErrorAction SilentlyContinue }
}
if (-not (Node-Ok)) { Fail (T 'ERROR: Node.js (version 24 or newer) could not be installed.' 'FEHLER: Node.js (Version 24 oder neuer) konnte nicht installiert werden.') }
$env:PATH = "$NODEDIR;$env:PATH"
Write-Host ("Node.js " + (& $NODE -v) + (T ' ready.' ' bereit.'))

# ---------------------------------------------------------------- 3
Say (T "3/7  Installing program to $APP" "3/7  Programm installieren nach $APP")
$TMP = Join-Path $env:TEMP ('sc-setup-' + [guid]::NewGuid().ToString('N')); New-Item -ItemType Directory $TMP | Out-Null
try {
  [IO.File]::WriteAllBytes("$TMP\payload.tgz", [Convert]::FromBase64String(($b64 -join '')))
  & tar.exe -xzf "$TMP\payload.tgz" -C $TMP; if ($LASTEXITCODE -ne 0) { Fail (T 'ERROR: tar.exe failed (Windows 10 1803 or newer needed).' 'FEHLER: tar.exe fehlgeschlagen (Windows 10 ab 1803 noetig).') }
  Stop-ScheduledTask -TaskName $TASK -ErrorAction SilentlyContinue
  Get-Process node -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq $NODE } | Stop-Process -Force
  New-Item -ItemType Directory $APP -Force | Out-Null
  $keep = 'src', 'public', 'package.json', 'package-lock.json', 'node_modules'
  $HAD_PREV = $false
  if (Test-Path "$APP\src") {
    if (Test-Path "$APP\.prev") { Remove-Item "$APP\.prev" -Recurse -Force }
    New-Item -ItemType Directory "$APP\.prev" | Out-Null
    foreach ($x in $keep) { if (Test-Path "$APP\$x") { Move-Item "$APP\$x" "$APP\.prev\" } }
    $HAD_PREV = $true
  }
  foreach ($x in 'LICENSE', 'src', 'public', 'package.json', 'package-lock.json') { if (Test-Path "$TMP\$x") { Copy-Item "$TMP\$x" $APP -Recurse -Force } }
  New-Item -ItemType Directory "$APP\data\tls", "$APP\data\auth" -Force | Out-Null
  Remove-Item "$APP\data\versions", "$APP\data\current.json" -Recurse -Force -ErrorAction SilentlyContinue
  Copy-Item "$TMP\installer\windows\mkcert.js" "$APP\runtime\mkcert.js" -Force
} finally { Remove-Item $TMP -Recurse -Force -ErrorAction SilentlyContinue }

# ---------------------------------------------------------------- 4
Say (T '4/7  Setting up encryption (HTTPS)' '4/7  Verschluesselung (HTTPS) einrichten')
if (-not (Test-Path "$APP\data\tls\cert.pem")) {
  $ips = (Get-NetIPAddress -AddressFamily IPv4 -ErrorAction SilentlyContinue | Where-Object { $_.IPAddress -notlike '169.254.*' }).IPAddress -join ','
  $h = $env:COMPUTERNAME.ToLower()
  & $NODE "$APP\runtime\mkcert.js" "$APP\data\tls" "$h,$h.local,localhost" "127.0.0.1,$ips"
  if ($LASTEXITCODE -ne 0 -or -not (Test-Path "$APP\data\tls\cert.pem")) { Fail (T 'ERROR: The HTTPS certificate could not be created.' 'FEHLER: Das HTTPS-Zertifikat konnte nicht erstellt werden.') }
  Write-Host (T 'Certificate created.' 'Zertifikat erstellt.')
} else { Write-Host (T 'Existing certificate is kept.' 'Vorhandenes Zertifikat wird weiterverwendet.') }

# ---------------------------------------------------------------- 5
Say (T '5/7  Installing dependencies' '5/7  Abhaengigkeiten installieren')
Push-Location $APP
try {
  $npm = "$NODEDIR\node_modules\npm\bin\npm-cli.js"
  $na = '--omit=dev', '--no-audit', '--no-fund', '--ignore-scripts', '--loglevel=error'
  if (Test-Path package-lock.json) { & $NODE $npm ci @na; if ($LASTEXITCODE -ne 0) { & $NODE $npm install @na } } else { & $NODE $npm install @na }
  if ($LASTEXITCODE -ne 0) { Fail (T 'ERROR: Dependencies could not be installed.' 'FEHLER: Abhaengigkeiten konnten nicht installiert werden.') }
} finally { Pop-Location }

# Rollback script (also usable manually, as administrator)
@'
# Switches between the current and the previous program version (settings stay untouched). Run as administrator.
$ErrorActionPreference = 'Stop'
$APP = Split-Path -Parent $MyInvocation.MyCommand.Path
if (-not (([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator))) { Write-Host 'Please run as administrator.'; exit 1 }
if (-not (Test-Path "$APP\.prev\src")) { Write-Host 'There is no previous version.'; exit 1 }
Stop-ScheduledTask -TaskName stasiscore-afk -ErrorAction SilentlyContinue
Get-Process node -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq "$APP\runtime\node\node.exe" } | Stop-Process -Force
Start-Sleep 2
$k = 'src', 'public', 'package.json', 'package-lock.json', 'node_modules'
if (Test-Path "$APP\.cur") { Remove-Item "$APP\.cur" -Recurse -Force }
New-Item -ItemType Directory "$APP\.cur" | Out-Null
foreach ($x in $k) { if (Test-Path "$APP\$x") { Move-Item "$APP\$x" "$APP\.cur\" } }
foreach ($x in $k) { if (Test-Path "$APP\.prev\$x") { Move-Item "$APP\.prev\$x" $APP } }
Remove-Item "$APP\.prev" -Recurse -Force; Rename-Item "$APP\.cur" '.prev'
Start-ScheduledTask -TaskName stasiscore-afk
Write-Host 'Done: the previous version is active again.'
'@ | Set-Content "$APP\stasiscore-afk-rollback.ps1" -Encoding ASCII
'@powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0stasiscore-afk-rollback.ps1"' | Set-Content "$APP\stasiscore-afk-rollback.cmd" -Encoding ASCII

# Service wrapper: restarts the program after every exit (also after a browser update, which ends the process on purpose)
@'
$ErrorActionPreference = 'Continue'
$APP = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $APP
$log = "$APP\data\service.log"
while ($true) {
  if ((Test-Path $log) -and (Get-Item $log).Length -gt 1MB) { Move-Item $log "$log.old" -Force }
  Start-Process -FilePath "$APP\runtime\node\node.exe" -ArgumentList '--max-old-space-size=160', '--max-semi-space-size=1', "`"$APP\src\launcher.js`"" `
    -WorkingDirectory $APP -NoNewWindow -Wait -RedirectStandardOutput $log -RedirectStandardError "$APP\data\service.err.log"
  Start-Sleep 10
}
'@ | Set-Content "$APP\run.ps1" -Encoding ASCII

# ---------------------------------------------------------------- 6
Say (T '6/7  Setting up permanent operation (starts automatically at boot)' '6/7  Dauerbetrieb einrichten (startet automatisch beim Hochfahren)')
# Permissions: code read-only for the service, data writable only for SYSTEM and administrators
$LSV = '*S-1-5-19'   # LOCAL SERVICE: unprivilegiertes Dienstkonto (kein SYSTEM)
Icacls-Run $APP /inheritance:r /grant:r "${SYS}:(OI)(CI)RX" "${ADM}:(OI)(CI)F" "${USR}:(OI)(CI)RX" "${LSV}:(OI)(CI)RX"
Icacls-Run "$APP\data" /inheritance:r /grant:r "${SYS}:(OI)(CI)F" "${ADM}:(OI)(CI)F" "${LSV}:(OI)(CI)M"

function Port-Free($p) { $ErrorActionPreference = 'Continue'; & $NODE -e "const s=require('net').createServer();s.on('error',()=>process.exit(1));s.listen($p,'0.0.0.0',()=>s.close(()=>process.exit(0)))" 2>$null; $LASTEXITCODE -eq 0 }
$WANT = 8080
if (Test-Path "$APP\data\config.json") { try { $w = [int](& $NODE -p "Number((require('$($APP -replace '\\','/')/data/config.json').web||{}).port)||8080"); if ($w) { $WANT = $w } } catch {} }
$PORT = $null
foreach ($p in @($WANT, 8080, 8443, 8081, 8888, 9080, 9443)) { if (Port-Free $p) { $PORT = $p; break } }
if (-not $PORT) { Fail (T 'ERROR: No free port found.' 'FEHLER: Kein freier Port gefunden.') }
if ($PORT -ne $WANT) { Write-Host (T "Note: Port $WANT is in use by another program - using port $PORT instead." "Hinweis: Port $WANT wird bereits benutzt - es wird Port $PORT genutzt.") }
$env:SC_PORT = $PORT; $env:SC_CFG = "$APP\data\config.json"
& $NODE -e "const fs=require('fs');let c={};try{c=JSON.parse(fs.readFileSync(process.env.SC_CFG,'utf8'))}catch{}c.web=c.web||{};c.web.port=Number(process.env.SC_PORT);fs.writeFileSync(process.env.SC_CFG,JSON.stringify(c,null,2))"

# Windows Firewall: only local network / VPN (Tailscale) may reach the port
Get-NetFirewallRule -DisplayName 'stasiscore-afk' -ErrorAction SilentlyContinue | Remove-NetFirewallRule
New-NetFirewallRule -DisplayName 'stasiscore-afk' -Direction Inbound -Action Allow -Protocol TCP -LocalPort $PORT -Program $NODE `
  -RemoteAddress 'LocalSubnet', '10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16', '100.64.0.0/10' -Profile Any | Out-Null

function App-Up {
  $ErrorActionPreference = 'Continue'
  & $NODE -e "const r=require('https').get({host:'127.0.0.1',port:$PORT,path:'/session',rejectUnauthorized:false,timeout:3000},res=>{let b='';res.on('data',d=>b+=d);res.on('end',()=>process.exit(res.statusCode===401&&b.includes('unauthorized')?0:1))});r.on('error',()=>process.exit(1));r.on('timeout',()=>{r.destroy();process.exit(1)})" 2>$null
  $LASTEXITCODE -eq 0
}
function Running-Ok { for ($i = 0; $i -lt 40; $i++) { Start-Sleep 1; if ((Get-ScheduledTask -TaskName $TASK).State -eq 'Running' -and (App-Up)) { return $true } }; $false }
function Failed {
  Write-Host (T 'ERROR: stasiscore-afk does not start. Last messages:' 'FEHLER: stasiscore-afk startet nicht. Letzte Meldungen:')
  foreach ($f in "$APP\data\service.err.log", "$APP\data\service.log") { if (Test-Path $f) { Get-Content $f -Tail 20 } }
  if ($HAD_PREV) { Write-Host (T 'Restoring the previous version ...' 'Stelle die vorherige Version wieder her ...'); & "$APP\stasiscore-afk-rollback.ps1" }
  Fail ''
}

# Safety check: can the library be loaded?
$ErrorActionPreference = 'Continue'; Push-Location $APP; & $NODE -e "require('minecraft-protocol');require('./src/verify.js')" 2>$null; $ok = ($LASTEXITCODE -eq 0); Pop-Location; $ErrorActionPreference = 'Stop'
if (-not $ok) { Write-Host (T 'ERROR: The dependencies cannot be loaded.' 'FEHLER: Die Abhaengigkeiten sind nicht ladbar.'); Failed }

$act = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$APP\run.ps1`"" -WorkingDirectory $APP
$trg = New-ScheduledTaskTrigger -AtStartup
$pri = New-ScheduledTaskPrincipal -UserId 'S-1-5-19' -LogonType ServiceAccount
$set = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable -MultipleInstances IgnoreNew `
  -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) -Priority 6
Register-ScheduledTask -TaskName $TASK -Action $act -Trigger $trg -Principal $pri -Settings $set -Force | Out-Null
Start-ScheduledTask -TaskName $TASK
if (-not (Running-Ok)) { Failed }

# ---------------------------------------------------------------- 7
Say (T '7/7  Done' '7/7  Fertig')
$IDX = (Get-NetAdapter -Physical -ErrorAction SilentlyContinue | Where-Object Status -eq 'Up').ifIndex
$IP = (Get-NetIPConfiguration -ErrorAction SilentlyContinue | Where-Object { $_.IPv4DefaultGateway -and $IDX -contains $_.InterfaceIndex } | Select-Object -First 1).IPv4Address.IPAddress
$FP = & $NODE -e "console.log(new (require('crypto').X509Certificate)(require('fs').readFileSync(process.argv[1])).fingerprint256)" "$APP\data\tls\cert.pem"
$CODE = if (Test-Path "$APP\data\setup-code.txt") { (Get-Content "$APP\data\setup-code.txt" -Raw).Trim() } else { '' }
Write-Host ''
Write-Host ('  ' + (T 'stasiscore-afk is running and starts automatically after every reboot.' 'stasiscore-afk laeuft und startet nach jedem Neustart automatisch.')) -ForegroundColor Green
Write-Host ''
Write-Host ('  1) ' + (T 'Open in your browser:' 'Oeffne im Browser:') + "   https://${IP}:$PORT")
Write-Host ('     ' + (T 'The browser shows "Not secure" once (self-generated certificate): Advanced > Continue.' 'Der Browser zeigt einmalig "Nicht sicher" (selbst erzeugtes Zertifikat): Erweitert > Weiter.'))
Write-Host ('     ' + (T 'Fingerprint to compare (SHA-256):' 'Fingerabdruck zum Vergleichen (SHA-256):'))
Write-Host "     $FP"
Write-Host ''
if ($CODE) {
  Write-Host ('  2) ' + (T 'Setup code:' 'Einrichtungs-Code:') + "  $CODE")
  Write-Host ('     ' + (T 'Enter it on the page and choose your password.' 'Gib ihn auf der Seite ein und waehle dein Passwort.'))
} else { Write-Host ('  2) ' + (T 'Log in with your existing password.' 'Melde dich mit deinem bisherigen Passwort an.')) }
Write-Host ''
Write-Host ('  ' + (T 'Roll back:' 'Zurueckrollen:') + "  `"$APP\stasiscore-afk-rollback.cmd`"  (" + (T 'as administrator' 'als Administrator') + ')')
Write-Host ('  ' + (T 'Log:' 'Protokoll:') + "         $APP\data\service.log")
Write-Host ('  ' + (T 'Forgot password?' 'Passwort vergessen?') + ' ' + (T 'Stop the task "stasiscore-afk", set "passHash" in data\config.json to "", start the task; then read the new code from data\setup-code.txt.' 'Task "stasiscore-afk" stoppen, "passHash" in data\config.json auf "" setzen, Task starten; neuen Code aus data\setup-code.txt lesen.'))
Write-Host ''
if ($Elevated) { Read-Host (T 'Press Enter to close' 'Enter zum Schliessen') | Out-Null }
exit 0
<#
__ARCHIVE__
