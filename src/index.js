'use strict';
/**
 * stasiscore-afk – reiner Protokoll-Client (minecraft-protocol, OHNE Mineflayer) mit Web-Interface.
 * Keine Welt, keine Physik, keine Entities: Der Client sendet nach dem Login nur Antworten
 * (Keep-Alive, Teleport-Bestätigung) und deine Befehle – er bewegt sich nie.
 * Web-Server: eingebautes http/https-Modul, Live-Daten per Server-Sent-Events (SSE).
 * Sicherheit: scrypt-Passwort, Sitzungs-Cookie, Anmeldesperre, Einrichtungs-Code, HTTPS, nur Heimnetz.
 */
const http = require('http');
const https = require('https');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const net = require('net');
const zlib = require('zlib');
const vm = require('vm');
const mc = require('minecraft-protocol');

const VERSION = '3.4.0';
const ROOT = process.env.HUGO_ROOT || path.join(__dirname, '..');            // vom Starter (launcher.js) gesetzt
const PUBLIC_DIR = process.env.HUGO_PUBLIC || path.join(ROOT, 'public');

/* ====================== i18n (EN default, DE) ======================
 * Server texts (logs, errors). The language is stored in config.json ("lang") and set from the web interface. */
const I18N = {
 "en": {
  "badHost": "Invalid server address (letters, digits, dot and hyphen only).",
  "badVersion": "Invalid Minecraft version (example: 1.21.4). Leave empty for automatic detection.",
  "cfgSaved": "Settings saved.",
  "whispers": "whispers",
  "connTimeout": "Connection timed out.",
  "connError": "Connection error – aborting.",
  "resetErr": "Connection reset because of an error.",
  "banned": "Account/IP seems to be banned – automatic reconnecting stopped.",
  "alreadyOn": "The server says the account is already logged in. Is it still running elsewhere (PC, phone, another program)? Waiting longer.",
  "retryIn": "Next connection attempt in {d} s (attempt {n}).",
  "inGame": "In game as {u} (version {v}).",
  "worldSwitch": "Server/world change detected ({k}).",
  "worldSwitchLost": "Server/world change detected (lobby, restart or death)",
  "afkConfirmed": "AFK confirmation detected in chat.",
  "chatMsg": "Chat message: ",
  "missingCfg": "Server address or account missing – please enter them in the settings.",
  "connTo": "Connecting to {h}:{p} as {u} …",
  "transferConn": "Redirect: connecting to {h}:{p} as {u} …",
  "msaNeeded": "Microsoft sign-in required: {u} → code {c}",
  "startFail": "Start failed: {m}",
  "cookieFail": "cookie_response could not be sent.",
  "badTransfer": "Invalid redirect from the server ignored.",
  "privTransfer": "Redirect to a private address ignored.",
  "tooManyHops": "Too many redirects in a row – ignored.",
  "transferLog": "The server redirects to {h}:{p}.",
  "kicked": "Disconnected by server: {t}",
  "errLog": "Error: {m}",
  "trail": "Packet history until disconnect: {t}",
  "ended": "Connection ended: {r}",
  "unknown": "unknown",
  "answerErr": "Reply: {m}",
  "pktErr": "Packet {n}: {m}",
  "disconnecting": "Disconnecting …",
  "notConnected": "Not connected.",
  "emptyMsg": "Empty message.",
  "tooFast": "Too fast – wait a moment.",
  "afkSeq": "AFK sequence ({r}): waiting {s} s …",
  "rJoin": "join/reconnect",
  "rRetry": "retry",
  "rEnabled": "mode enabled",
  "rPause": "pause over",
  "rManual": "manual",
  "switchSeen": "Server switch detected – waiting briefly …",
  "afkSeqErr": "AFK sequence: {m}",
  "afkCooldown": "{w} – {n} attempts without success, 5 min pause. Check commands/texts!",
  "afkRetry": "{w} – attempt {n}/{m}, restarting sequence.",
  "afkLostP": "AFK lost: {w}",
  "afkOnLog": "Auto-AFK enabled.",
  "afkOffLog": "Auto-AFK disabled.",
  "afkPos": "AFK status confirmed (position {x} {y} {z}).",
  "afkTimeout": "AFK not confirmed (timeout)",
  "posChanged": "Position changed by {n} blocks",
  "corrupt": "Corrupted update file.",
  "corruptDup": "Corrupted update file (duplicate entries).",
  "tarBad": "Illegal entry in update.",
  "emptyFile": "Empty file.",
  "tooBig": "The file is too large for an update.",
  "notTgz": "Not a valid update file (expected: .tgz).",
  "illegalFile": "Illegal file in update: {f}",
  "missingIn": "Missing in update: {f}",
  "fileMissing": "File missing: {f}",
  "notSigned": "The update is not signed.",
  "badSig": "The update signature is invalid – it does not come from the publisher or was modified.",
  "badManifest": "manifest.json in the update is invalid.",
  "notUpdate": "This is not a stasiscore-afk update.",
  "needReinstall": "This update requires a reinstall: please run the installer again.",
  "older": "This update ({m}) is older than the installed version ({v}) and is rejected.",
  "updBug": "The update contains a program error ({m}) and was rejected.",
  "updStaged": "Update {v} verified (signature valid) and ready to install.",
  "noPending": "No prepared update (expired). Please select it again.",
  "pendChanged": "The prepared update has changed. Please select it again.",
  "updInstalled": "Update to {v} installed – restarting …",
  "alreadyBundled": "The bundled version is already running.",
  "rollingBack": "Switching to the previous version – restarting …",
  "stable": "Version {v} is running stably.",
  "srcUpdate": "update",
  "srcBundled": "bundled",
  "pwShort": "The password must be at least 10 characters long.",
  "pwLong": "The password is too long (max. 200 characters).",
  "pwSimple": "Please choose a less simple password.",
  "setupCodeMade": "[setup] Setup code generated – readable only in {f} (not in the journal).",
  "secFail": "[sec] failed login from {ip}",
  "secFailLog": "Failed login from {ip}.",
  "secLocked": "[sec] {ip}: too many failed attempts – locked for 15 min",
  "tooManyTries": "Too many failed attempts. Please try again in {m} min.",
  "pwWrong": "Wrong password.",
  "secLogin": "[sec] login from {ip}",
  "loginLog": "Login from {ip}.",
  "setupDone": "The setup is already complete.",
  "codeWrong": "Wrong setup code.",
  "setupLog": "Setup complete: password set.",
  "forbidden": "Forbidden",
  "noHttps": "HTTPS is not set up. Please run the installer again (it creates the certificate).",
  "notFound": "Not found",
  "authReq": "Authentication required",
  "tooManyPages": "Too many open pages",
  "notSignedIn": "Not signed in.",
  "needServer": "Please enter server and Microsoft account first.",
  "startLog": "Start: connecting, auto-AFK is on.",
  "stopLog": "Stop: disconnected, auto-AFK off, no automatic reconnecting.",
  "curPwWrong": "Current password is wrong.",
  "pwChanged": "Password changed, other sessions signed out.",
  "onlyOnline": "Only possible when auto-AFK is on and the client is in the game.",
  "msForgot": "Saved Microsoft login deleted.",
  "internal": "Internal error.",
  "reqBig": "Request too large",
  "badJson": "Invalid JSON",
  "webErr": "Web server error:",
  "portBusy": "Port {p} is in use by another program.",
  "webUp": "stasiscore-afk {v} ({s}) – web interface on port {p} ({e}).",
  "encOn": "HTTPS, encrypted",
  "encOff": "HTTP, UNENCRYPTED",
  "unexpected": "Unexpected error: {e}",
  "unhandled": "Unhandled error: {e}"
 },
 "de": {
  "badHost": "Ungültige Server-Adresse (nur Buchstaben, Zahlen, Punkt, Bindestrich).",
  "badVersion": "Ungültige Minecraft-Version (Beispiel: 1.21.4). Leer lassen für automatische Erkennung.",
  "cfgSaved": "Einstellungen gespeichert.",
  "whispers": "flüstert",
  "connTimeout": "Zeitüberschreitung beim Verbinden.",
  "connError": "Verbindungsfehler – breche ab.",
  "resetErr": "Verbindung wegen Fehler neu aufgebaut.",
  "banned": "Account/IP scheint gesperrt zu sein – automatisches Neuverbinden gestoppt.",
  "alreadyOn": "Der Server meldet, dass das Konto schon angemeldet ist. Läuft es noch woanders (PC, Handy, anderes Programm)? Ich warte länger.",
  "retryIn": "Neuer Verbindungsversuch in {d} s (Versuch {n}).",
  "inGame": "Im Spiel als {u} (Version {v}).",
  "worldSwitch": "Server-/Weltwechsel erkannt ({k}).",
  "worldSwitchLost": "Server-/Weltwechsel erkannt (Lobby, Restart oder Tod)",
  "afkConfirmed": "AFK-Bestätigung im Chat erkannt.",
  "chatMsg": "Chat-Meldung: ",
  "missingCfg": "Server-Adresse oder Konto fehlt – bitte in den Einstellungen eintragen.",
  "connTo": "Verbinde zu {h}:{p} als {u} …",
  "transferConn": "Weiterleitung: verbinde zu {h}:{p} als {u} …",
  "msaNeeded": "Microsoft-Anmeldung nötig: {u} → Code {c}",
  "startFail": "Start fehlgeschlagen: {m}",
  "cookieFail": "cookie_response konnte nicht gesendet werden.",
  "badTransfer": "Ungültige Weiterleitung des Servers ignoriert.",
  "privTransfer": "Weiterleitung auf eine private Adresse ignoriert.",
  "tooManyHops": "Zu viele Weiterleitungen hintereinander – ignoriert.",
  "transferLog": "Der Server leitet weiter zu {h}:{p}.",
  "kicked": "Vom Server getrennt: {t}",
  "errLog": "Fehler: {m}",
  "trail": "Paketverlauf bis zum Abbruch: {t}",
  "ended": "Verbindung beendet: {r}",
  "unknown": "unbekannt",
  "answerErr": "Antwort: {m}",
  "pktErr": "Paket {n}: {m}",
  "disconnecting": "Trenne Verbindung …",
  "notConnected": "Nicht verbunden.",
  "emptyMsg": "Leere Nachricht.",
  "tooFast": "Zu schnell – kurz warten.",
  "afkSeq": "AFK-Ablauf ({r}): warte {s} s …",
  "rJoin": "Join/Reconnect",
  "rRetry": "Wiederholung",
  "rEnabled": "Modus aktiviert",
  "rPause": "Pause beendet",
  "rManual": "Manuell",
  "switchSeen": "Server-Wechsel erkannt – warte kurz …",
  "afkSeqErr": "AFK-Ablauf: {m}",
  "afkCooldown": "{w} – {n} Versuche ohne Erfolg, 5 Min. Pause. Befehle/Texte prüfen!",
  "afkRetry": "{w} – Versuch {n}/{m}, starte Ablauf neu.",
  "afkLostP": "AFK verloren: {w}",
  "afkOnLog": "Auto-AFK aktiviert.",
  "afkOffLog": "Auto-AFK deaktiviert.",
  "afkPos": "Im AFK-Status bestätigt (Position {x} {y} {z}).",
  "afkTimeout": "AFK nicht bestätigt (Timeout)",
  "posChanged": "Position um {n} Blöcke verändert",
  "corrupt": "Beschädigte Update-Datei.",
  "corruptDup": "Beschädigte Update-Datei (doppelte Einträge).",
  "tarBad": "Unerlaubter Eintrag im Update.",
  "emptyFile": "Leere Datei.",
  "tooBig": "Die Datei ist zu groß für ein Update.",
  "notTgz": "Keine gültige Update-Datei (erwartet: .tgz).",
  "illegalFile": "Unerlaubte Datei im Update: {f}",
  "missingIn": "Im Update fehlt: {f}",
  "fileMissing": "Datei fehlt: {f}",
  "notSigned": "Das Update ist nicht signiert.",
  "badSig": "Die Signatur des Updates ist ungültig – es stammt nicht vom Herausgeber oder wurde verändert.",
  "badManifest": "manifest.json im Update ist ungültig.",
  "notUpdate": "Das ist kein stasiscore-afk-Update.",
  "needReinstall": "Dieses Update braucht eine Neuinstallation: bitte den Installer erneut ausführen.",
  "older": "Dieses Update ({m}) ist älter als die installierte Version ({v}) und wird abgelehnt.",
  "updBug": "Das Update enthält einen Programmfehler ({m}) und wurde abgelehnt.",
  "updStaged": "Update {v} geprüft (Signatur gültig) und bereit zur Installation.",
  "noPending": "Kein vorbereitetes Update (abgelaufen). Bitte erneut auswählen.",
  "pendChanged": "Das vorbereitete Update hat sich geändert. Bitte erneut auswählen.",
  "updInstalled": "Update auf {v} installiert – Neustart …",
  "alreadyBundled": "Es läuft bereits die mitgelieferte Version.",
  "rollingBack": "Wechsle zur vorherigen Version – Neustart …",
  "stable": "Version {v} läuft stabil.",
  "srcUpdate": "Update",
  "srcBundled": "mitgeliefert",
  "pwShort": "Das Passwort muss mindestens 10 Zeichen lang sein.",
  "pwLong": "Das Passwort ist zu lang (max. 200 Zeichen).",
  "pwSimple": "Bitte ein weniger einfaches Passwort wählen.",
  "setupCodeMade": "[setup] Einrichtungs-Code erzeugt – nur in {f} lesbar (nicht im Journal).",
  "secFail": "[sec] fehlgeschlagene Anmeldung von {ip}",
  "secFailLog": "Fehlgeschlagene Anmeldung von {ip}.",
  "secLocked": "[sec] {ip}: zu viele Fehlversuche – 15 Min. gesperrt",
  "tooManyTries": "Zu viele Fehlversuche. Bitte in {m} Min. erneut versuchen.",
  "pwWrong": "Passwort falsch.",
  "secLogin": "[sec] Anmeldung von {ip}",
  "loginLog": "Anmeldung von {ip}.",
  "setupDone": "Die Einrichtung ist bereits abgeschlossen.",
  "codeWrong": "Einrichtungs-Code falsch.",
  "setupLog": "Einrichtung abgeschlossen: Passwort gesetzt.",
  "forbidden": "Verboten",
  "noHttps": "HTTPS ist nicht eingerichtet. Bitte den Installer erneut ausführen (er erzeugt das Zertifikat).",
  "notFound": "Nicht gefunden",
  "authReq": "Anmeldung erforderlich",
  "tooManyPages": "Zu viele offene Seiten",
  "notSignedIn": "Nicht angemeldet.",
  "needServer": "Bitte zuerst Server und Microsoft-Konto eintragen.",
  "startLog": "Start: verbinde, Auto-AFK ist an.",
  "stopLog": "Stop: getrennt, Auto-AFK aus, kein automatisches Neuverbinden.",
  "curPwWrong": "Aktuelles Passwort falsch.",
  "pwChanged": "Passwort geändert, andere Sitzungen abgemeldet.",
  "onlyOnline": "Nur möglich, wenn Auto-AFK an ist und der Client im Spiel steht.",
  "msForgot": "Gespeicherte Microsoft-Anmeldung gelöscht.",
  "internal": "Interner Fehler.",
  "reqBig": "Anfrage zu groß",
  "badJson": "Ungültiges JSON",
  "webErr": "Web-Server-Fehler:",
  "portBusy": "Port {p} ist von einem anderen Programm belegt.",
  "webUp": "stasiscore-afk {v} ({s}) – Web-Interface auf Port {p} ({e}).",
  "encOn": "HTTPS, verschlüsselt",
  "encOff": "HTTP, UNVERSCHLÜSSELT",
  "unexpected": "Unerwarteter Fehler: {e}",
  "unhandled": "Unbehandelter Fehler: {e}"
 }
};
let LANGV = 'en';
const setLang = l => { LANGV = l === 'de' ? 'de' : 'en'; };
const t = (k, p = {}) => String(I18N[LANGV][k] ?? I18N.en[k] ?? k).replace(/\{(\w+)\}/g, (_, n) => (p[n] ?? ''));

// Fehler, deren Text bewusst an den Benutzer gehen darf. Alle anderen Fehler werden nur protokolliert (Befund: Infoleck)
class UserError extends Error {}
const DATA = path.join(ROOT, 'data');
const CONFIG_FILE = path.join(DATA, 'config.json');
const AUTH_DIR = path.join(DATA, 'auth');
const TLS_DIR = path.join(DATA, 'tls');
const SETUP_FILE = path.join(DATA, 'setup-code.txt');
fs.mkdirSync(AUTH_DIR, { recursive: true, mode: 0o700 });
try { fs.chmodSync(DATA, 0o700); fs.chmodSync(AUTH_DIR, 0o700); } catch { /* ignorieren */ }

/* ====================== Konfiguration ====================== */
const DEFAULTS = {
  web: { host: '0.0.0.0', port: 8080, lanOnly: true, allowInsecureHttp: false, passHash: '' },
  server: { host: '', port: 25565, version: '' },
  account: { auth: 'microsoft', username: '' },
  autoAfk: false,
  autoConnect: true,
  lang: 'en',                           // UI/log language: en | de
  reconnect: { delaySec: 30 },          // feste Wartezeit zwischen Verbindungsversuchen
  afk: {
    joinDelaySec: 4,                    // Wartezeit nach Join, bevor irgendein Befehl gesendet wird
    lobbyCommand: '',                   // optional, z. B. "/server smp" (leer = überspringen)
    lobbyWaitSec: 6,                    // so lange auf den Server-Wechsel nach dem Lobby-Befehl warten
    command: '/afk',
    stableSec: 8,                       // Position so lange unverändert => "im AFK-Status"
    confirmText: '',                    // optional: Textbausteine (mit Komma getrennt), die nach /afk im Chat erscheinen
    lostText: '',                       // optional: Textbausteine, die "AFK beendet / zurück in der Lobby" bedeuten
    moveThreshold: 5,                   // Abweichung (Blöcke) vom AFK-Punkt = AFK verloren
    graceSec: 30,                       // Schonfrist nach AFK-Start (späte Teleports)
    enterTimeoutSec: 45,                // so lange auf stabile Position/Bestätigung warten
    maxAttempts: 5                      // danach 5 Min. Pause
  }
};

const isObj = v => v && typeof v === 'object' && !Array.isArray(v);
function merge(base, extra) {
  const out = { ...base };
  for (const k of Object.keys(extra || {})) {
    if (k === '__proto__' || k === 'constructor' || k === 'prototype' || !Object.hasOwn(base, k)) continue;
    if (isObj(base[k]) && isObj(extra[k])) out[k] = merge(base[k], extra[k]);
    else if (extra[k] !== undefined) out[k] = extra[k];
  }
  return out;
}
const clampNum = (v, d, min, max) => { v = Number(v); if (!Number.isFinite(v)) v = d; return Math.min(max, Math.max(min, v)); };
const clampInt = (v, d, min, max) => Math.round(clampNum(v, d, min, max));

let raw = {};
try { raw = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8')); } catch { /* erster Start */ }
let cfg = merge(DEFAULTS, raw);
setLang(cfg.lang);

function saveCfg() {
  const tmp = CONFIG_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(cfg, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, CONFIG_FILE);
}
const publicConfig = () => { const c = JSON.parse(JSON.stringify(cfg)); delete c.web.passHash; return c; };

const cleanTexts = s => String(s || '').replace(/[\u0000-\u001f\u007f]/g, ' ').slice(0, 300);

function applyConfig(b) {
  b = JSON.parse(JSON.stringify(b || {}));
  delete b.autoAfk; // wird über den Schalter gesetzt
  delete b.lang;    // wird über /api/lang gesetzt
  const lan = b.web && typeof b.web.lanOnly === 'boolean' ? b.web.lanOnly : cfg.web.lanOnly;
  delete b.web;     // Port/Passwort sind über diese Schnittstelle nicht änderbar
  const n = merge(cfg, b);
  n.web = { ...cfg.web, lanOnly: lan };
  // Server-Adresse prüfen ("host" oder "host:port"; keine Sonderzeichen)
  let host = String(n.server.host || '').trim().replace(/^[a-z]+:\/\//i, '').replace(/\/.*$/, '');
  const pm = /^(.*):(\d{1,5})$/.exec(host);
  if (pm && !pm[1].includes(':')) { host = pm[1]; n.server.port = Number(pm[2]); }
  if (host && !/^[A-Za-z0-9._-]{1,253}$/.test(host)) throw new UserError(t('badHost'));
  n.server.host = host;
  n.server.port = clampInt(n.server.port, 25565, 1, 65535);
  n.server.version = String(n.server.version || '').trim();
  if (n.server.version && !/^(\d{1,2}(\.\d{1,3}){1,2}|\d{2}w\d{2}[a-z])$/.test(n.server.version)) throw new UserError(t('badVersion'));
  n.account.auth = n.account.auth === 'offline' ? 'offline' : 'microsoft';
  n.account.username = String(n.account.username).replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 100);
  n.autoConnect = !!n.autoConnect;
  n.lang = n.lang === 'de' ? 'de' : 'en';
  n.reconnect.delaySec = clampInt(n.reconnect.delaySec, 30, 5, 3600);
  const f = n.afk;
  f.joinDelaySec = clampNum(f.joinDelaySec, 4, 0, 300);
  f.lobbyCommand = String(f.lobbyCommand || '').trim().slice(0, 256);
  f.lobbyWaitSec = clampNum(f.lobbyWaitSec, 6, 1, 120);
  f.command = String(f.command || '').trim().slice(0, 256) || '/afk';
  f.stableSec = clampNum(f.stableSec, 8, 3, 120);
  f.confirmText = cleanTexts(f.confirmText);
  f.lostText = cleanTexts(f.lostText);
  f.moveThreshold = clampNum(f.moveThreshold, 5, 1, 100);
  f.graceSec = clampNum(f.graceSec, 30, 5, 300);
  f.enterTimeoutSec = clampNum(f.enterTimeoutSec, 45, 10, 300);
  f.maxAttempts = clampInt(f.maxAttempts, 5, 1, 50);
  cfg = n;
  saveCfg();
  log('sys', t('cfgSaved'));
  emit('config', publicConfig());
  pushStatus();
}

/* ====================== Log & Live-Verteilung (SSE) ====================== */
const LOG_MAX = 400;
const logs = [];
const clients = new Set();

function emit(ev, data) {
  if (!clients.size) return;
  const msg = `event: ${ev}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const r of clients) r.write(msg);
}
function log(type, text) {
  const e = { t: Date.now(), type, text: String(text) };
  logs.push(e);
  if (logs.length > LOG_MAX) logs.shift();
  emit('log', e);
  if (type !== 'chat') console.log(`[${type}] ${e.text}`);
}
let pushTimer = null;
function pushStatus() {
  if (!clients.size || pushTimer) return;
  pushTimer = setTimeout(() => { pushTimer = null; emit('status', status()); }, 200);
}

/* ====================== Zustand ====================== */
const S = {
  state: 'offline',          // offline | connecting | online | waiting
  bot: null,
  manualStop: true,
  attempt: 0,
  nextReconnectAt: null,
  onlineSince: null,
  msa: null,
  lastKick: '',
  endInfo: '',
  afkToken: 0,               // erhöht sich, um laufende AFK-Abläufe abzubrechen
  spawnWaiters: [],
  afk: {
    phase: 'off',            // off | idle | waiting | lobby | entering | active | cooldown
    since: Date.now(),
    anchor: null,            // Position, an der der AFK-Status bestätigt wurde
    lastPos: null, lastMoveAt: 0, enterAt: 0, activeAt: 0,
    confirmed: false, attempts: 0, cooldownUntil: 0
  },
  cookies: new Map(),        // vom Server gespeicherte Cookies (für Weiterleitungen/Transfer)
  transferTo: null,          // Ziel einer Weiterleitung, der gerade gefolgt wird
  target: null,              // aktuelles Ziel, falls von der konfigurierten Adresse abweichend
  hops: 0,
  timers: {}
};
S.afk.phase = cfg.autoAfk ? 'idle' : 'off';
Object.assign(S, { pos: null, health: null, food: null, dim: null });
const sleep = ms => new Promise(r => setTimeout(r, ms));
const clean = s => String(s).replace(/§./g, '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim();
function setState(s) { S.state = s; pushStatus(); }

function cpuTemp() {
  try { return Math.round(fs.readFileSync('/sys/class/thermal/thermal_zone0/temp', 'utf8') / 100) / 10; }
  catch { return null; }
}

const needles = s => String(s || '').split(',').map(x => x.trim().toLowerCase()).filter(Boolean).slice(0, 20);
const hasAny = (text, list) => { const t = String(text).toLowerCase(); return needles(list).some(n => t.includes(n)); };
const posOf = () => (S.pos ? { ...S.pos } : null);
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
const r1 = p => p && { x: +p.x.toFixed(1), y: +p.y.toFixed(1), z: +p.z.toFixed(1) };
function setPhase(p) { S.afk.phase = p; S.afk.since = Date.now(); pushStatus(); }
function say(c, text) { log('out', text); sendRaw(c, text); }

function status() {
  const c = S.bot;
  return {
    state: S.state,
    autoAfk: cfg.autoAfk,
    secure: SECURE,
    app: appInfo(),
    afk: {
      phase: S.afk.phase,
      sinceSec: Math.floor((Date.now() - S.afk.since) / 1000),
      anchor: r1(S.afk.anchor),
      attempts: S.afk.attempts,
      max: cfg.afk.maxAttempts,
      cooldownIn: S.afk.phase === 'cooldown' ? Math.max(0, Math.round((S.afk.cooldownUntil - Date.now()) / 1000)) : null
    },
    username: (c && c.username) || cfg.account.username,
    health: S.health,
    food: S.food,
    pos: r1(S.pos),
    dimension: S.dim,
    server: S.target ? `${S.target.host}:${S.target.port}` : cfg.server.host ? `${cfg.server.host}:${cfg.server.port}` : '',
    version: c ? c.version : null,
    uptime: S.onlineSince ? Math.floor((Date.now() - S.onlineSince) / 1000) : 0,
    reconnectIn: S.nextReconnectAt ? Math.max(0, Math.round((S.nextReconnectAt - Date.now()) / 1000)) : null,
    attempt: S.attempt,
    msa: S.msa,
    lastKick: S.lastKick,
    memMB: Math.round(process.memoryUsage().rss / 1048576),
    tempC: cpuTemp()
  };
}

/* ====================== Verbindung ====================== */
// --- Chat-Komponenten (JSON-String, Objekt oder NBT) in Klartext umwandeln ---
const MAX_TEXT = 2000;
const clip = s => { s = String(s); return s.length > MAX_TEXT ? s.slice(0, MAX_TEXT) + '…' : s; };
function unNbt(n, d = 0) {
  if (n === null || typeof n !== 'object' || d > 32) return d > 32 ? null : n;
  if (Array.isArray(n)) return n.slice(0, 500).map(x => unNbt(x, d + 1));
  if ('type' in n && 'value' in n && typeof n.type === 'string') {
    const v = n.value;
    if (n.type === 'compound') return Object.fromEntries(Object.entries(v || {}).slice(0, 100).map(([k, x]) => [k, unNbt(x, d + 1)]));
    if (n.type === 'list') {
      const t = v && v.type, arr = ((v && v.value) || []).slice(0, 500);
      return arr.map(x => (t === 'compound' || t === 'list') ? unNbt({ type: t, value: x }, d + 1) : x);
    }
    return v;
  }
  return Object.fromEntries(Object.entries(n).slice(0, 100).map(([k, x]) => [k, unNbt(x, d + 1)]));
}
function tr(c, depth, budget) {
  const w = (c.with || c.args || []).slice(0, 20).map(x => comp(x, depth + 1, budget));
  switch (c.translate) {
    case 'chat.type.text': return `<${w[0]}> ${w[1]}`;
    case 'chat.type.announcement': return `[${w[0]}] ${w[1]}`;
    case 'chat.type.emote': return `* ${w[0]} ${w[1]}`;
    case 'commands.message.display.incoming': return `${w[0]} ${t('whispers')}: ${w[1]}`;
    default: return c.fallback || `${c.translate} ${w.join(' ')}`.trim();
  }
}
// Tiefen- und Mengenlimit: ein feindlicher Server kann sonst per verschachtelten Komponenten den Stack/Speicher sprengen
function comp(c, depth = 0, budget = { n: 2000 }) {
  if (depth > 32 || --budget.n < 0) return '';
  if (c === null || c === undefined) return '';
  if (typeof c === 'string') {
    if (c.length > 20000) c = c.slice(0, 20000);
    if (/^\s*[\[{"]/.test(c)) { try { return comp(JSON.parse(c), depth + 1, budget); } catch { /* normaler Text */ } }
    return c;
  }
  if (typeof c === 'number' || typeof c === 'boolean') return String(c);
  if (Array.isArray(c)) return c.slice(0, 500).map(x => comp(x, depth + 1, budget)).join('');
  c = unNbt(c, depth);
  if (!c || typeof c !== 'object') return '';
  let out = '';
  if (c.text !== undefined) out += comp(c.text, depth + 1, budget);
  else if (c.translate) out += tr(c, depth, budget);
  else if (c.keybind) out += String(c.keybind).slice(0, 100);
  if (c.extra) out += comp(c.extra, depth + 1, budget);
  return out.length > 20000 ? out.slice(0, 20000) : out;
}

function endCleanup() {
  S.bot = null;
  S.afkToken++;
  S.spawnWaiters.length = 0;
  Object.assign(S.afk, { anchor: null, lastPos: null, confirmed: false, attempts: 0, cooldownUntil: 0 });
  Object.assign(S, { onlineSince: null, msa: null, pos: null, health: null, food: null, dim: null });
  for (const k of ['connect', 'tick']) clearTimeout(S.timers[k]);
  setPhase(cfg.autoAfk ? 'idle' : 'off');
  setState('offline');
}

function hardEnd(c, why) {
  if (S.bot !== c) return;
  log('warn', why);
  try { c.end(); } catch { /* ignorieren */ }
  if (S.bot === c) { endCleanup(); scheduleReconnect(); }
}

function scheduleReconnect() {
  if (S.manualStop) return;
  const info = S.endInfo;
  if (/\bban(ned)?\b|gebannt|gesperrt/i.test(info)) {
    S.manualStop = true;
    log('err', t('banned'));
    setState('offline');
    return;
  }
  S.attempt++;
  let delay = cfg.reconnect.delaySec;
  if (/throttl|too fast|zu schnell/i.test(info)) delay = Math.max(delay, 60);
  if (/bereits|already (online|connected|logged)|doppelt|duplicate/i.test(info)) {   // Konto wirkt noch angemeldet (Geister-Verbindung oder zweites Gerät)
    delay = Math.max(delay, 120);
    log('warn', t('alreadyOn'));
  }
  S.nextReconnectAt = Date.now() + delay * 1000;
  log('sys', t('retryIn', { d: delay, n: S.attempt }));
  setState('waiting');
  clearTimeout(S.timers.reconnect);
  S.timers.reconnect = setTimeout(() => { S.nextReconnectAt = null; connect(); }, delay * 1000);
}

// Chat/Befehl senden: bevorzugt die Hilfsfunktion der Bibliothek (kümmert sich um Versionsunterschiede)
function sendRaw(c, text) {
  if (typeof c.chat === 'function') return c.chat(text);
  if (text.startsWith('/')) {
    const command = text.slice(1);
    const shapes = [
      { command },
      { command, timestamp: BigInt(Date.now()), salt: 0n, argumentSignatures: [], messageCount: 0, acknowledged: Buffer.alloc(3) }
    ];
    for (const sh of shapes) { try { return c.write('chat_command', sh); } catch { /* nächste Form */ } }
  }
  c.write('chat', { message: text });   // ältere Versionen
}

function enterWorld(c, d, kind) {
  S.dim = typeof d.worldName === 'string' ? d.worldName : typeof d.dimension === 'string' ? d.dimension
    : (d.worldState && typeof d.worldState.name === 'string' ? d.worldState.name : null);
  S.pos = null;                                   // neue Position kommt gleich per Teleport-Paket
  const first = S.state !== 'online';
  if (first) {
    clearTimeout(S.timers.connect);
    S.msa = null;
    S.onlineSince = Date.now();
    S.attempt = 0;
    setState('online');
    log('sys', t('inGame', { u: c.username, v: c.version }));
    startMonitor(c);
  } else {
    log('sys', t('worldSwitch', { k: kind }));
  }
  S.spawnWaiters.splice(0).forEach(f => f());
  if (!cfg.autoAfk) return;
  const A = S.afk;
  if (first) return startSequence(t('rJoin'));
  if (A.phase === 'waiting' || A.phase === 'lobby') return;                  // Ablauf läuft bereits
  if (A.phase === 'entering') { A.lastPos = null; A.lastMoveAt = Date.now(); return; }   // Wechsel durch /afk selbst
  if (A.phase === 'active' && Date.now() - A.activeAt < cfg.afk.graceSec * 1000) {        // später Teleport nach /afk
    A.lastPos = null; A.lastMoveAt = Date.now(); A.enterAt = Date.now(); A.anchor = null;
    setPhase('entering');
    return;
  }
  afkLost(t('worldSwitchLost'));
}

function onTeleport(c, d) {
  const rel = f => (typeof f === 'number' ? (f & 7) !== 0 : !!(f && (f.x || f.y || f.z)));
  const p = typeof d.x === 'number' ? d : d.position;
  if (p && typeof p.x === 'number' && !rel(d.flags)) { S.pos = { x: p.x, y: p.y, z: p.z }; pushStatus(); }
  if (d.teleportId !== undefined) { try { c.write('teleport_confirm', { teleportId: d.teleportId }); } catch { /* ältere Version */ } }
}

function onText(text, isBar, isPlayer) {
  text = clip(clean(text));
  if (!text) return;
  if (!isBar) log('chat', text);
  if (!cfg.autoAfk || isPlayer) return;           // Spielerchat wird nie ausgewertet
  const A = S.afk;
  if (A.phase === 'entering') {
    if (hasAny(text, cfg.afk.confirmText)) { A.confirmed = true; log('sys', t('afkConfirmed')); }
  } else if (A.phase === 'active') {
    if (hasAny(text, cfg.afk.lostText)) afkLost(t('chatMsg') + text.slice(0, 80));
  }
}

function connect(how = {}) {   // how.transfer/target/version: Folgen einer Server-Weiterleitung
  if (S.bot) return;
  clearTimeout(S.timers.reconnect);
  S.nextReconnectAt = null;
  S.manualStop = false;
  S.endInfo = '';
  if (how.transfer) S.hops++; else { S.cookies.clear(); S.hops = 0; }
  S.target = how.target || null;
  const { server, account } = cfg;
  if (!server.host || !account.username) {
    S.manualStop = true;
    log('err', t('missingCfg'));
    setState('offline');
    return;
  }
  setState('connecting');
  const tHost = how.target ? how.target.host : server.host, tPort = how.target ? how.target.port : server.port;
  log('sys', t(how.transfer ? 'transferConn' : 'connTo', { h: tHost, p: tPort, u: account.username }));

  const opts = {
    host: tHost,
    port: tPort,
    username: account.username,
    auth: account.auth,
    profilesFolder: AUTH_DIR,          // Microsoft-Token wird hier gespeichert → kein erneutes Anmelden
    hideErrors: true,
    checkTimeoutInterval: 60 * 1000,
    onMsaCode: d => {
      clearTimeout(S.timers.connect);
      S.msa = { code: d.user_code, url: d.verification_uri };
      log('warn', t('msaNeeded', { u: d.verification_uri, c: d.user_code }));
      pushStatus();
    }
  };
  if (how.version) opts.version = how.version;
  else if (server.version) opts.version = server.version;

  let c;
  try { c = mc.createClient(opts); }
  catch (e) {
    log('err', t('startFail', { m: e.message }));
    S.endInfo += ' ' + e.message;
    setState('offline');
    scheduleReconnect();
    return;
  }
  S.bot = c;
  // Paketverlauf (nur Paketnamen, keine Inhalte): zeigt bei einem Abbruch, wo die Verbindung hängen blieb
  const trail = [];
  const note = nm => { const t = trail[trail.length - 1]; if (t && t[0] === nm) t[1]++; else { trail.push([nm, 1]); if (trail.length > 40) trail.shift(); } };
  const trailText = () => trail.map(([nm, n]) => (n > 1 ? `${nm}×${n}` : nm)).join(' → ');
  // Zähler gesendeter Pakete: verhindert doppelte Antworten, falls die Bibliothek schon selbst antwortet
  const sent = new Map();
  const wkey = (name, data) => name + ':' + (name === 'cookie_response' ? (data && data.key) : name === 'pong' ? (data && data.id) : '');
  const origWrite = c.write.bind(c);
  c.write = (name, data) => { note('→' + name); const k = wkey(name, data); sent.set(k, (sent.get(k) || 0) + 1); return origWrite(name, data); };
  S.timers.connect = setTimeout(() => {
    if (S.bot === c && S.state === 'connecting') hardEnd(c, t('connTimeout'));
  }, 60000);

  // Antworten, die der Server erwartet. Nach einem Moment wird geprüft, ob die Bibliothek schon geantwortet hat – nur dann entfällt unsere
  const answer = (evName, writeName, keyOf, fn) => c.on(evName, p => {
    const k = writeName + ':' + keyOf(p);
    const before = sent.get(k) || 0;
    setImmediate(() => {
      if (S.bot !== c || (sent.get(k) || 0) !== before) return;
      try { fn(p); } catch (e) { log('warn', `${evName}: ${String(e && e.message).slice(0, 80)}`); }
    });
  });
  answer('ping', 'pong', p => p.id, p => c.write('pong', { id: p.id }));
  // Proxy-Servernwechsel ab 1.20.2: zurück in die Konfigurationsphase
  answer('start_configuration', 'configuration_acknowledged', () => '', () => {
    c.write('configuration_acknowledged', {});
    c.state = (mc.states && mc.states.CONFIGURATION) || 'configuration';
  });
  answer('select_known_packs', 'select_known_packs', () => '', () => c.write('select_known_packs', { packs: [] }));
  const respond = fn => p => { try { fn(p); } catch (e) { log('warn', t('answerErr', { m: String(e && e.message).slice(0, 80) })); } };
  c.on('resource_pack_send', respond(() => { c.write('resource_pack_receive', { result: 3 }); c.write('resource_pack_receive', { result: 0 }); }));
  c.on('add_resource_pack', respond(p => { for (const r of [3, 0]) c.write('resource_pack_receive', { uuid: p.uuid, result: r }); }));

  // Cookies und Weiterleitung (Transfer, ab 1.20.5): Der Server schickt den Client zu einem anderen Server und gibt ihm dafür ein Cookie mit
  c.on('store_cookie', p => { try { if (S.cookies.size < 20 && typeof p.key === 'string' && p.value) S.cookies.set(p.key, Buffer.from(p.value)); } catch { /* ignorieren */ } });
  answer('cookie_request', 'cookie_response', p => p.cookie, p => {
    const key = p.cookie, value = S.cookies.get(key);
    for (const f of [{ key, value }, { key, payload: value }]) { try { c.write('cookie_response', f); return; } catch { /* nächste Feldvariante */ } }
    log('warn', t('cookieFail'));
  });
  c.on('transfer', p => {
    if (S.bot !== c) return;
    const host = String((p && p.host) || ''), port = Number(p && p.port);
    if (!/^[A-Za-z0-9._-]{1,253}$/.test(host) || !(port > 0 && port < 65536)) return log('warn', t('badTransfer'));
    if (net.isIP(host) && isLanClient(host)) return log('warn', t('privTransfer'));
    if (S.hops >= 3) return log('warn', t('tooManyHops'));
    S.transferTo = { host, port };
    log('sys', t('transferLog', { h: host, p: port }));
    setTimeout(() => { try { c.end('transfer'); } catch { /* ignorieren */ } }, 300);
  });

  c.on('packet', (d, meta) => {
    if (S.bot !== c) return;
    note(`${meta.state}/${meta.name}`);
    if (meta.state !== 'play') return;
    try {
    switch (meta.name) {
      case 'login': return enterWorld(c, d, 'login');
      case 'respawn': return enterWorld(c, d, 'respawn');
      case 'update_health': S.health = d.health; S.food = d.food; return pushStatus();
      case 'position': case 'player_position': case 'sync_player_position': return onTeleport(c, d);
      case 'chat': return onText(comp(d.message), d.position === 2, false);
      case 'system_chat': return onText(comp(d.content), !!d.isActionBar || d.type === 2, false);
      case 'action_bar': return onText(comp(d.text), true, false);
      case 'profileless_chat': return onText(`<${comp(d.name)}> ${comp(d.message)}`, false, true);
      case 'player_chat': {
        const who = comp(d.networkName !== undefined ? d.networkName : d.senderName);
        const body = d.unsignedChatContent !== undefined && d.unsignedChatContent !== null ? comp(d.unsignedChatContent) : comp(d.plainMessage);
        return onText(who ? `<${who}> ${body}` : body, false, true);
      }
    }
    } catch (e) { log('warn', t('pktErr', { n: meta.name, m: String(e && e.message).slice(0, 100) })); }
  });

  const onKick = p => {
    const txt = clip(clean(comp(p && p.reason)));
    S.lastKick = txt;
    S.endInfo = (S.endInfo + ' ' + txt).slice(-2000);
    log('err', t('kicked', { t: txt }));
  };
  // Microsoft-Anmeldung fertig -> Hinweis ausblenden und Timeout für den eigentlichen Verbindungsaufbau neu starten
  const authDone = () => {
    if (S.bot !== c || S.state !== 'connecting') return;
    S.msa = null;
    clearTimeout(S.timers.connect);
    S.timers.connect = setTimeout(() => {
      if (S.bot === c && S.state === 'connecting') hardEnd(c, t('connTimeout'));
    }, 60000);
    pushStatus();
  };
  c.once('session', authDone);
  c.once('connect', authDone);
  c.on('kick_disconnect', onKick);
  c.on('disconnect', onKick);
  c.on('error', e => {
    S.endInfo += ' ' + (e && e.message);
    log('err', t('errLog', { m: e && e.message }));
    if (S.state === 'connecting' && !S.msa) {
      setTimeout(() => { if (S.bot === c && S.state === 'connecting') hardEnd(c, t('connError')); }, 5000);
    }
  });
  c.once('end', reason => {
    if (S.bot !== c) return;
    if (S.transferTo && !S.manualStop) {            // Weiterleitung des Servers: ohne Wartezeit zum neuen Ziel verbinden
      const t = S.transferTo; S.transferTo = null;
      const ver = c.version;
      endCleanup();
      return connect({ transfer: true, target: t, version: ver });
    }
    S.transferTo = null;
    S.endInfo += ' ' + (reason || '');
    log('sys', t('trail', { t: clip(trailText()) }));
    log('warn', t('ended', { r: reason || t('unknown') }));
    endCleanup();
    scheduleReconnect();
  });
}

function disconnect() {
  S.manualStop = true;
  S.transferTo = null;
  clearTimeout(S.timers.reconnect);
  S.nextReconnectAt = null;
  S.attempt = 0;
  const c = S.bot;
  if (!c) { setState('offline'); return; }
  log('sys', t('disconnecting'));
  try { c.end(); } catch { /* ignorieren */ }
  setTimeout(() => { if (S.bot === c) endCleanup(); }, 2000);
}

function sendChat(text) {
  const c = S.bot;
  if (!c || S.state !== 'online') throw new UserError(t('notConnected'));
  text = String(text || '').replace(/[\r\n]+/g, ' ').trim();
  if (!text) throw new UserError(t('emptyMsg'));
  const now = Date.now();
  if (now - (sendChat.last || 0) < 400) throw new UserError(t('tooFast'));
  sendChat.last = now;
  log('out', text);
  sendRaw(c, text);
}

/* ====================== Auto-AFK ======================
 * Ablauf: Join -> warten -> (optional Lobby-Befehl, Server-Wechsel abwarten) -> /afk
 * Danach bewegt sich der Client NIE selbst. Überwacht wird nur:
 *   - Position stabil => "im AFK-Status" (Ankerpunkt wird gemerkt)
 *   - Abweichung vom Anker, Chat-Meldung (lostText) oder Server-Wechsel => verloren => Ablauf neu
 */
async function startSequence(reason) {
  const bot = S.bot, A = S.afk, c = cfg.afk;
  if (!cfg.autoAfk || !bot || S.state !== 'online') return;
  const token = ++S.afkToken;
  const live = () => { if (S.bot !== bot || token !== S.afkToken) throw new UserError('aborted'); };
  const nap = async ms => {
    const end = Date.now() + ms;
    while (Date.now() < end) { live(); await sleep(Math.min(250, end - Date.now())); }
    live();
  };
  A.anchor = null; A.confirmed = false; S.spawnWaiters.length = 0;
  try {
    setPhase('waiting');
    log('sys', t('afkSeq', { r: reason, s: c.joinDelaySec }));
    await nap(c.joinDelaySec * 1000);
    if (c.lobbyCommand) {
      setPhase('lobby');
      say(bot, c.lobbyCommand);
      const switched = await new Promise(res => {
        const t = setTimeout(() => res(false), c.lobbyWaitSec * 1000);
        S.spawnWaiters.push(() => { clearTimeout(t); res(true); });
      });
      live();
      if (switched) { log('sys', t('switchSeen')); await nap(c.joinDelaySec * 1000); }
    }
    A.enterAt = Date.now(); A.lastPos = posOf(bot); A.lastMoveAt = A.enterAt;
    setPhase('entering');
    say(bot, c.command);
  } catch (e) {
    if (e.message !== 'aborted') log('warn', t('afkSeqErr', { m: e.message }));
  }
}

function afkFailed(why) {
  const A = S.afk;
  A.attempts++;
  if (A.attempts >= cfg.afk.maxAttempts) {
    A.cooldownUntil = Date.now() + 5 * 60000;
    log('warn', t('afkCooldown', { w: why, n: A.attempts }));
    setPhase('cooldown');
  } else {
    log('warn', t('afkRetry', { w: why, n: A.attempts, m: cfg.afk.maxAttempts }));
    startSequence(t('rRetry'));
  }
}
const afkLost = why => afkFailed(t('afkLostP', { w: why }));

function setAutoAfk(on) {
  cfg.autoAfk = !!on;
  saveCfg();
  S.afkToken++;
  S.afk.attempts = 0; S.afk.cooldownUntil = 0; S.afk.anchor = null;
  log('sys', t(on ? 'afkOnLog' : 'afkOffLog'));
  if (!on) setPhase('off');
  else if (S.state === 'online') startSequence(t('rEnabled'));
  else setPhase('idle');
}

function startMonitor(bot) {
  S.timers.tick = setInterval(() => {
    if (S.bot !== bot || S.state !== 'online' || !cfg.autoAfk) return;
    const A = S.afk, c = cfg.afk, now = Date.now(), p = posOf(bot);
    if (A.phase === 'entering') {
      if (p && (!A.lastPos || dist(p, A.lastPos) > 0.5)) { A.lastPos = p; A.lastMoveAt = now; }
      const stable = A.lastPos && now - A.lastMoveAt >= c.stableSec * 1000;
      if (stable && (!needles(c.confirmText).length || A.confirmed)) {
        A.anchor = p; A.activeAt = now;
        setPhase('active');
        log('sys', t('afkPos', { x: r1(p).x, y: r1(p).y, z: r1(p).z }));
      } else if (now - A.enterAt > c.enterTimeoutSec * 1000) {
        afkFailed(t('afkTimeout'));
      }
    } else if (A.phase === 'active') {
      if (p && A.anchor && dist(p, A.anchor) > c.moveThreshold) {
        if (now - A.activeAt < c.graceSec * 1000) A.anchor = p;      // später Teleport nach /afk
        else afkLost(t('posChanged', { n: Math.round(dist(p, A.anchor)) }));
      }
      if (now - A.activeAt > 300000 && A.attempts) A.attempts = 0;   // 5 Min. stabil = Fehlerzähler zurück
    } else if (A.phase === 'cooldown' && now >= A.cooldownUntil) {
      A.attempts = 0;
      startSequence(t('rPause'));
    }
  }, 2000);
}

/* ====================== Updates (digital signiert) ======================
 * Programmversionen liegen in data/versions/<x.y.z>/ (schreibbar für den Dienst). Der Starter (launcher.js, gehört root)
 * führt sie NUR aus, wenn ihre Ed25519-Signatur gültig ist, und fällt bei Startproblemen automatisch zurück.
 * Der öffentliche Schlüssel steht in src/verify.js (gehört root, nicht über das Web-Interface änderbar).
 */
const { verifyFiles, FINGERPRINT, FILES: SIGNED_FILES } = require(path.join(ROOT, 'src', 'verify.js'));
const CURRENT_FILE = path.join(DATA, 'current.json');
const VERSIONS_DIR = path.join(DATA, 'versions');
const BACKUP_DIR = path.join(DATA, 'backup');
const LAUNCHER_API = 1;
const MAX_PKG = 3 * 1024 * 1024;
const RUN_FROM_UPDATE = !!(process.env.HUGO_CODE_DIR && process.env.HUGO_CODE_DIR.startsWith(VERSIONS_DIR + path.sep));
const readCurrent = () => { try { return JSON.parse(fs.readFileSync(CURRENT_FILE, 'utf8')); } catch { return {}; } };
const writeCurrent = o => { const t = CURRENT_FILE + '.tmp'; fs.writeFileSync(t, JSON.stringify(o, null, 2), { mode: 0o600 }); fs.renameSync(t, CURRENT_FILE); };
const cmpVer = (a, b) => { const x = a.split('.').map(Number), y = b.split('.').map(Number); for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] - y[i]; return 0; };
let pending = null;   // geprüftes, noch nicht installiertes Update

function appInfo() {
  return {
    version: VERSION,
    source: RUN_FROM_UPDATE ? 'update' : 'bundled',
    canRollback: RUN_FROM_UPDATE,
    keyFp: FINGERPRINT,
    pending: pending ? { version: pending.m.version, notes: pending.m.notes, sha: pending.sha, size: pending.size, same: pending.m.version === VERSION } : null
  };
}
// Ein Update gilt als "stabil", wenn es 45 s ohne Absturz läuft – erst dann ist der Rückfall-Schutz erledigt
if (RUN_FROM_UPDATE) {
  setTimeout(() => {
    const c = readCurrent();
    if (c.dir && path.join(DATA, c.dir) === process.env.HUGO_CODE_DIR && !c.good) { c.good = true; c.tries = 0; writeCurrent(c); log('sys', t('stable', { v: VERSION })); }
  }, (Number(process.env.HUGO_HEALTH_SEC) || 45) * 1000).unref();
}

function untar(buf) {   // minimaler, strenger tar-Leser: nur normale Dateien
  const out = {};
  let off = 0;
  while (off + 512 <= buf.length) {
    const h = buf.subarray(off, off + 512);
    if (h.every(b => b === 0)) break;
    const str = (a, b) => h.toString('utf8', a, b).replace(/\0.*$/s, '');
    const size = parseInt(str(124, 136).trim() || '0', 8);
    const type = String.fromCharCode(h[156] || 48);
    const name = ((str(345, 500) ? str(345, 500) + '/' : '') + str(0, 100)).replace(/^\.\//, '');
    off += 512;
    if (!Number.isFinite(size) || size < 0 || off + size > buf.length) throw new Error(t('corrupt'));
    if (type === '0') { if (out[name]) throw new Error(t('corruptDup')); out[name] = buf.subarray(off, off + size); }
    else if (type !== '5') throw new Error(t('tarBad'));
    off += Math.ceil(size / 512) * 512;
  }
  return out;
}

function stagePackage(buf) {
  if (!buf || !buf.length) throw new UserError(t('emptyFile'));
  if (buf.length > MAX_PKG) throw new UserError(t('tooBig'));
  const sha = crypto.createHash('sha256').update(buf).digest('hex');
  let tar;
  try { tar = zlib.gunzipSync(buf, { maxOutputLength: 8 * 1024 * 1024 }); } catch { throw new UserError(t('notTgz')); }
  const files = untar(tar);
  const ALLOWED = [...SIGNED_FILES, 'manifest.sig'];
  for (const k of Object.keys(files)) if (!ALLOWED.includes(k)) throw new UserError(t('illegalFile', { f: k.slice(0, 60) }));
  for (const k of ALLOWED) if (!files[k] || !files[k].length) throw new UserError(t('missingIn', { f: k }));
  try { verifyFiles(files); } catch (e) { throw new UserError(e.code === 'unsigned' ? t('notSigned') : e.code === 'missing' ? t('fileMissing', { f: e.file }) : t('badSig')); }          // 1. Signatur – ohne gültige Signatur wird nichts weiter ausgewertet
  let m;
  try { m = JSON.parse(files['manifest.json'].toString('utf8')); } catch { throw new UserError(t('badManifest')); }
  if (!m || m.name !== 'hugo-afk' || !/^\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(String(m.version))) throw new UserError(t('notUpdate'));
  const canon = o => JSON.stringify(Object.entries(o || {}).sort());
  let have = {};
  try { have = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).dependencies; } catch { /* ignorieren */ }
  if (m.launcher !== LAUNCHER_API || canon(m.dependencies) !== canon(have))
    throw new UserError(t('needReinstall'));
  if (cmpVer(String(m.version), VERSION) < 0) throw new UserError(t('older', { m: m.version, v: VERSION }));
  try { new vm.Script(files['index.js'].toString('utf8'), { filename: 'update/index.js' }); }
  catch (e) { throw new UserError(t('updBug', { m: e.message })); }
  pending = { m: { version: String(m.version), notes: String(m.notes || '').replace(/[\u0000-\u001f]/g, ' ').slice(0, 600) }, files, sha, size: buf.length, at: Date.now() };
  log('sys', t('updStaged', { v: pending.m.version }));
  return appInfo().pending;
}

function restartSoon() {
  S.manualStop = true;
  try { if (S.bot) S.bot.end(); } catch { /* ignorieren */ }
  setTimeout(() => process.exit(0), 1200);   // der Dienst (systemd) startet das Programm sofort neu
}

function applyPending(sha) {
  if (!pending || Date.now() - pending.at > 600000) { pending = null; throw new UserError(t('noPending')); }
  if (sha !== pending.sha) throw new UserError(t('pendChanged'));
  const ver = pending.m.version, rel = `versions/${ver}`, dir = path.join(DATA, rel);
  // 1) Sicherung der Einstellungen (die letzten 5 bleiben erhalten)
  fs.mkdirSync(BACKUP_DIR, { recursive: true, mode: 0o700 });
  const bk = path.join(BACKUP_DIR, `config-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
  fs.copyFileSync(CONFIG_FILE, bk); fs.chmodSync(bk, 0o600);
  const olds = fs.readdirSync(BACKUP_DIR).filter(f => f.startsWith('config-')).sort();
  for (const f of olds.slice(0, Math.max(0, olds.length - 5))) fs.rmSync(path.join(BACKUP_DIR, f), { force: true });
  // 2) Neue Version in einen Zwischenordner schreiben, dann atomar umbenennen
  const tmp = dir + '.tmp';
  fs.rmSync(tmp, { recursive: true, force: true });
  fs.mkdirSync(path.join(tmp, 'public'), { recursive: true });
  for (const [k, v] of Object.entries(pending.files)) fs.writeFileSync(path.join(tmp, k), v, { mode: 0o600 });
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(VERSIONS_DIR, { recursive: true });
  fs.renameSync(tmp, dir);
  // 3) Starter umstellen: neue Version, die bisherige als Rückfall
  const cur = readCurrent();
  const previous = cur.dir && cur.dir !== rel ? cur.dir : (cur.dir === rel ? (cur.previous || '') : '');
  writeCurrent({ version: ver, dir: rel, previous, good: false, tries: 0 });
  for (const d of fs.readdirSync(VERSIONS_DIR)) if (`versions/${d}` !== rel && `versions/${d}` !== previous) fs.rmSync(path.join(VERSIONS_DIR, d), { recursive: true, force: true });
  pending = null;
  log('sys', t('updInstalled', { v: ver }));
  restartSoon();
}

function rollback() {
  const cur = readCurrent();
  if (!RUN_FROM_UPDATE || !cur.dir) throw new UserError(t('alreadyBundled'));
  writeCurrent({ version: cur.previous ? path.basename(cur.previous) : 'mitgeliefert', dir: cur.previous || '', previous: cur.dir, good: true, tries: 0 });
  log('sys', t('rollingBack'));
  restartSoon();
}
function readRaw(req, limit) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', c => { size += c.length; if (size > limit) { reject(new UserError(t('tooBig'))); req.destroy(); } else chunks.push(c); });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

/* ====================== Sicherheit & Web-Server ====================== */
const TLS = (() => {
  try { return { key: fs.readFileSync(path.join(TLS_DIR, 'key.pem')), cert: fs.readFileSync(path.join(TLS_DIR, 'cert.pem')) }; }
  catch { return null; }
})();
const SECURE = !!TLS;

// --- Passwörter: scrypt mit zufälligem Salt ---
const SCRYPT = { N: 32768, r: 8, p: 3, maxmem: 96 * 1024 * 1024 };   // OWASP-Äquivalent zu N=2^17, p=1 – für den Pi alltagstauglich
const packPw = (salt, key) => `scrypt$${SCRYPT.N}$${SCRYPT.r}$${SCRYPT.p}$${salt.toString('base64')}$${key.toString('base64')}`;
function parsePw(stored) {   // Parameter stehen im Hash → spätere Erhöhung möglich; altes Format ("scrypt$salt$hash") wird erkannt
  const p = String(stored || '').split('$');
  if (p[0] !== 'scrypt') return null;
  if (p.length === 3) return { N: 16384, r: 8, p: 1, salt: Buffer.from(p[1], 'base64'), key: Buffer.from(p[2], 'base64') };
  if (p.length !== 6) return null;
  const N = Number(p[1]), r = Number(p[2]), pp = Number(p[3]);
  if (![N, r, pp].every(Number.isInteger) || N < 4096 || N > 65536 || r < 1 || r > 16 || pp < 1 || pp > 16) return null;
  return { N, r, p: pp, salt: Buffer.from(p[4], 'base64'), key: Buffer.from(p[5], 'base64') };
}
const needsRehash = stored => { const h = parsePw(stored); return !h || h.N !== SCRYPT.N || h.r !== SCRYPT.r || h.p !== SCRYPT.p; };
function hashPwSync(pw) { const salt = crypto.randomBytes(16); return packPw(salt, crypto.scryptSync(pw, salt, 32, SCRYPT)); }
function hashPw(pw) {
  const salt = crypto.randomBytes(16);
  return new Promise((res, rej) => crypto.scrypt(pw, salt, 32, SCRYPT, (e, k) => (e ? rej(e) : res(packPw(salt, k)))));
}
function checkPw(pw, stored) {
  return new Promise(res => {
    const h = parsePw(stored);
    if (!h || !h.salt.length || !h.key.length) return res(false);
    crypto.scrypt(pw, h.salt, h.key.length, { N: h.N, r: h.r, p: h.p, maxmem: SCRYPT.maxmem },
      (e, k) => res(!e && k.length === h.key.length && crypto.timingSafeEqual(k, h.key)));
  });
}
function pwProblem(pw) {
  if (typeof pw !== 'string' || pw.length < 10) return t('pwShort');
  if (pw.length > 200) return t('pwLong');
  if (/^(.)\1+$/.test(pw)) return t('pwSimple');
  return '';
}

// --- Sitzungen (nur im RAM, Cookie HttpOnly + SameSite=Strict) ---
const sessions = new Map();
const SESS_IDLE = 24 * 3600e3, SESS_MAX = 7 * 24 * 3600e3;
function newSession() {
  if (sessions.size >= 20) sessions.delete(sessions.keys().next().value);
  const t = crypto.randomBytes(32).toString('base64url');
  sessions.set(t, { created: Date.now(), last: Date.now() });
  return t;
}
function sessionOf(req) {
  const m = COOKIE_RE.exec(req.headers.cookie || '');
  if (!m) return null;
  const s = sessions.get(m[1]), now = Date.now();
  if (!s) return null;
  if (now - s.last > SESS_IDLE || now - s.created > SESS_MAX) { sessions.delete(m[1]); return null; }
  s.last = now;
  return m[1];
}
const COOKIE = SECURE ? '__Host-stasiscore_sid' : 'stasiscore_sid';   // __Host-: nur Secure, ohne Domain, Pfad /
const COOKIE_RE = new RegExp(`(?:^|;\\s*)${COOKIE}=([A-Za-z0-9_-]{43})`);
const cookie = (t, maxAge) => `${COOKIE}=${t}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${maxAge}${SECURE ? '; Secure' : ''}`;

// --- Anmeldesperre pro IP: 5 Fehlversuche = 15 Min. gesperrt ---
const attempts = new Map();
function lockedFor(ip) { const a = attempts.get(ip); return a && a.until > Date.now() ? Math.ceil((a.until - Date.now()) / 60000) : 0; }
let globalFails = 0, globalFailT = 0;
function noteFail(ip) {
  if (Date.now() - globalFailT > 600000) globalFails = 0;
  globalFails++; globalFailT = Date.now();
  console.log(t('secFail', { ip }));
  log('warn', t('secFailLog', { ip }));
  const a = attempts.get(ip) || { n: 0, t: 0, until: 0 };
  if (Date.now() - a.t > 900000) a.n = 0;
  a.n++; a.t = Date.now();
  if (a.n >= 5) { a.until = Date.now() + 900000; console.log(t('secLocked', { ip })); }
  attempts.set(ip, a);
}
setInterval(() => {
  const now = Date.now();
  for (const [k, v] of sessions) if (now - v.last > SESS_IDLE || now - v.created > SESS_MAX) sessions.delete(k);
  for (const [k, v] of attempts) if (now - v.t > 3600e3) attempts.delete(k);
}, 600000).unref();

// --- Einrichtungs-Code: nur wer Zugriff auf den Pi hat, kann das erste Passwort setzen ---
const failDelay = () => sleep(600 + Math.min(globalFails, 20) * 400);   // bremst verteilte Angriffe zusätzlich
let setupCode = null, setupFails = 0;
function newSetupCode() {
  const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let c = '';
  for (const b of crypto.randomBytes(8)) c += A[b % A.length];
  setupCode = c.slice(0, 4) + '-' + c.slice(4);
  fs.writeFileSync(SETUP_FILE, setupCode + '\n', { mode: 0o600 });
  console.log(t('setupCodeMade', { f: SETUP_FILE }));
}
// Migration: Klartext-Passwort älterer Versionen wird in einen scrypt-Hash umgewandelt und entfernt
if (!cfg.web.passHash && raw.web && typeof raw.web.password === 'string' && raw.web.password) {
  cfg.web.passHash = hashPwSync(raw.web.password);
}
if (!fs.existsSync(CONFIG_FILE) || (raw.web && 'password' in raw.web)) saveCfg();
if (!cfg.web.passHash) newSetupCode();
const sameStr = (a, b) => { const x = Buffer.from(a), y = Buffer.from(b); return x.length === y.length && crypto.timingSafeEqual(x, y); };

// --- Netzwerk: nur Heimnetz (private Adressen), solange "lanOnly" aktiv ist ---
const LAN = new net.BlockList();
[['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12],
 ['192.168.0.0', 16]].forEach(([a, p]) => LAN.addSubnet(a, p, 'ipv4'));
[['::', 128], ['::1', 128], ['fc00::', 7], ['fe80::', 10]].forEach(([a, p]) => LAN.addSubnet(a, p, 'ipv6'));
function normalizeIp(ip) {   // "::ffff:127.0.0.1" und "::ffff:7f00:1" → "127.0.0.1"
  ip = String(ip || '').replace(/^\[|\]$/g, '').split('%')[0].toLowerCase();
  const m = /^::ffff:(?:(\d+\.\d+\.\d+\.\d+)|([0-9a-f]{1,4}):([0-9a-f]{1,4}))$/.exec(ip);
  if (!m) return ip;
  if (m[1]) return m[1];
  const a = parseInt(m[2], 16), b = parseInt(m[3], 16);
  return `${a >> 8}.${a & 255}.${b >> 8}.${b & 255}`;
}
// true = Absender kommt aus Heimnetz/Loopback/Tailscale. Ungültige Adressen gelten als NICHT privat (fail-closed).
function isLanClient(ip) { ip = normalizeIp(ip); const f = net.isIP(ip); return f !== 0 && LAN.check(ip, f === 4 ? 'ipv4' : 'ipv6'); }
const isLoopback = ip => { ip = normalizeIp(ip); return ip === '::1' || /^127\./.test(ip); };

// --- Antworten mit strengen Sicherheits-Headern ---
const secHeaders = extra => ({
  'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'no-referrer',
  'Cache-Control': 'no-store', 'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Resource-Policy': 'same-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=()', ...extra
});
function reply(res, code, body, type = 'text/plain; charset=utf-8', extra = {}) {
  res.writeHead(code, secHeaders({ 'Content-Type': type, ...extra }));
  res.end(body);
}
const json = (res, data, code = 200, extra = {}) => reply(res, code, JSON.stringify(data), 'application/json', extra);
function page(res, file, mode = '') {
  const nonce = crypto.randomBytes(16).toString('base64');
  const html = fs.readFileSync(path.join(PUBLIC_DIR, file), 'utf8').replaceAll('__NONCE__', nonce).replaceAll('__MODE__', mode);
  reply(res, 200, html, 'text/html; charset=utf-8', {
    'Content-Security-Policy': `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; img-src data:; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'`
  });
}
function readJson(req) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', c => { size += c.length; if (size > 65536) { reject(new UserError(t('reqBig'))); req.destroy(); } else chunks.push(c); });
    req.on('end', () => { try { resolve(chunks.length ? JSON.parse(Buffer.concat(chunks)) : {}); } catch { reject(new UserError(t('badJson'))); } });
    req.on('error', reject);
  });
}
const sameOrigin = req => { const o = req.headers.origin; if (!o) return true; try { return new URL(o).host === req.headers.host; } catch { return false; } };
const clientToken = new WeakMap();

async function doLogin(req, res, b, ip) {
  const wait = lockedFor(ip);
  if (wait) return json(res, { error: t('tooManyTries', { m: wait }) }, 429);
  const ok = typeof b.password === 'string' && b.password.length <= 200 && await checkPw(b.password, cfg.web.passHash);
  if (!ok) { noteFail(ip); await failDelay(); return json(res, { error: t('pwWrong') }, 401); }
  attempts.delete(ip);
  if (needsRehash(cfg.web.passHash)) { cfg.web.passHash = await hashPw(b.password); saveCfg(); }   // alte Hash-Parameter automatisch erneuern
  console.log(t('secLogin', { ip }));
  log('sys', t('loginLog', { ip }));
  json(res, { ok: true }, 200, { 'Set-Cookie': cookie(newSession(), 604800) });
}

async function doSetup(req, res, b, ip) {
  if (cfg.web.passHash || !setupCode) return json(res, { error: t('setupDone') }, 409);
  const wait = lockedFor(ip);
  if (wait) return json(res, { error: t('tooManyTries', { m: wait }) }, 429);
  const code = String(b.code || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (code.length !== 8 || !sameStr(code, setupCode.replace('-', ''))) {
    noteFail(ip);
    if (++setupFails >= 15) { setupFails = 0; newSetupCode(); }
    await failDelay();
    return json(res, { error: t('codeWrong') }, 401);
  }
  const prob = pwProblem(b.password);
  if (prob) return json(res, { error: prob }, 400);
  const hash = await hashPw(b.password);
  if (cfg.web.passHash) return json(res, { error: t('setupDone') }, 409);
  cfg.web.passHash = hash;
  saveCfg();
  setupCode = null;
  try { fs.rmSync(SETUP_FILE, { force: true }); } catch { /* ignorieren */ }
  log('sys', t('setupLog'));
  attempts.delete(ip);
  json(res, { ok: true }, 200, { 'Set-Cookie': cookie(newSession(), 604800) });
}

async function handler(req, res) {
  try {
    const ip = req.socket.remoteAddress;
    if (cfg.web.lanOnly && !isLanClient(ip)) return reply(res, 403, t('forbidden'));
    if (!SECURE && !cfg.web.allowInsecureHttp && !isLoopback(ip))   // kein Passwort/Cookie im Klartext (Befund 4)
      return reply(res, 426, t('noHttps'));
    const p = new URL(req.url, 'http://localhost').pathname;

    if (req.method === 'GET') {
      if (p === '/' || p === '/index.html') {
        if (!cfg.web.passHash) return page(res, 'login.html', 'setup');
        return sessionOf(req) ? page(res, 'index.html') : page(res, 'login.html', 'login');
      }
      if (p === '/session') return sessionOf(req) ? json(res, { ok: true }) : json(res, { error: 'unauthorized' }, 401);
      if (p === '/events') {
        const tok = sessionOf(req);
        if (!tok) return reply(res, 401, t('authReq'));
        if (clients.size >= 8) return reply(res, 503, t('tooManyPages'));
        res.writeHead(200, secHeaders({ 'Content-Type': 'text/event-stream', 'X-Accel-Buffering': 'no' }));
        res.write(`retry: 3000\nevent: init\ndata: ${JSON.stringify({ logs, status: status(), config: publicConfig() })}\n\n`);
        clients.add(res);
        clientToken.set(res, tok);
        req.on('close', () => clients.delete(res));
        return;
      }
      return reply(res, 404, t('notFound'));
    }

    if (req.method === 'POST' && p.startsWith('/api/')) {
      if (req.headers['x-requested-with'] !== 'afk-panel' || !sameOrigin(req)) return reply(res, 403, t('forbidden'));
      const name = p.slice(5);
      if (name === 'login' || name === 'setup') {
        const b0 = await readJson(req);
        return name === 'login' ? await doLogin(req, res, b0, ip) : await doSetup(req, res, b0, ip);
      }
      const tok = sessionOf(req);
      if (!tok) return json(res, { error: t('notSignedIn') }, 401);
      if (name === 'update/upload') return json(res, { ok: true, update: stagePackage(await readRaw(req, MAX_PKG)) });
      const b = await readJson(req);
      switch (name) {
        case 'update/apply': applyPending(String(b.sha || '')); return json(res, { ok: true });
        case 'update/cancel': pending = null; break;
        case 'update/rollback': rollback(); return json(res, { ok: true });
        case 'start':                      // Hauptschalter: verbinden + Auto-AFK an (und nach Neustart des Pi automatisch weiter)
          if (!cfg.server.host || !cfg.account.username) throw new UserError(t('needServer'));
          cfg.autoConnect = true; saveCfg();
          if (!cfg.autoAfk) setAutoAfk(true);
          log('sys', t('startLog'));
          connect(); break;
        case 'stop':                       // Hauptschalter: trennen, Auto-AFK aus, kein automatisches Neuverbinden (auch nicht nach Neustart des Pi)
          cfg.autoConnect = false; saveCfg();
          if (cfg.autoAfk) setAutoAfk(false);
          log('sys', t('stopLog'));
          disconnect(); break;
        case 'signout':
          sessions.delete(tok);
          return json(res, { ok: true }, 200, { 'Set-Cookie': cookie('', 0) });
        case 'password': {
          const wait = lockedFor(ip);
          if (wait) throw new UserError(t('tooManyTries', { m: wait }));
          if (!(typeof b.current === 'string' && await checkPw(b.current, cfg.web.passHash))) { noteFail(ip); await failDelay(); throw new UserError(t('curPwWrong')); }
          const prob = pwProblem(b.next);
          if (prob) throw new UserError(prob);
          cfg.web.passHash = await hashPw(b.next);
          saveCfg();
          for (const k of [...sessions.keys()]) if (k !== tok) sessions.delete(k);   // alle anderen Geräte abmelden
          log('sys', t('pwChanged'));
          return json(res, { ok: true });
        }
        case 'send': sendChat(b.text); break;
        case 'connect': connect(); break;
        case 'disconnect': disconnect(); break;
        case 'afk': setAutoAfk(b.enabled); break;
        case 'afk/run':
          if (S.state !== 'online' || !cfg.autoAfk) throw new UserError(t('onlyOnline'));
          S.afk.attempts = 0;
          startSequence(t('rManual')); break;
        case 'lang': setLang(b.lang); cfg.lang = LANGV; saveCfg(); emit('config', publicConfig()); pushStatus(); break;
        case 'config': applyConfig(b); break;
        case 'forgetms':
          disconnect();
          fs.rmSync(AUTH_DIR, { recursive: true, force: true });
          fs.mkdirSync(AUTH_DIR, { recursive: true, mode: 0o700 });
          log('sys', t('msForgot'));
          break;
        case 'clearlog': logs.length = 0; emit('init', { logs, status: status(), config: publicConfig() }); break;
        default: return reply(res, 404, t('notFound'));
      }
      return json(res, { ok: true, config: publicConfig() });
    }
    reply(res, 404, t('notFound'));
  } catch (e) {
    if (e instanceof UserError) return json(res, { error: e.message }, 400);
    console.error('[api]', e);
    json(res, { error: t('internal') }, 500);
  }
}

const server = TLS ? https.createServer({ ...TLS, minVersion: 'TLSv1.2' }, handler) : http.createServer(handler);
server.requestTimeout = 30000;
server.headersTimeout = 15000;
server.on('clientError', (e, sock) => { try { sock.destroy(); } catch { /* ignorieren */ } });
server.on('error', e => { console.error(t('webErr'), e.code === 'EADDRINUSE' ? t('portBusy', { p: cfg.web.port }) : e.message); process.exit(1); });
server.listen(cfg.web.port, cfg.web.host, () =>
  log('sys', t('webUp', { v: VERSION, s: t(RUN_FROM_UPDATE ? 'srcUpdate' : 'srcBundled'), p: cfg.web.port, e: t(SECURE ? 'encOn' : 'encOff') })));
setInterval(() => {
  for (const r of clients) {            // abgelaufene Sitzungen trennen
    const sess = sessions.get(clientToken.get(r));
    if (!sess || Date.now() - sess.created > SESS_MAX || Date.now() - sess.last > SESS_IDLE) { try { r.end(); } catch { /* ignorieren */ } clients.delete(r); }
  }
  if (clients.size) emit('status', status());
}, 2000);

/* ====================== Start / Ende ====================== */
process.on('uncaughtException', e => {
  log('err', t('unexpected', { e: e && e.stack || e }));
  if (S.bot) hardEnd(S.bot, t('resetErr'));
});
process.on('unhandledRejection', e => log('err', t('unhandled', { e: e && e.message || e })));
for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => {
    S.manualStop = true;
    try { if (S.bot) S.bot.end(); } catch { /* ignorieren */ }
    setTimeout(() => process.exit(0), 600);
  });
}
if (cfg.autoConnect && cfg.server.host) setTimeout(connect, 2000);
