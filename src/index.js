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
const dns = require('dns');
const zlib = require('zlib');
const vm = require('vm');
/* ====================== Token-Schutz (at rest) ======================
 * Alle Dateien unter data/auth (Microsoft-/Xbox-/Minecraft-Tokens) werden transparent mit AES-256-GCM verschlüsselt:
 * Dateien werden beim Schreiben verschlüsselt und beim Lesen entschlüsselt, auch wenn die Bibliothek (minecraft-protocol /
 * prismarine-auth) selbst über fs liest und schreibt. Der Schlüssel liegt getrennt in data/auth.key (0600), der Dateiname ist
 * als AAD gebunden (Dateien lassen sich nicht vertauschen). Alte Klartext-Dateien bleiben lesbar und werden verschlüsselt,
 * sobald die Bibliothek nachweislich über diese Schicht liest/schreibt. MUSS vor require('minecraft-protocol') stehen. */
const AUTH_ROOT = path.join(process.env.HUGO_ROOT || path.join(__dirname, '..'), 'data', 'auth');
const AUTH_KEY_FILE = path.join(path.dirname(AUTH_ROOT), 'auth.key');
const AUTH_MAGIC = Buffer.from('SCENC1');
const authStat = { reads: 0, writes: 0 };
const rawFs = { rfs: fs.readFileSync, wfs: fs.writeFileSync };
let authKeyBuf = null;
function authKey() {
  if (authKeyBuf) return authKeyBuf;
  let k = null;
  try { k = rawFs.rfs(AUTH_KEY_FILE); } catch (e) { if (e.code !== 'ENOENT') throw e; }
  if (k && k.length !== 32) throw new Error('auth.key has the wrong size');
  if (!k) {
    k = crypto.randomBytes(32);
    fs.mkdirSync(path.dirname(AUTH_KEY_FILE), { recursive: true, mode: 0o700 });
    try { rawFs.wfs(AUTH_KEY_FILE, k, { mode: 0o600, flag: 'wx' }); } catch (e) { if (e.code !== 'EEXIST') throw e; k = rawFs.rfs(AUTH_KEY_FILE); }
  }
  return (authKeyBuf = k);
}
const aadOf = f => Buffer.from(path.basename(String(f)));
function sealBuf(buf, f) {
  const iv = crypto.randomBytes(12), c = crypto.createCipheriv('aes-256-gcm', authKey(), iv);
  c.setAAD(aadOf(f));
  const ct = Buffer.concat([c.update(buf), c.final()]);
  return Buffer.concat([AUTH_MAGIC, iv, c.getAuthTag(), ct]);
}
function openBuf(buf, f) {
  if (buf.length < 34 || !buf.subarray(0, 6).equals(AUTH_MAGIC)) return buf;          // alte Klartext-Datei
  const d = crypto.createDecipheriv('aes-256-gcm', authKey(), buf.subarray(6, 18));
  d.setAAD(aadOf(f)); d.setAuthTag(buf.subarray(18, 34));
  return Buffer.concat([d.update(buf.subarray(34)), d.final()]);
}
const inAuth = p => typeof p === 'string' && path.resolve(p).startsWith(AUTH_ROOT + path.sep);
const encOf = o => (typeof o === 'string' ? o : o && typeof o === 'object' ? o.encoding : null) || null;
const rawOpts = o => (o && typeof o === 'object' ? { ...o, encoding: null } : undefined);
const wrOpts = o => ({ mode: 0o600, ...(o && typeof o === 'object' ? (({ encoding, ...r }) => r)(o) : {}) });
const asBuf = (d, o) => (Buffer.isBuffer(d) ? d : typeof d === 'string' ? Buffer.from(d, encOf(o) || 'utf8') : Buffer.from(d.buffer, d.byteOffset, d.byteLength));
const outAs = (b, o) => { const e = encOf(o); return e && e !== 'buffer' ? b.toString(e) : b; };
{
  const rfs = fs.readFileSync, wfs = fs.writeFileSync, rp = fs.promises.readFile, wp = fs.promises.writeFile, rcb = fs.readFile, wcb = fs.writeFile;
  fs.readFileSync = function (p, o) { if (!inAuth(p)) return rfs.apply(this, arguments); authStat.reads++; return outAs(openBuf(rfs.call(this, p, rawOpts(o)), p), o); };
  fs.writeFileSync = function (p, d, o) { if (!inAuth(p)) return wfs.apply(this, arguments); authStat.writes++; return wfs.call(this, p, sealBuf(asBuf(d, o), p), wrOpts(o)); };
  fs.promises.readFile = async function (p, o) { if (!inAuth(p)) return rp.apply(this, arguments); authStat.reads++; return outAs(openBuf(await rp.call(this, p, rawOpts(o)), p), o); };
  fs.promises.writeFile = async function (p, d, o) { if (!inAuth(p)) return wp.apply(this, arguments); authStat.writes++; return wp.call(this, p, sealBuf(asBuf(d, o), p), wrOpts(o)); };
  fs.readFile = function (p, o, cb) {
    if (typeof o === 'function') { cb = o; o = undefined; }
    if (!inAuth(p)) return rcb.apply(this, arguments);
    authStat.reads++;
    rcb.call(this, p, rawOpts(o), (e, d) => { if (e) return cb(e); let r; try { r = outAs(openBuf(d, p), o); } catch (x) { return cb(x); } cb(null, r); });
  };
  fs.writeFile = function (p, d, o, cb) {
    if (typeof o === 'function') { cb = o; o = undefined; }
    if (!inAuth(p)) return wcb.apply(this, arguments);
    authStat.writes++;
    let b; try { b = sealBuf(asBuf(d, o), p); } catch (x) { return cb(x); }
    wcb.call(this, p, b, wrOpts(o), cb);
  };
}
function walkFiles(dir, fn, shallow) {
  let ents; try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
  for (const e of ents) { const f = path.join(dir, e.name); if (e.isDirectory()) { if (!shallow) walkFiles(f, fn); } else if (e.isFile()) fn(f); }
}
function sealAuthAll() {                          // übrige Klartext-Dateien verschlüsseln (atomar)
  walkFiles(AUTH_ROOT, f => {
    const b = rawFs.rfs(f);
    if (b.length >= 6 && b.subarray(0, 6).equals(AUTH_MAGIC)) return;
    rawFs.wfs(f + '.tmp', sealBuf(b, f), { mode: 0o600 }); fs.renameSync(f + '.tmp', f);
  });
}
function authState(dir, shallow) {                // 'none' | 'enc' | 'plain'
  let n = 0, plain = 0;
  walkFiles(dir, f => { n++; try { if (!rawFs.rfs(f).subarray(0, 6).equals(AUTH_MAGIC)) plain++; } catch { plain++; } }, shallow);
  return !n ? 'none' : plain ? 'plain' : 'enc';
}
function hardenAuth(dir) {                        // Rechte prüfen/reparieren (Linux/Mac; unter Windows wirkungslos)
  try { fs.chmodSync(dir, 0o700); } catch { /* ignorieren */ }
  try { for (const e of fs.readdirSync(dir, { withFileTypes: true })) { const f = path.join(dir, e.name); if (e.isDirectory()) hardenAuth(f); else fs.chmodSync(f, 0o600); } } catch { /* ignorieren */ }
}
function wipeAuth(dir, shallow) {                 // Dateien überschreiben, dann löschen (auf SD/SSD ohne Gewähr)
  walkFiles(dir, f => {
    try { const fd = fs.openSync(f, 'r+'); fs.writeSync(fd, Buffer.alloc(fs.fstatSync(fd).size)); fs.fsyncSync(fd); fs.closeSync(fd); } catch { /* ignorieren */ }
    try { fs.rmSync(f, { force: true }); } catch { /* ignorieren */ }
  }, shallow);
}
const mc = require('minecraft-protocol');
// Bedrock (NetherNet, HTTP-Signaling): erst beim ersten Bedrock-Account laden (kein RAM-Aufwand für reine Java-Setups).
let BRLIB = null, brTarget = null;
function bedrockLib() {
  if (BRLIB) return BRLIB;
  // Server schickt cpk als Base64-DER, die Bibliothek erwartet JWK. Nur das Schlüsselformat wird umgesetzt, die Signaturprüfung bleibt.
  const sdp = require('nethernet/src/signalling/sdpIdentity');
  const verify = sdp.verifyServerIdentity;
  sdp.verifyServerIdentity = answer => {
    const orig = crypto.createPublicKey;
    crypto.createPublicKey = k => orig.call(crypto, k && k.format === 'jwk' && typeof k.key === 'string'
      ? { key: Buffer.from(k.key, 'base64'), format: 'der', type: 'spki' } : k);
    try { return verify(answer); } finally { crypto.createPublicKey = orig; }
  };
  // bedrock-protocol reicht die HTTP-Optionen nicht durch: Client ersetzen, BEVOR die Bibliothek geladen wird.
  const nn = require('nethernet'), Base = nn.Client;
  nn.Client = class extends Base {
    constructor(id, host, opt) { super(0n, undefined, { ...opt, http: brTarget, responseTimeoutMs: 30000 }); }
  };
  return (BRLIB = { Client: require('bedrock-protocol/src/client').Client, O: require('bedrock-protocol/src/options') });
}
/* Server-Schlüssel: beim ersten Mal merken, bei Änderung nicht verbinden (Zurücksetzen: Eintrag in data/bedrock-keys.json löschen) */
function brHttp(server, onBad) {
  const file = path.join(DATA, 'bedrock-keys.json'), id = `${server.host}:${server.port}`.toLowerCase();
  const load = () => {
    try { return JSON.parse(fs.readFileSync(file, 'utf8')); }
    catch (e) { if (e.code === 'ENOENT') return {}; throw e; }   // beschädigte Datei: nicht neu vertrauen
  };
  const host = server.host.includes(':') ? `[${server.host}]` : server.host;
  return {
    url: `http://${host}:${server.port}`,
    onServerKey: fp => {
      const keys = load();
      if (keys[id]) { if (keys[id] !== fp) onBad(id); return keys[id] === fp; }
      keys[id] = fp;
      fs.writeFileSync(file, JSON.stringify(keys, null, 2), { mode: 0o600 });
      return true;
    },
  };
}

const VERSION = '3.8.1';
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
  "unhandled": "Unhandled error: {e}",
  "eatStart": "Auto-Eat: eating {n} (hunger {f}/20, health {h}).",
  "eatDone": "Auto-Eat: done (hunger {f}/20).",
  "eatTimeout": "Auto-Eat: no effect – switched back to the previous item.",
  "eatNoFood": "Auto-Eat: no allowed food in the hotbar.",
  "eatFail": "Auto-Eat failed: {e}",
  "invToggle": "Inventory manager {s}.",
  "invDrop": "Inventory manager: dropped {n} stack(s).",
  "invFail": "Inventory manager: {e}",
  "invStuck": "items were not dropped, retrying in 30 s",
  "viewSet": "View distance set to {n} chunks.",
  "viewFail": "View distance could not be sent for this version.",
  "clickToggle": "Auto-Clicker {s}.",
  "clickFail": "Auto-Clicker: {e}",
  "sellToggle": "Auto-Sell {s}.",
  "sellDone": "Auto-Sell: {n} stack(s) sent, sale confirmed.",
  "sellFail": "Auto-Sell: {e}",
  "sellNoWin": "no sell window opened",
  "sellNothing": "no allowed items found in the window",
  "sellNoBtn": "no green confirm item found in the window",
  "sellAbort": "aborted",
  "eatToggle": "Auto-Eat {s}.",
  "on": "enabled",
  "off": "disabled",
  "shardGot": "Shard tracker: {v} shards.",
  "shardNone": "Shard tracker: no value found – check command and pattern.",
  "shardBad": "Invalid shard pattern (needs a valid regular expression, max. 120 characters).",
  "shardToggle": "Shard tracker {s}.",
  "accMax": "Maximum of {n} accounts reached.",
  "accLast": "The last account cannot be removed.",
  "accAdded": "Account added.",
  "proxyBad": "Invalid proxy settings (type none/socks5/http, host with letters/digits/dot/dash, port 1–65535).",
  "proxyFail": "Proxy connection failed: {e}",
  "proxyVer": "Proxy active but no Minecraft version set – set the version in the settings so no version check bypasses the proxy.",
  "msaBadUrl": "Microsoft sign-in link ignored (not a Microsoft address) – using the official link.",
  "msaStop": "Microsoft sign-in not completed – automatic reconnecting stopped. Tap Connect to get a new code.",
  "moveToggle": "Jump/wiggle {s}.",
  "moveFail": "Jump/wiggle failed: {e}"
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
  "unhandled": "Unbehandelter Fehler: {e}",
  "eatStart": "Auto-Eat: esse {n} (Hunger {f}/20, Leben {h}).",
  "eatDone": "Auto-Eat: fertig (Hunger {f}/20).",
  "eatTimeout": "Auto-Eat: ohne Wirkung – zurück auf das vorherige Item gewechselt.",
  "eatNoFood": "Auto-Eat: kein erlaubtes Essen in der Hotbar.",
  "eatFail": "Auto-Eat fehlgeschlagen: {e}",
  "invToggle": "Inventar-Manager {s}.",
  "invDrop": "Inventar-Manager: {n} Stack(s) weggeworfen.",
  "invFail": "Inventar-Manager: {e}",
  "invStuck": "Items wurden nicht weggeworfen, neuer Versuch in 30 s",
  "viewSet": "Sichtweite auf {n} Chunks gestellt.",
  "viewFail": "Sichtweite konnte für diese Version nicht gesendet werden.",
  "clickToggle": "Auto-Clicker {s}.",
  "clickFail": "Auto-Clicker: {e}",
  "sellToggle": "Auto-Sell {s}.",
  "sellDone": "Auto-Sell: {n} Stack(s) abgegeben, Verkauf bestätigt.",
  "sellFail": "Auto-Sell: {e}",
  "sellNoWin": "kein Verkaufsfenster geöffnet",
  "sellNothing": "keine erlaubten Items im Fenster gefunden",
  "sellNoBtn": "kein grünes Bestätigungs-Item im Fenster gefunden",
  "sellAbort": "abgebrochen",
  "eatToggle": "Auto-Eat {s}.",
  "on": "eingeschaltet",
  "off": "ausgeschaltet",
  "shardGot": "Shard-Tracker: {v} Shards.",
  "shardNone": "Shard-Tracker: kein Wert gefunden – Befehl und Muster prüfen.",
  "shardBad": "Ungültiges Shard-Muster (gültiger regulärer Ausdruck, max. 120 Zeichen).",
  "shardToggle": "Shard-Tracker {s}.",
  "accMax": "Maximal {n} Accounts erreicht.",
  "accLast": "Der letzte Account kann nicht entfernt werden.",
  "accAdded": "Account hinzugefügt.",
  "proxyBad": "Ungültige Proxy-Einstellungen (Typ none/socks5/http, Host mit Buchstaben/Ziffern/Punkt/Bindestrich, Port 1–65535).",
  "proxyFail": "Proxy-Verbindung fehlgeschlagen: {e}",
  "proxyVer": "Proxy aktiv, aber keine Minecraft-Version gesetzt – bitte die Version in den Einstellungen eintragen, damit keine Versionsabfrage am Proxy vorbeiläuft.",
  "msaBadUrl": "Microsoft-Anmeldelink ignoriert (keine Microsoft-Adresse) – der offizielle Link wird verwendet.",
  "msaStop": "Microsoft-Anmeldung nicht abgeschlossen – automatisches Neuverbinden gestoppt. Auf Verbinden tippen für einen neuen Code.",
  "moveToggle": "Springen/Wackeln {s}.",
  "moveFail": "Springen/Wackeln fehlgeschlagen: {e}"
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
const FOOD_DEFAULT = 'cooked_beef, cooked_porkchop, cooked_mutton, cooked_chicken, cooked_salmon, cooked_cod, baked_potato, bread, golden_carrot, carrot, apple, melon_slice, sweet_berries, pumpkin_pie, cookie, mushroom_stew, beetroot_soup, rabbit_stew, dried_kelp';
const MAX_ACCOUNTS = 5;
const ACC_DEFAULTS = {
  id: 'main',
  name: '',
  edition: 'java',                      // java | bedrock
  proxy: { type: 'none', host: '', port: 1080, username: '', password: '' },   // type: none | socks5 | http
  server: { host: '', port: 25565, version: '' },
  account: { auth: 'microsoft', username: '' },
  autoAfk: false,
  autoConnect: true,

  autoEat: { enabled: false, hunger: 6, minHealth: 8, items: FOOD_DEFAULT, hotkey: 'e' },   // hunger = drumsticks (eat at <=), minHealth = health points (0 = off)
  stats: { enabled: false, intervalMin: 5, keepDays: 7, money: { enabled: false, command: '/bal', pattern: '\\$\\s?([\\d.,]+\\s?[kmbKMB]?)' } },   // history charts (+ optional money via chat reply)
  shards: { enabled: false, source: 'chat', command: '/shards', pattern: '(?:shard|soul|seele|star)[sn]?\\b\\D{0,3}(\\d+(?:[.,]\\d+)*[kmb]?)|(\\d+(?:[.,]\\d+)*[kmb]?) ?(?:shard|soul|seele|star)[sn]?\\b', intervalMin: 5 },
  autoClick: { enabled: false, mode: 'left', holdMs: 700, intervalMs: 100, offsetY: 0 },   // mode: left (mine) | right (use on block) | use (use item)
  viewDistance: 10,                     // chunks around you the server sends (2-32); the server's own view distance is the upper limit
  autoSell: { enabled: false, command: '/sell', items: '', confirmItems: 'lime_stained_glass_pane, green_stained_glass_pane, lime_wool, lime_concrete, emerald_block', minStacks: 1, intervalSec: 15 },   // items = names to sell; confirmItems = green accept button
  alerts: { enabled: false, kick: true, death: true, lowHp: true, hp: 6, failAfter: 3 },   // Discord alerts (needs the Discord bot); hp = health points
  emergency: { enabled: false, hp: 4, action: 'disconnect', command: '' },   // health <= hp: disconnect (no auto-reconnect) or send a command
  invMgr: { enabled: false, items: '' },   // items = names that are dropped automatically (not touched: Auto-Sell items, Auto-Eat food)
  move: { enabled: false, intervalSec: 60, jump: true, wiggle: 'look', duringAfk: false },   // anti-AFK-kick: jump and/or wiggle every intervalSec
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
const DEFAULTS = {
  web: { host: '0.0.0.0', port: 8080, lanOnly: true, allowInsecureHttp: false, passHash: '' },
  lang: 'en',                           // UI/log language: en | de
  discord: { enabled: false, token: '', userId: '', live: false },   // private-message bot (token never leaves the server)
  security: { loginLog: true, totp: { enabled: false, secret: '' } },   // optional 2FA (TOTP) + login log
  ops: { health: true, selfTest: true, ramLimit: { enabled: false, mb: 160, restart: true } }   // health page, post-update self-test, soft RAM limit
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
function normEdition(n) {   // Bedrock: nur Login, Chat/Befehle, Anti-AFK; Java-Paketfunktionen aus, Proxy (TCP) nicht möglich (UDP)
  n.edition = n.edition === 'bedrock' ? 'bedrock' : 'java';
  if (n.edition !== 'bedrock') return;
  if (n.server.port === 25565) n.server.port = 19132;
  n.proxy.type = 'none';
  for (const k of ['autoEat', 'autoClick', 'autoSell', 'invMgr']) n[k].enabled = false;
}
const clampNum = (v, d, min, max) => { v = Number(v); if (!Number.isFinite(v)) v = d; return Math.min(max, Math.max(min, v)); };
const clampInt = (v, d, min, max) => Math.round(clampNum(v, d, min, max));

let raw = {};
try { raw = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8')); } catch { /* erster Start */ }
const cfg = merge(DEFAULTS, raw);   // global: web, lang, accounts[]
const GCFG = cfg;
setLang(cfg.lang);
const accId = (v, used) => { v = String(v || '').toLowerCase(); if (/^[a-z0-9]{1,12}$/.test(v) && !used.has(v)) return v; let n; do { n = crypto.randomBytes(4).toString('hex'); } while (used.has(n)); return n; };
{   // Migration: Einzel-Account-Konfiguration (bis 3.4) -> accounts[]
  const legacy = { id: 'main' };
  for (const k of ['server', 'account', 'autoAfk', 'autoConnect', 'reconnect', 'afk', 'autoEat', 'shards', 'move']) if (k in raw) legacy[k] = raw[k];
  const list = Array.isArray(raw.accounts) && raw.accounts.length ? raw.accounts : [legacy];
  const used = new Set();
  cfg.accounts = [];
  for (const a of list.slice(0, MAX_ACCOUNTS)) {
    const m = merge(ACC_DEFAULTS, isObj(a) ? a : {});
    m.id = accId(m.id, used); used.add(m.id);
    m.name = String(m.name || '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 40);
    if (m.shards.pattern === '[Ss]hards?\\D{0,3}([\\d.,]+\\s?[kmbKMB]?)|([\\d.,]+\\s?[kmbKMB]?)\\s?[Ss]hards?') m.shards.pattern = ACC_DEFAULTS.shards.pattern;   // alter Standard -> neuer
    normEdition(m);
    cfg.accounts.push(m);
  }
}

const SEC_PFX = 'enc1:';   // Geheimnisse in config.json: AES-256-GCM mit data/auth.key (gleiche Schicht wie der Microsoft-Login)
const sealStr = (v, n) => (v ? SEC_PFX + sealBuf(Buffer.from(String(v), 'utf8'), n).toString('base64') : '');
const openStr = (v, n) => { v = String(v || ''); if (!v.startsWith(SEC_PFX)) return v; try { return openBuf(Buffer.from(v.slice(SEC_PFX.length), 'base64'), n).toString('utf8'); } catch { return ''; } };
cfg.discord.token = openStr(cfg.discord.token, 'discord-token');
cfg.security.totp.secret = openStr(cfg.security.totp.secret, 'totp-secret');
for (const a of cfg.accounts) a.proxy.password = openStr(a.proxy.password, 'proxy-' + a.id);
function saveCfg() {
  const o = JSON.parse(JSON.stringify(cfg));
  o.discord.token = sealStr(cfg.discord.token, 'discord-token');
  o.security.totp.secret = sealStr(cfg.security.totp.secret, 'totp-secret');
  for (const a of o.accounts) a.proxy.password = sealStr(a.proxy.password, 'proxy-' + a.id);
  const tmp = CONFIG_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(o, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, CONFIG_FILE);
}
if ((raw.discord && raw.discord.token && !String(raw.discord.token).startsWith(SEC_PFX)) ||
    (Array.isArray(raw.accounts) && raw.accounts.some(a => a && a.proxy && a.proxy.password && !String(a.proxy.password).startsWith(SEC_PFX)))) saveCfg();   // Klartext migrieren
const publicAccountConfig = a => {
  const c = JSON.parse(JSON.stringify(a));
  c.proxy.passwordSet = !!c.proxy.password; c.proxy.password = '';   // Passwort verlässt den Server nie
  c.web = { lanOnly: cfg.web.lanOnly }; c.lang = cfg.lang;
  return c;
};

const cleanTexts = s => String(s || '').replace(/[\u0000-\u001f\u007f]/g, ' ').slice(0, 300);

/* ====================== Proxy (SOCKS5 / HTTP CONNECT) ======================
 * Nur für die Spielverbindung. Reine Node-Bibliotheken (kein neues Paket). Der Host-Name wird vom Proxy aufgelöst. */
async function socks5(sock, take, px, host, port) {
  const auth = !!(px.username || px.password);
  sock.write(Buffer.from(auth ? [5, 2, 0, 2] : [5, 1, 0]));
  const m = await take(2);
  if (m[0] !== 5) throw new Error('SOCKS: bad reply');
  if (m[1] === 2) {
    const u = Buffer.from(px.username), p = Buffer.from(px.password);
    if (u.length > 255 || p.length > 255) throw new Error('SOCKS: login too long');
    sock.write(Buffer.concat([Buffer.from([1, u.length]), u, Buffer.from([p.length]), p]));
    if ((await take(2))[1] !== 0) throw new Error('SOCKS: login failed');
  } else if (m[1] !== 0) throw new Error('SOCKS: no acceptable login method');
  const h = Buffer.from(host);
  sock.write(Buffer.concat([Buffer.from([5, 1, 0, 3, h.length]), h, Buffer.from([port >> 8, port & 255])]));
  const r = await take(4);
  if (r[1] !== 0) throw new Error('SOCKS: connect failed (code ' + r[1] + ')');
  await take(r[3] === 1 ? 6 : r[3] === 4 ? 18 : (await take(1))[0] + 2);
}
async function httpConnect(sock, take, px, host, port) {
  let req = `CONNECT ${host}:${port} HTTP/1.1\r\nHost: ${host}:${port}\r\n`;
  if (px.username || px.password) req += 'Proxy-Authorization: Basic ' + Buffer.from(px.username + ':' + px.password).toString('base64') + '\r\n';
  sock.write(req + '\r\n');
  let head = '';
  while (!head.endsWith('\r\n\r\n')) { head += String.fromCharCode((await take(1))[0]); if (head.length > 8192) throw new Error('HTTP proxy: bad reply'); }
  const m = /^HTTP\/1\.[01] (\d{3})/.exec(head);
  if (!m || m[1] !== '200') throw new Error('HTTP proxy: ' + (m ? m[1] : 'bad reply'));
}
function proxyConnect(px, host, port) {
  return new Promise((resolve, reject) => {
    const sock = net.connect({ host: px.host, port: px.port });
    let done = false;
    const fail = e => { if (done) return; done = true; clearTimeout(tm); sock.destroy(); reject(e instanceof Error ? e : new Error(String(e))); };
    const tm = setTimeout(() => fail(new Error('Proxy timeout')), 15000);
    sock.on('error', fail);
    sock.on('close', () => fail(new Error('Proxy closed')));
    const take = n => new Promise(res => {          // liest genau n Bytes, ohne mehr zu verbrauchen
      const tryRead = () => { const d = sock.read(n); if (d) { sock.removeListener('readable', tryRead); res(d); } };
      sock.on('readable', tryRead); tryRead();
    });
    sock.once('connect', () => {
      (px.type === 'http' ? httpConnect : socks5)(sock, take, px, host, port).then(() => { if (done) return; done = true; clearTimeout(tm); resolve(sock); }, fail);
    });
  });
}

/* ====================== Log & Live-Verteilung (SSE) ====================== */
const LOG_MAX = 400;
const clients = new Set();
const INST = new Map();                 // Account-ID -> Instanz (createAccount)
const sleep = ms => new Promise(r => setTimeout(r, ms));

function emitAll(ev, data) {
  if (!clients.size) return;
  const msg = `event: ${ev}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const r of clients) r.write(msg);
}
function log(type, text) {              // globale Meldungen (Anmeldung, Updates, Passwort ...) erscheinen in allen Account-Konsolen
  let first = true;
  for (const i of INST.values()) { i.log(type, text, !first); first = false; }
  if (first && type !== 'chat') console.log(`[${type}] ${text}`);
}
const getInst = id => INST.get(String(id || '')) || INST.values().next().value;
function initPayload() {
  const accs = {};
  for (const [id, i] of INST) accs[id] = { name: i.cfg.name, logs: i.logs, status: i.status(), config: i.publicConfig(), shards: i.shardsView() };
  return { order: [...INST.keys()], accs, discord: discordView(), ops: opsView() };
}

/* ====================== Account-Instanz ======================
 * Jeder Account hat seinen eigenen Zustand, Log, Verbindung, Auto-AFK/Eat/Move/Shards und (optional) Proxy.
 * "cfg" ist hier die Konfiguration DIESES Accounts; die globale Konfiguration heißt GCFG. */
function createAccount(acc) {
const cfg = acc, id = acc.id;
const logs = [];
const timersAll = [];
const authDir = id === 'main' ? AUTH_DIR : path.join(AUTH_DIR, id);
fs.mkdirSync(authDir, { recursive: true, mode: 0o700 });
hardenAuth(authDir);
let authEncAt = 0, authEncV = 'none';
const authEncState = () => { if (Date.now() - authEncAt > 60000) { authEncAt = Date.now(); authEncV = authState(authDir, id === 'main'); } return authEncV; };
const emit = (ev, data) => emitAll(ev, { acc: id, data });
function log(type, text, quiet) {
  const e = { t: Date.now(), type, text: String(text) };
  logs.push(e);
  if (logs.length > LOG_MAX) logs.shift();
  emit('log', e);
  if (type === 'chat' && !quiet) discordLive(id, e.text);
  if (type !== 'chat' && !quiet) console.log(`[${id}:${type}] ${e.text}`);
}
let pushTimer = null;
function pushStatus() {
  if (!clients.size || pushTimer) return;
  pushTimer = setTimeout(() => { pushTimer = null; emit('status', status()); }, 200);
}
const publicConfig = () => publicAccountConfig(acc);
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
Object.assign(S, { pos: null, health: null, food: null, dim: null, eat: newEat(), shard: newShard(), move: newMove(), sell: newSell(), click: newClick() });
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
    autoEat: cfg.autoEat?.enabled,
    autoSell: cfg.autoSell?.enabled,
    sell: { busy: !!S.sell?.busy },
    invMgr: cfg.invMgr?.enabled,
    autoClick: cfg.autoClick?.enabled,
    click: { busy: !!S.click?.busy },
    inv: { busy: !!S.sell?.dropping },
    move: { on: cfg.move?.enabled, busy: !!S.move?.busy },
    eat: { busy: !!S.eat?.busy, menu: S.eat?.menu },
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
    tempC: cpuTemp(),
    authEnc: authEncState(),
    proxy: cfg.proxy.type !== 'none' && cfg.proxy.host ? `${cfg.proxy.type} ${cfg.proxy.host}:${cfg.proxy.port}` : ''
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
  S.eat = newEat(); S.shard = newShard(); S.move = newMove(); S.sell = newSell(); S.click = newClick();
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

/* ---- Discord-Alarme + Notfall-Regel (nur index.js; nutzt die vorhandene Discord-Bridge) ---- */
const alertT = {};
function alertDc(kind, msg, force) {
  const A = cfg.alerts;
  if (!force && !(A.enabled && A[kind])) return;
  const now = Date.now();
  if (now - (alertT[kind] || 0) < 60000) return;   // höchstens 1 Alarm je Art und Minute
  alertT[kind] = now;
  discordSend('⚠ ' + (INST.size > 1 ? `[${cfg.name || id}] ` : '') + msg);
}
let hpLow = false, wasDead = false;
function healthWatch(hp) {
  if (!Number.isFinite(hp)) return;
  const A = cfg.alerts, E = cfg.emergency;
  if (hp <= 0) { if (!wasDead) { wasDead = true; alertDc('death', L('Died.', 'Gestorben.')); } return; }
  wasDead = false;
  if (hp <= A.hp) alertDc('lowHp', L(`Low health: ${hp} / 20.`, `Niedrige Lebenspunkte: ${hp} / 20.`));
  if (!E.enabled) { hpLow = false; return; }
  if (hp <= E.hp) { if (!hpLow) { hpLow = true; emergencyAct(hp); } }
  else if (hp > E.hp + 4) hpLow = false;   // Hysterese: erst bei deutlicher Erholung wieder scharf
}
function emergencyAct(hp) {
  const E = cfg.emergency, cmd = E.action === 'command' && E.command && S.bot && S.state === 'online';
  log('warn', L(`Emergency rule: health ${hp} ≤ ${E.hp} → ${cmd ? 'command sent' : 'disconnecting'}.`, `Notfall-Regel: Leben ${hp} ≤ ${E.hp} → ${cmd ? 'Befehl gesendet' : 'Trennen'}.`));
  alertDc('emergency', L(`Emergency rule triggered at health ${hp}: ${cmd ? 'command sent' : 'disconnected (no auto-reconnect)'}.`, `Notfall-Regel bei ${hp} Leben: ${cmd ? 'Befehl gesendet' : 'getrennt (kein Auto-Reconnect)'}.`), true);
  if (cmd) { try { sendRaw(S.bot, E.command); } catch { /* ignorieren */ } }
  else {
    cfg.autoConnect = false; saveCfg();   // wie der Stopp-Knopf: kein Wiederverbinden nach einem Neustart des Dienstes
    if (cfg.autoAfk) setAutoAfk(false);
    disconnect();
  }
}

function scheduleReconnect() {
  if (S.manualStop) return;
  const info = S.endInfo;
  if (/\bban(ned)?\b|gebannt|gesperrt/i.test(info)) {
    S.manualStop = true;
    log('err', t('banned'));
    alertDc('kick', L('Banned – automatic reconnecting stopped.', 'Gebannt – automatisches Wiederverbinden gestoppt.'));
    setState('offline');
    return;
  }
  S.attempt++;
  if (S.attempt === cfg.alerts.failAfter) alertDc('kick', L(`${S.attempt} failed connection attempts in a row.`, `${S.attempt} Verbindungsversuche in Folge fehlgeschlagen.`));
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
  if (!isPlayer && S.shard.waitUntil > Date.now()) shardText(text);
  if (!isPlayer && SS.waitUntil > Date.now()) statText(text);
  if (!cfg.autoAfk || isPlayer) return;           // Spielerchat wird nie ausgewertet
  const A = S.afk;
  if (A.phase === 'entering') {
    if (hasAny(text, cfg.afk.confirmText)) { A.confirmed = true; log('sys', t('afkConfirmed')); }
  } else if (A.phase === 'active') {
    if (hasAny(text, cfg.afk.lostText)) afkLost(t('chatMsg') + text.slice(0, 80));
  }
}

function onMsaCode(d) {
    clearTimeout(S.timers.connect);
    let url = 'https://www.microsoft.com/link';
    try {
      const u = new URL(String(d.verification_uri));
      if (u.protocol === 'https:' && /(^|\.)(microsoft\.com|live\.com|microsoftonline\.com|aka\.ms)$/.test(u.hostname)) url = u.href; else log('warn', t('msaBadUrl'));
    } catch { log('warn', t('msaBadUrl')); }
    const code = /^[A-Za-z0-9]{4,16}$/.test(String(d.user_code)) ? String(d.user_code) : '';
    if (!code) return log('err', t('msaBadUrl'));
    S.msa = { code, url };
    log('warn', t('msaNeeded', { u: url, c: code }), true);   // quiet: der Code landet nicht im System-Journal
    pushStatus();
}

function authDone(c) {
  if (S.bot !== c || S.state !== 'connecting') return;
  S.msa = null;
  hardenAuth(authDir);
  if (authStat.reads + authStat.writes > 0) { try { sealAuthAll(); } catch (e) { log('warn', String(e && e.message).slice(0, 80)); } authEncAt = 0; }   // erst wenn die Bibliothek nachweislich über die Schutzschicht läuft
  clearTimeout(S.timers.connect);
  S.timers.connect = setTimeout(() => {
    if (S.bot === c && S.state === 'connecting') hardEnd(c, t('connTimeout'));
  }, 60000);
  pushStatus();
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
    const low = s => String(s || '').toLowerCase();
  if ([...INST.values()].some(i => i.cfg.edition !== cfg.edition && i.S.state !== 'offline' &&
      low(i.cfg.account.username) === low(account.username) && low(i.cfg.server.host) === low(server.host))) {
    log('warn', 'Java + Bedrock: same e-mail on the same server / gleiche E-Mail auf demselben Server. Kick possible / Rauswurf möglich.');
  }if (cfg.edition === 'bedrock') return connectBedrock();

  const opts = {
    host: tHost,
    port: tPort,
    username: account.username,
    auth: account.auth,
    profilesFolder: authDir,          // Microsoft-Token wird hier gespeichert → kein erneutes Anmelden
    hideErrors: true,
    checkTimeoutInterval: 60 * 1000,
    onMsaCode
  };
  if (how.version) opts.version = how.version;
  else if (server.version) opts.version = server.version;
  const px = cfg.proxy;
  if (px.type !== 'none' && px.host) {                 // Spielverbindung über Proxy (Microsoft-Anmeldung läuft direkt)
    if (!opts.version) log('warn', t('proxyVer'));
    opts.connect = client => {
      proxyConnect(px, tHost, tPort).then(sock => {
        if (S.bot !== client) return sock.destroy();
        client.setSocket(sock); client.emit('connect');
      }, e => {
        log('err', t('proxyFail', { e: String(e && e.message).slice(0, 100) }));
        S.endInfo += ' proxy ' + (e && e.message);
        client.emit('error', e);
      });
    };
  }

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
  c.on('transfer', async p => {
    if (S.bot !== c) return;
    const host = String((p && p.host) || ''), port = Number(p && p.port);
    if (!/^[A-Za-z0-9._-]{1,253}$/.test(host) || !(port > 0 && port < 65536)) return log('warn', t('badTransfer'));
    if (net.isIP(host) && isLanClient(host)) return log('warn', t('privTransfer'));
    if (!net.isIP(host) && !(cfg.proxy.type !== 'none' && cfg.proxy.host)) {   // Name zeigt auf Heimnetz/localhost? (mit Proxy löst dieser auf)
      try { if ((await dns.promises.lookup(host, { all: true })).some(x => isLanClient(x.address))) return log('warn', t('privTransfer')); }
      catch { return log('warn', t('badTransfer')); }
      if (S.bot !== c) return;
    }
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
    eatPacket(c, meta.name, d);
    sellPacket(c, meta.name, d);
    if (meta.name === 'login') setTimeout(() => applyView(c), 700);   // nach den eigenen Einstellungen der Bibliothek
    shardPacket(meta.name, d);
    switch (meta.name) {
      case 'tab_complete': case 'command_suggestions': return gotComplete(d);
      case 'login': return enterWorld(c, d, 'login');
      case 'respawn': return enterWorld(c, d, 'respawn');
      case 'update_health': S.health = d.health; S.food = d.food; healthWatch(d.health); return pushStatus();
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
    alertDc('kick', L('Kicked: ', 'Gekickt: ') + txt);
  };
  // Microsoft-Anmeldung fertig -> Hinweis ausblenden und Timeout für den eigentlichen Verbindungsaufbau neu starten
  c.once('session', () => authDone(c));
  c.once('connect', () => authDone(c));
  c.on('kick_disconnect', onKick);
  c.on('disconnect', onKick);
  c.on('error', e => {
    S.endInfo += ' ' + (e && e.message);
    log('err', t('errLog', { m: e && e.message }));
    if (S.state === 'connecting' && S.msa) {          // Anmeldung gescheitert/abgelaufen: nicht dauernd neue Codes anfordern
      S.manualStop = true;
      log('warn', t('msaStop'));
      setTimeout(() => { if (S.bot === c) hardEnd(c, t('connError')); }, 2000);
    } else if (S.state === 'connecting') {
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

/* ====================== Bedrock-Adapter ======================
 * Gleicher Vertrag wie der Java-Client in S.bot: chat(text), end(), username, version (+ edition). Nur Login, Text/Befehle,
 * Position/Leben und ein Anti-AFK-Schlag; Welt-/Chunk-/Entity-Pakete werden nie ausgewertet (Sichtweite fest klein). */
function brChat(c, text) {
  const rc = c.raw;
  if (text.startsWith('/')) return rc.queue('command_request', { command: text, origin: { type: 'player', uuid: '00000000-0000-0000-0000-000000000000', request_id: '', player_entity_id: 0n }, internal: false, version: 'latest' });
  rc.queue('text', { type: 'chat', needs_translation: false, source_name: c.username, xuid: '', platform_chat_id: '', filtered_message: '', message: text });
}
async function brMove(c) {   // Armschwung als Aktivität (best effort; reale Bewegungseingabe wird bewusst nicht simuliert)
  c.raw.queue('animate', { action_id: 'swing_arm', runtime_entity_id: c.rid, data: 0, has_swing_source: false });
}
// Unlesbares Paket (z. B. NBT „Invalid tag“): nur dieses überspringen, nicht die Verbindung beenden.
function brSkipUnreadable(des) {
  const parse = des.parsePacketBuffer, seen = new Set();
  des.parsePacketBuffer = buf => {
    try { return parse.call(des, buf); }
    catch (e) {
      e.partialReadError = true;   // wird vom error-Handler ignoriert
      const id = (buf[0] < 128 ? buf[0] : (buf[0] & 127) | (buf[1] << 7)) & 0x3ff;
      if (!seen.has(id)) { seen.add(id); log('warn', L(`Bedrock packet ${id} unreadable – skipped: `, `Bedrock-Paket ${id} unlesbar – übersprungen: `) + String(e.message).slice(0, 80)); }
      throw e;
    }
  };
}
// Tot: nach 3 s wiederbeleben (wie der Knopf im Spiel). Höchstens 3 Versuche pro Tod.
function brRespawn(c) {
  if (c.respawnTimer || c.respawns >= 3) return;
  c.respawnTimer = setTimeout(() => {
    c.respawnTimer = null;
    if (S.bot !== c || S.health > 0) return;
    c.respawns++;
    log('warn', L('Character is dead – requesting respawn.', 'Figur ist tot – Wiederbelebung angefordert.'));
    try { c.raw.queue('respawn', { position: { x: 0, y: 0, z: 0 }, state: 2, runtime_entity_id: c.rid }); } catch (e) { log('warn', t('pktErr', { n: 'respawn', m: String(e && e.message).slice(0, 100) })); }
    brRespawn(c);
  }, 3000);
}
function connectBedrock() {
  const { server, account } = cfg;
  const stop = (en, de) => { S.manualStop = true; log('err', L(en, de)); setState('offline'); };
  if (Number(process.versions.node.split('.')[0]) < 24 || !['x64', 'arm64'].includes(process.arch)) return stop('Bedrock needs Node 24+ on a 64-bit system.', 'Bedrock braucht Node 24+ und ein 64-Bit-System.');
  if (account.auth === 'offline') return stop('Bedrock needs a Microsoft account.', 'Bedrock braucht ein Microsoft-Konto.');
  let B;
  try { B = bedrockLib(); } catch (e) {
    S.manualStop = true;
    log('err', L('Bedrock library missing – run the installer again.', 'Bedrock-Bibliothek fehlt – Installer erneut ausführen.') + ' ' + String(e && e.message).slice(0, 80));
    return setState('offline');
  }
  const ver = server.version || B.O.CURRENT_VERSION;
  if (!B.O.Versions[ver]) {
    S.manualStop = true;
    log('err', L(`Bedrock version ${ver} not supported.`, `Bedrock-Version ${ver} nicht unterstützt.`));
    return setState('offline');
  }
  if (!server.version) log('warn', L(`No version set – using ${ver} (no auto-detect on the Pi).`, `Keine Version gesetzt – verwende ${ver} (keine Erkennung auf dem Pi).`));
  let rc;
  try {
    rc = new B.Client({ host: server.host, port: server.port, followPort: false, username: account.username, offline: false,
      profilesFolder: authDir, onMsaCode, version: ver, transport: 'nethernet', nethernet: { networkId: 1n }, skipPing: true, connectTimeout: 40000, delayedInit: true });
  } catch (e) {
    log('err', t('startFail', { m: e.message })); S.endInfo += ' ' + e.message;
    setState('offline'); return scheduleReconnect();
  }
  let lastRx = Date.now(), done = false;
  const c = { edition: 'bedrock', raw: rc, rid: null, respawns: 0, respawnTimer: null, username: account.username, version: ver,
    chat: text => brChat(c, text),
    write() { throw new Error('java-only'); },
    end() { try { rc.disconnect('Client leaving'); } catch { try { rc.close(); } catch { /* ignorieren */ } } } };
  S.bot = c;
  S.timers.connect = setTimeout(() => { if (S.bot === c && S.state === 'connecting') hardEnd(c, t('connTimeout')); }, 60000);
  const wd = setInterval(() => {   // Wächter: Worker/Verbindung still gestorben => beenden und neu verbinden
    if (S.bot !== c) return clearInterval(wd);
    if (S.state === 'online' && Date.now() - lastRx > 90000) hardEnd(c, t('connTimeout'));
  }, 15000);
  const br = fn => (...a) => { if (S.bot !== c) return; try { fn(...a); } catch (e) { log('warn', t('pktErr', { n: 'bedrock', m: String(e && e.message).slice(0, 100) })); } };
  const mine = id => c.rid !== null && id !== undefined && BigInt(id) === BigInt(c.rid);
  const finish = why => {
    if (done) return; done = true; clearInterval(wd);
    try { rc.removeAllListeners(); rc.on('error', () => {}); rc.close(); } catch { /* ignorieren */ }
    if (S.bot !== c) return;
    S.endInfo += ' ' + (why || '');
    log('warn', t('ended', { r: why || t('unknown') }));
    endCleanup(); scheduleReconnect();
  };
  rc.once('session', br(() => authDone(c)));
  rc.on('packet', () => { lastRx = Date.now(); });
  rc.on('connect_allowed', br(() => {   // Handshake wie bedrock-protocol/createClient (dort nicht einzeln nutzbar)
    brSkipUnreadable(rc.deserializer);
    rc.connect();
    rc.on('network_stack_latency', br(p => { if (p.needs_response) rc.queue('network_stack_latency', { timestamp: p.timestamp, needs_response: false }); }));
    rc.once('resource_packs_info', br(() => {
      const ack = br(() => rc.write('resource_pack_client_response', { response_status: 'completed', response_status_name: 'resourcepackstackfinished', resourcepackids: [] }));
      ack(); rc.once('resource_pack_stack', ack);
      rc.queue('client_cache_status', { enabled: false });
      setTimeout(br(() => rc.queue('request_chunk_radius', { chunk_radius: Math.min(cfg.viewDistance, 4) })), 500);   // kleine Sichtweite = wenig Last
    }));
    if (rc.versionLessThanOrEqualTo('1.20.80')) {   // Tick-Sync-Keepalive nur für alte Protokolle
      let tick = 0n;
      rc.queue('tick_sync', { request_time: BigInt(Date.now()), response_time: 0n });
      rc.once('spawn', br(() => {
        const k = setInterval(() => { if (S.bot !== c) return clearInterval(k); try { rc.queue('tick_sync', { request_time: tick, response_time: 0n }); tick += 10n; } catch { /* ignorieren */ } }, 500);
        rc.on('tick_sync', br(p => { tick = p.response_time; }));
      }));
    }
  }));
  rc.on('start_game', br(p => {
    c.rid = p.runtime_entity_id;
    const q = p.player_position;
    if (q) S.pos = { x: q.x, y: q.y, z: q.z };
    S.dim = String(p.dimension);
  }));
  rc.on('spawn', br(() => { const keep = S.pos; enterWorld(c, { dimension: S.dim }, 'login'); if (!S.pos) S.pos = keep; pushStatus(); }));
  rc.on('available_commands', br(p => { c.cmds = (p.command_data || []).map(x => String(x.name || '')).filter(Boolean).slice(0, 2000); }));
  rc.on('change_dimension', br(p => { S.dim = String(p.dimension); if (p.position) S.pos = { x: p.position.x, y: p.position.y, z: p.position.z }; pushStatus(); }));
  rc.on('move_player', br(p => { if (mine(p.runtime_id) && p.position) { S.pos = { x: p.position.x, y: p.position.y, z: p.position.z }; pushStatus(); } }));
  rc.on('update_attributes', br(p => {
    if (!mine(p.runtime_entity_id)) return;
    for (const a of p.attributes || []) {
      if (a.name === 'minecraft:health') { S.health = a.current; healthWatch(a.current); if (a.current <= 0) brRespawn(c); else c.respawns = 0; }
      else if (a.name === 'minecraft:player.hunger') S.food = a.current;
    }
    pushStatus();
  }));
  rc.on('set_score', br(p => {   // Sidebar (Bedrock): der Zeilentext steht in custom_name
    if (!cfg.shards.enabled || cfg.shards.source !== 'scoreboard') return;
    for (const e of (p.entries || []).slice(0, 100)) if (e.custom_name) shardLine(clean(String(e.custom_name)));
  }));
  rc.on('text', br(p => {
    const k = String(p.type), body = String(p.message || '') + (Array.isArray(p.parameters) && p.parameters.length ? ' ' + p.parameters.join(' ') : '');
    if (['popup', 'tip', 'jukebox_popup'].includes(k)) return onText(body, true, false);
    const who = ['chat', 'whisper', 'announcement'].includes(k) && p.source_name;
    onText(who ? `<${p.source_name}> ${p.message}` : body, false, !!who);
  }));
  rc.on('disconnect', br(p => {
    const txt = clip(clean(String((p && (p.message || p.reason)) || '')));
    S.lastKick = txt; S.endInfo = (S.endInfo + ' ' + txt).slice(-2000);
    log('err', t('kicked', { t: txt }));
    alertDc('kick', L('Kicked: ', 'Gekickt: ') + txt);
  }));
  rc.on('error', br(e => {
    if (e && (e.name === 'PartialReadError' || e.partialReadError)) return;   // unbekanntes Paketformat: Verbindung bleibt offen
    S.endInfo += ' ' + (e && e.message);
    log('err', t('errLog', { m: e && e.message }));
    if (S.state === 'connecting' && S.msa) { S.manualStop = true; log('warn', t('msaStop')); }
    setTimeout(() => finish(String(e && e.message)), 2000);
  }));
  rc.on('close', () => finish('closed'));
  const readPacket = rc.readPacket;
  rc.readPacket = p => { if (!done) readPacket.call(rc, p); };   // nach dem Ende nichts mehr verarbeiten
  brTarget = brHttp(server, id => {
    S.manualStop = true;
    log('err', L(`Server key of ${id} has CHANGED – not connecting.`, `Server-Schlüssel von ${id} hat sich GEÄNDERT – keine Verbindung.`));
  });
  rc.init();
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

/* Tab-Vervollständigung wie im Spiel: Java = tab_complete-Paket des Servers, Bedrock = Befehlsliste (available_commands) */
const CMPL = { id: 0, pend: null, last: 0 };
const cmplClean = x => String(x).replace(/[\u0000-\u001f\u007f]/g, ' ').slice(0, 256);
function complete(text) {
  const c = S.bot;
  text = String(text || '').replace(/[\r\n]+/g, ' ').slice(0, 256);
  if (!c || S.state !== 'online' || !text.startsWith('/')) return Promise.resolve([]);
  if (c.edition === 'bedrock') {
    const head = text.slice(1).toLowerCase();
    if (/\s/.test(head)) return Promise.resolve([]);
    return Promise.resolve((c.cmds || []).filter(n => n.toLowerCase().startsWith(head)).sort().slice(0, 40).map(n => '/' + n));
  }
  const now = Date.now();
  if (now - CMPL.last < 80) return Promise.resolve([]);
  CMPL.last = now;
  if (CMPL.pend) CMPL.pend.done([]);
  return new Promise(resolve => {
    const id = CMPL.id = (CMPL.id + 1) % 1000000;
    const p = CMPL.pend = { id, text, done: l => { clearTimeout(p.tm); if (CMPL.pend === p) CMPL.pend = null; resolve(l); } };
    p.tm = setTimeout(() => p.done([]), 1500);
    const shapes = c.protocolVersion >= 393 ? [{ transactionId: id, text }] : [{ text, assumeCommand: false, lookedAtBlock: undefined }, { text, block: undefined }, { text }];
    for (const sh of shapes) { try { return c.write('tab_complete', sh); } catch { /* nächste Form */ } }
    p.done([]);
  });
}
function gotComplete(d) {
  const p = CMPL.pend; if (!p || !d) return;
  if (d.transactionId !== undefined && Number(d.transactionId) !== p.id) return;
  const m = (Array.isArray(d.matches) ? d.matches : []).slice(0, 40).map(x => typeof x === 'string' ? x : x && x.match).filter(x => typeof x === 'string' && x);
  const base = d.start !== undefined && d.length !== undefined ? p.text.slice(0, Number(d.start)) : p.text.slice(0, p.text.search(/\S*$/));
  p.done([...new Set(m.map(x => cmplClean(base + x)))]);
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

/* ====================== Auto-Eat ======================
 * Reines Protokoll: Die Hotbar wird aus window_items/set_slot mitgelesen. Bei Hunger/Leben unter dem Grenzwert:
 * erlaubtes Essen wählen -> Hotbar-Slot wechseln -> use_item -> warten bis der Hunger steigt -> Slot zurück.
 * Pausiert, solange der Server ein Fenster (Menü/Truhe) offen hält. Es werden keine Bewegungspakete gesendet. */
function newEat() { return { hot: Array(9).fill(null), held: 0, menu: false, busy: false, serverSet: false, token: 0, nextAt: 0, noFoodAt: 0, seq: 0, md: null, look: { yaw: 0, pitch: 0 } }; }
function foodList(s) {
  const out = [];
  for (let x of String(s || '').split(',')) {
    x = x.trim().toLowerCase().replace(/^minecraft:/, '');
    if (/^[a-z0-9_]{1,40}$/.test(x) && !out.includes(x)) out.push(x);
  }
  return out.slice(0, 40);
}
function itemName(c, it) {
  if (!it || typeof it !== 'object') return null;
  const n = it.itemCount !== undefined ? it.itemCount : it.count;
  if (it.present === false || !(n >= 1)) return null;
  const id = it.itemId !== undefined ? it.itemId : it.blockId;
  if (!Number.isInteger(id) || id < 0) return null;
  try {
    const reg = c.registry && c.registry.items ? c.registry : (S.eat.md = S.eat.md || require('minecraft-data')(c.version));
    const x = reg.items[id];
    return x ? x.name : null;
  } catch { return null; }
}
function eatPacket(c, name, d) {
  const e = S.eat;
  switch (name) {
    case 'login': e.menu = false; e.held = 0; e.hot.fill(null); break;
    case 'respawn': e.menu = false; break;
    case 'window_items': if (d.windowId === 0 && Array.isArray(d.items)) for (let i = 0; i < 9; i++) e.hot[i] = itemName(c, d.items[36 + i]); break;
    case 'set_slot': if (d.windowId === 0 && Number.isInteger(d.slot) && d.slot >= 36 && d.slot <= 44) e.hot[d.slot - 36] = itemName(c, d.item); break;
    case 'held_item_slot': if (Number.isInteger(d.slot)) { e.held = d.slot; if (e.busy) e.serverSet = true; } break;
    case 'open_window': case 'open_horse_window': e.menu = true; break;
    case 'close_window': e.menu = false; break;
    case 'position': case 'player_position': case 'sync_player_position': if (typeof d.yaw === 'number' && typeof d.pitch === 'number') e.look = { yaw: d.yaw, pitch: d.pitch }; break;
    case 'update_health': setImmediate(eatTick); break;
  }
}
function useItem(c) {
  const e = S.eat, { yaw, pitch } = e.look;
  try { c.write('use_item', { hand: 0, sequence: ++e.seq, rotation: { x: yaw, y: pitch }, yaw, pitch }); }
  catch { c.write('use_item', { hand: 0 }); }
}
function eatTick() {
  const c = S.bot, E = cfg.autoEat, e = S.eat, now = Date.now();
  if (!c || !E.enabled || e.busy || e.menu || S.move.busy || S.state !== 'online' || S.food == null || S.health == null || S.food >= 20 || now < e.nextAt) return;
  const emergency = E.minHealth > 0 && S.health > 0 && S.health <= E.minHealth;
  if (!emergency && S.food > E.hunger * 2) return;
  if (!emergency && cfg.autoAfk && ['waiting', 'lobby', 'entering'].includes(S.afk.phase)) return;
  let slot = -1;
  for (const n of foodList(E.items)) {                       // Reihenfolge der Liste = Priorität
    const i = e.hot[e.held] === n ? e.held : e.hot.indexOf(n);
    if (i >= 0) { slot = i; break; }
  }
  if (slot < 0) {
    e.nextAt = now + 5000;
    if (now - e.noFoodAt > 60000) { e.noFoodAt = now; log('warn', t('eatNoFood')); }
    return;
  }
  eat(c, slot).catch(x => log('warn', t('eatFail', { e: String(x && x.message).slice(0, 80) })));
}
async function eat(c, slot) {
  const e = S.eat, token = ++e.token, orig = e.held, food0 = S.food;
  const alive = () => S.bot === c && S.state === 'online' && e.token === token && !e.menu;
  let ok = false;
  e.busy = true; e.serverSet = false; pushStatus();
  log('sys', t('eatStart', { n: e.hot[slot], f: food0, h: Math.round(S.health) }));
  try {
    if (slot !== orig) { c.write('held_item_slot', { slotId: slot }); e.held = slot; }
    await sleep(200);
    if (!alive()) return;
    useItem(c);
    for (let i = 0; i < 45 && alive(); i++) { await sleep(100); if (S.food > food0) { ok = true; break; } }
  } catch (x) {
    log('warn', t('eatFail', { e: String(x && x.message).slice(0, 80) }));
  } finally {
    if (S.bot === c && !e.serverSet && e.held !== orig) { try { c.write('held_item_slot', { slotId: orig }); } catch { /* ignorieren */ } e.held = orig; }   // zurück aufs ursprüngliche Item (bricht auch ein unfertiges Essen ab)
    e.busy = false; e.nextAt = Date.now() + (ok ? 600 : 5000); pushStatus();
    if (ok) log('sys', t('eatDone', { f: S.food }));
    else if (S.bot === c && !e.menu) log('warn', t('eatTimeout'));
  }
}
timersAll.push(setInterval(eatTick, 1000).unref());

/* ====================== Auto-Clicker ======================
 * left = Block vor dir abbauen (Start, Halten, Ende), right = Rechtsklick auf den Block, use = Item benutzen.
 * Zielblock = Block in Blickrichtung (Blick vom Server gemeldet) + offsetY. Pausiert bei Menü, Essen, Wackeln, Verkauf, Inventar-Manager. */
function newClick() { return { busy: false, nextAt: 0 }; }
function swing(c) { for (const f of [{ hand: 0 }, {}]) { try { return c.write('arm_animation', f); } catch { /* nächste Form */ } } }
function tryWrite(c, name, f) { try { return c.write(name, f); } catch { const { sequence, ...g } = f; return c.write(name, g); } }
function clickTarget() {
  const p = S.pos, { yaw, pitch } = S.eat.look;
  if (!p) return null;
  const ry = yaw * Math.PI / 180, rp = pitch * Math.PI / 180;
  const dx = -Math.sin(ry) * Math.cos(rp), dy = -Math.sin(rp), dz = Math.cos(ry) * Math.cos(rp);
  const ax = Math.abs(dx), ay = Math.abs(dy), az = Math.abs(dz), vert = ay >= ax && ay >= az, D = vert ? (dy < 0 ? 2.1 : 1) : 1;
  return {
    pos: { x: Math.floor(p.x + dx * D), y: Math.floor(p.y + 1.62 + dy * D) + cfg.autoClick.offsetY, z: Math.floor(p.z + dz * D) },
    face: vert ? (dy > 0 ? 0 : 1) : ax >= az ? (dx > 0 ? 4 : 5) : (dz > 0 ? 2 : 3)
  };
}
function clickTick() {
  const c = S.bot, k = S.click;
  if (!c || !cfg.autoClick.enabled || k.busy || S.eat.busy || S.eat.menu || S.move.busy || S.sell.busy || S.sell.dropping || S.state !== 'online' || !S.pos || Date.now() < k.nextAt) return;
  if (cfg.autoAfk && ['waiting', 'lobby', 'entering'].includes(S.afk.phase)) return;
  clickCycle(c).catch(x => { k.busy = false; k.nextAt = Date.now() + 5000; log('warn', t('clickFail', { e: String(x && x.message).slice(0, 80) })); });
}
async function clickCycle(c) {
  const K = cfg.autoClick, k = S.click, tg = clickTarget();
  if (!tg) return;
  const ok = () => S.bot === c && S.state === 'online' && K.enabled && !S.eat.menu && !S.eat.busy && !S.move.busy && !S.sell.busy && !S.sell.dropping;
  const dig = st => tryWrite(c, 'block_dig', { status: st, location: tg.pos, face: tg.face, sequence: ++S.eat.seq });
  let digging = false;
  k.busy = true; pushStatus();
  try {
    if (K.mode === 'left') {
      dig(0); digging = true; swing(c);
      for (const end = Date.now() + K.holdMs; Date.now() < end;) {
        await sleep(Math.min(250, Math.max(10, end - Date.now())));
        if (!ok()) return;
        swing(c);
      }
      dig(2); digging = false;
    } else if (K.mode === 'right') {
      tryWrite(c, 'block_place', { hand: 0, location: tg.pos, direction: tg.face, face: tg.face, cursorX: 0.5, cursorY: 0.5, cursorZ: 0.5, insideBlock: false, worldBorderHit: false, sequence: ++S.eat.seq });
      swing(c);
    } else useItem(c);
  } finally {
    if (digging && S.bot === c) { try { dig(1); } catch { /* ignorieren */ } }   // Abbau abbrechen
    k.busy = false; k.nextAt = Date.now() + K.intervalMs; pushStatus();
  }
}
timersAll.push(setInterval(clickTick, 100).unref());

/* ====================== Sichtweite (Chunks) ======================
 * Sendet die Client-Einstellungen mit der gewünschten Sichtweite. Der Server lädt höchstens so viele Chunks, wie sein eigener Wert erlaubt.
 * Die Simulationsdistanz (was Farmen wirklich tickt) legt allein der Server fest. */
function applyView(c) {
  if (!c || c.edition === 'bedrock' || S.bot !== c || S.state !== 'online') return;
  const n = cfg.viewDistance;
  const f = { locale: 'en_US', viewDistance: n, chatFlags: 0, chatColors: true, skinParts: 0x7f, displayedSkinParts: 0x7f, mainHand: 1,
    enableTextFiltering: false, enableServerListing: true, particleStatus: 0 };
  for (const name of ['settings', 'client_information']) {
    try { c.write(name, f); log('sys', t('viewSet', { n })); return; } catch { /* nächster Paketname je Version */ }
  }
  log('warn', t('viewFail'));
}

/* ====================== Auto-Sell ======================
 * Inventar aus window_items/set_slot (Fenster 0) mitgelesen. Sind >= minStacks erlaubte Stacks da: Befehl senden -> Verkaufsfenster abwarten
 * -> erlaubte Items per Shift-Klick hineinlegen -> grünes Item im Fenster anklicken -> Fenster schließen. Pausiert Essen/Wackeln/Shards. */
function newSell() { return { inv: Array(46).fill(null), win: null, busy: false, nextAt: 0, token: 0, invState: 0, dropping: false, dropNextAt: 0 }; }
function sellPacket(c, name, d) {
  const s = S.sell, w = s.win;
  switch (name) {
    case 'login': s.inv.fill(null); s.win = null; break;
    case 'respawn': s.win = null; break;
    case 'open_window': s.win = { id: d.windowId, items: null, stateId: 0 }; break;
    case 'close_window': if (w && d.windowId === w.id) s.win = null; break;
    case 'window_items':
      if (!Array.isArray(d.items)) break;
      if (d.windowId === 0) { for (let i = 0; i < 46; i++) s.inv[i] = itemName(c, d.items[i]); s.invState = d.stateId || 0; }
      else if (w && d.windowId === w.id) { w.items = d.items.map(it => itemName(c, it)); w.stateId = d.stateId || 0; }
      break;
    case 'set_slot':
      if (!Number.isInteger(d.slot) || d.slot < 0) break;
      if (d.windowId === 0 && d.slot < 46) { s.inv[d.slot] = itemName(c, d.item); if (d.stateId !== undefined) s.invState = d.stateId; }
      else if (w && d.windowId === w.id && w.items && d.slot < w.items.length) { w.items[d.slot] = itemName(c, d.item); if (d.stateId !== undefined) w.stateId = d.stateId; }
      break;
  }
}
function winClick(c, w, slot, mode, button = 0) {
  const base = { windowId: w.id, stateId: w.stateId, slot, mouseButton: button, mode, changedSlots: [] };
  for (const extra of [{ cursorItem: { present: false } }, { cursorItem: { itemCount: 0 } }, { cursorItem: undefined }]) {
    try { return c.write('window_click', { ...base, ...extra }); } catch { /* nächste Form je Version */ }
  }
  throw new Error('window_click');
}
function sellTick() {
  const c = S.bot, A = cfg.autoSell, s = S.sell;
  if (!c || !A.enabled || s.busy || s.dropping || S.eat.busy || S.eat.menu || S.move.busy || S.state !== 'online' || Date.now() < s.nextAt) return;
  if (cfg.autoAfk && ['waiting', 'lobby', 'entering'].includes(S.afk.phase)) return;
  const list = foodList(A.items);
  let n = 0;
  for (let i = 9; i < 45; i++) if (list.includes(s.inv[i])) n++;
  if (n < A.minStacks) return;
  sell(c).catch(x => log('warn', t('sellFail', { e: String(x && x.message).slice(0, 80) })));
}
async function sell(c) {
  const s = S.sell, A = cfg.autoSell, token = ++s.token;
  const alive = () => S.bot === c && S.state === 'online' && s.token === token;
  const wait = async (f, ms) => { for (let i = 0; i < ms / 50 && alive(); i++) { if (f()) return true; await sleep(50); } return false; };
  let ok = false;
  s.busy = true; s.win = null; pushStatus();
  try {
    say(c, A.command);
    if (!await wait(() => s.win && s.win.items, 4000)) throw new Error(t('sellNoWin'));
    const w = s.win, size = w.items.length - 36, list = foodList(A.items);
    let n = 0;
    for (let i = Math.max(0, size); i < w.items.length; i++) {
      if (!alive() || s.win !== w) throw new Error(t('sellAbort'));
      if (list.includes(w.items[i])) { winClick(c, w, i, 1); n++; await sleep(150); }   // Shift-Klick: Item ins Verkaufsfenster
    }
    if (!n) throw new Error(t('sellNothing'));
    await sleep(500);
    if (!alive() || s.win !== w) throw new Error(t('sellAbort'));
    const conf = foodList(A.confirmItems);
    const g = w.items.findIndex((x, i) => i < size && x && (conf.includes(x) || /^(lime|green)_/.test(x)));
    if (g < 0) throw new Error(t('sellNoBtn'));
    winClick(c, w, g, 0);                                                                // grünes Item = Verkauf bestätigen
    ok = true;
    await sleep(700);
    log('sys', t('sellDone', { n }));
  } finally {
    if (S.bot === c && s.win) { try { c.write('close_window', { windowId: s.win.id }); } catch { /* ignorieren */ } s.win = null; S.eat.menu = false; }   // Client-Schließen meldet der Server nicht zurück
    s.busy = false; s.nextAt = Date.now() + (ok ? A.intervalSec : 30) * 1000; pushStatus();
  }
}
timersAll.push(setInterval(sellTick, 1000).unref());

/* ====================== Inventar-Manager ======================
 * Wirft unerwünschte Items (Liste) automatisch weg: Fenster 0, Klick-Modus 4 / Taste 1 = ganzen Stack droppen.
 * Nie angefasst: Auto-Sell-Items und (bei aktivem Auto-Eat) erlaubtes Essen. Pausiert bei offenem Fenster, Essen, Wackeln, Verkauf. */
function unwanted() {
  const list = foodList(cfg.invMgr.items), keep = new Set([...foodList(cfg.autoSell.items), ...(cfg.autoEat.enabled ? foodList(cfg.autoEat.items) : [])]);
  const out = [];
  for (let i = 9; i < 46; i++) { const n = S.sell.inv[i]; if (n && list.includes(n) && !keep.has(n)) out.push(i); }
  return out;
}
function dropTick() {
  const c = S.bot, s = S.sell;
  if (!c || !cfg.invMgr.enabled || s.busy || s.dropping || S.eat.busy || S.eat.menu || S.move.busy || S.state !== 'online' || Date.now() < s.dropNextAt) return;
  if (cfg.autoAfk && ['waiting', 'lobby', 'entering'].includes(S.afk.phase)) return;
  if (!unwanted().length) return;
  dropItems(c).catch(x => { s.dropping = false; log('warn', t('invFail', { e: String(x && x.message).slice(0, 80) })); });
}
async function dropItems(c) {
  const s = S.sell, alive = () => S.bot === c && S.state === 'online' && !S.eat.menu && !s.busy;
  let n = 0;
  s.dropping = true; pushStatus();
  try {
    for (const i of unwanted()) {
      if (!alive()) break;
      winClick(c, { id: 0, stateId: s.invState }, i, 4, 1);
      n++; await sleep(250);
    }
    await sleep(500);
    if (n) log('sys', t('invDrop', { n }));
  } finally {
    s.dropping = false;
    const left = S.bot === c && unwanted().length;
    if (left) log('warn', t('invFail', { e: t('invStuck') }));
    s.dropNextAt = Date.now() + (left ? 30000 : 1000); pushStatus();
  }
}
timersAll.push(setInterval(dropTick, 1000).unref());

/* ====================== Springen / Wackeln (gegen AFK-Kick) ======================
 * ACHTUNG: Sendet Bewegungspakete (Springen = Flugbahn wie im Spiel, Wackeln = Blickwechsel oder kleiner Schritt und zurück).
 * Nur wenn die Position vom Server bekannt ist, kein Menü offen ist und nicht gegessen wird. Im /afk-Zustand standardmäßig aus. */
function newMove() { return { busy: false, nextAt: 0 }; }
function sendPos(c, x, y, z, yaw, pitch, g) {
  const f = { x, y, z, yaw, pitch, stance: y + 1.62, onGround: g, flags: { onGround: g, hasHorizontalCollision: false } };
  try { c.write('position_look', f); } catch { c.write('position', f); }
}
async function doMove(c) {
  const M = cfg.move, m = S.move, p = S.pos && { ...S.pos }, { yaw, pitch } = S.eat.look;
  if (!p) return;
  const ok = () => S.bot === c && S.state === 'online' && !S.eat.menu && !S.eat.busy;
  m.busy = true; pushStatus();
  try {
    if (M.wiggle === 'look') {
      for (const d of [12, -12, 0]) { if (!ok()) return; c.write('look', { yaw: yaw + d, pitch, onGround: true, flags: { onGround: true, hasHorizontalCollision: false } }); await sleep(120); }
    } else if (M.wiggle === 'step') {
      for (const dx of [0.1, 0.2, 0.3, 0.2, 0.1, 0]) { if (!ok()) return; sendPos(c, p.x + dx, p.y, p.z, yaw, pitch, true); await sleep(60); }
    }
    if (M.jump) {
      let y = p.y, vy = 0.42;
      for (let i = 0; i < 40 && ok(); i++) {                // Spielphysik: y += vy; vy = (vy - 0.08) * 0.98
        y += vy; vy = (vy - 0.08) * 0.98;
        if (y <= p.y) break;
        sendPos(c, p.x, y, p.z, yaw, pitch, false);
        await sleep(50);
      }
      if (S.bot === c) sendPos(c, p.x, p.y, p.z, yaw, pitch, true);
    }
  } finally { m.busy = false; pushStatus(); }
}
function moveTick() {
  const c = S.bot, M = cfg.move, m = S.move, now = Date.now();
  if (!M.enabled || !c || S.state !== 'online' || m.busy || S.eat.busy || S.eat.menu || !S.pos) return;
  if (M.wiggle === 'off' && !M.jump) return;
  const next = () => now + M.intervalSec * 1000 * (0.85 + Math.random() * 0.3);   // leichte Streuung
  if (!m.nextAt) { m.nextAt = next(); return; }
  if (now < m.nextAt) return;
  const ph = S.afk.phase;
  if (cfg.autoAfk && (['waiting', 'lobby', 'entering'].includes(ph) || (ph === 'active' && !M.duringAfk))) { m.nextAt = next(); return; }
  m.nextAt = next();
  (c.edition === 'bedrock' ? brMove(c) : doMove(c)).catch(x => log('warn', t('moveFail', { e: String(x && x.message).slice(0, 80) })));
}
timersAll.push(setInterval(moveTick, 1000).unref());

/* ====================== Shard-Tracker ======================
 * Liest einen Zahlenwert (Shards) per Chat-Antwort auf einen Befehl ODER aus Scoreboard/Sidebar und speichert den Verlauf
 * (data/shards.json). Das Muster (Regex) kommt vom Benutzer und läuft mit Zeitlimit, Text und Muster sind begrenzt. */
const SHARD_FILE = path.join(DATA, `shards-${id}.json`);
const SH = { samples: [] };
try { const j = JSON.parse(fs.readFileSync(SHARD_FILE, 'utf8')); if (Array.isArray(j.samples)) SH.samples = j.samples.filter(x => Array.isArray(x) && Number.isFinite(x[0]) && Number.isFinite(x[1])).slice(-2500); } catch { /* erster Start */ }
function newShard() { return { waitUntil: 0, nextAt: 0, last: null, lastChangeAt: 0, noneAt: 0, teams: new Map(), member: new Map() }; }
function parseShardNum(x) {
  x = String(x || '').trim().toLowerCase().replace(/[\s_']/g, '');
  const m = /^([\d.,]+)([kmb])?$/.exec(x);
  if (!m) return null;
  let n = m[1].replace(/,/g, '');
  if (/^\d{1,3}(\.\d{3})+$/.test(n)) n = n.replace(/\./g, '');
  n = parseFloat(n);
  if (!Number.isFinite(n)) return null;
  return Math.round(n * ({ k: 1e3, m: 1e6, b: 1e9 }[m[2]] || 1) * 100) / 100;
}
function reNum(pattern, text) {
  let re;
  try { re = new RegExp(pattern, 'i'); } catch { return null; }
  let r;
  try { r = vm.runInNewContext('re.exec(t)', { re, t: String(text).slice(0, 300) }, { timeout: 50 }); } catch { return null; }
  if (!r) return null;
  for (let i = 1; i < r.length; i++) if (r[i]) return parseShardNum(r[i]);
  return null;
}
const shardMatch = text => reNum(cfg.shards.pattern, text);
function shardRecord(v) {
  const S2 = S.shard, now = Date.now();
  S2.last = v;
  SH.samples.push([now, v]);
  if (SH.samples.length > 2500) SH.samples.splice(0, SH.samples.length - 2500);
  try { const t = SHARD_FILE + '.tmp'; fs.writeFileSync(t, JSON.stringify(SH), { mode: 0o600 }); fs.renameSync(t, SHARD_FILE); } catch { /* ignorieren */ }
  S2.nextAt = now + cfg.shards.intervalMin * 60000;
  log('sys', t('shardGot', { v: v.toLocaleString('en-US') }));
  emit('shards', shardsView());
}
function shardText(text) {                       // Antwort auf den Befehl (Chat-Quelle)
  if (cfg.shards.source !== 'chat') return;
  const v = shardMatch(text);
  if (v !== null) { S.shard.waitUntil = 0; shardRecord(v); }
}
function shardPacket(name, d) {                  // Scoreboard-Quelle: Zeilen = Team-Präfix + Name + Suffix
  if (!cfg.shards.enabled || cfg.shards.source !== 'scoreboard') return;
  const sh = S.shard;
  if (name === 'teams') {
    if (typeof d.team !== 'string') return;
    if (d.mode === 1) { sh.teams.delete(d.team); return; }
    const cur = sh.teams.get(d.team) || { prefix: '', suffix: '' };
    if (d.prefix !== undefined) cur.prefix = clean(comp(d.prefix));
    if (d.suffix !== undefined) cur.suffix = clean(comp(d.suffix));
    if (sh.teams.size < 200) sh.teams.set(d.team, cur);
    if (Array.isArray(d.players) && sh.member.size < 500) for (const pl of d.players.slice(0, 100)) sh.member.set(String(pl), d.team);
    return;
  }
  if (name !== 'scoreboard_score' || typeof d.itemName !== 'string') return;
  const tm = sh.teams.get(sh.member.get(d.itemName)) || { prefix: '', suffix: '' };
  const line = clean(tm.prefix + d.itemName + tm.suffix + (d.display_name ? ' ' + comp(d.display_name) : ''));
  shardLine(line);
}
function shardLine(line) {
  const sh = S.shard;
  const v = shardMatch(line);
  if (v === null) return;
  sh.last = v;
  if (v !== (SH.samples.length ? SH.samples[SH.samples.length - 1][1] : null) && Date.now() - sh.lastChangeAt > 30000) { sh.lastChangeAt = Date.now(); shardRecord(v); }
}
function shardTick(manual) {
  const c = S.bot, sh = S.shard, now = Date.now();
  if (!cfg.shards.enabled || !c || S.state !== 'online' || now < sh.nextAt) return;
  if (cfg.shards.source === 'scoreboard') {      // regelmäßig den letzten bekannten Wert festhalten (flache Linie im Diagramm)
    if (sh.last !== null) shardRecord(sh.last);
    else sh.nextAt = now + 30000;
    return;
  }
  if (!cfg.shards.command || S.eat.busy || S.sell.busy) return;
  if (!manual && cfg.autoAfk && ['waiting', 'lobby', 'entering'].includes(S.afk.phase)) return;
  sh.nextAt = now + cfg.shards.intervalMin * 60000;
  sh.waitUntil = now + 6000;
  try { say(c, cfg.shards.command); } catch (x) { log('warn', String(x && x.message).slice(0, 80)); return; }
  setTimeout(() => {
    if (sh.waitUntil && S.shard === sh) { sh.waitUntil = 0; if (Date.now() - sh.noneAt > 1800000) { sh.noneAt = Date.now(); log('warn', t('shardNone')); } }
  }, 6500).unref();
}
function shardsView() {
  const s = SH.samples, last = s[s.length - 1] || null, day = 864e5;
  const rate = (span, per) => {
    if (!last) return null;
    const a = s.find(x => x[0] >= last[0] - span);
    if (!a || last[0] - a[0] < Math.min(span, 3600e3) * 0.5) return null;
    return Math.round((last[1] - a[1]) / (last[0] - a[0]) * per * 10) / 10;
  };
  let pts = s.filter(x => last && x[0] >= last[0] - day);
  if (pts.length > 300) { const k = Math.ceil(pts.length / 300); pts = pts.filter((_, i) => i % k === 0 || i === pts.length - 1); }
  return { on: cfg.shards.enabled, value: last && last[1], at: last && last[0], perHour: rate(3600e3, 3600e3), perDay: rate(day, day), points: pts };
}
timersAll.push(setInterval(() => shardTick(false), 10000).unref());

/* ====================== Verlauf / Diagramme (abschaltbar) ======================
 * Alle 'intervalMin' Minuten ein Messpunkt [Zeit, HP, Hunger, Geld|null] in data/stats-<id>.json. Begrenzt auf keepDays (max. 4000 Punkte).
 * Geld optional per Chat-Antwort auf einen Befehl (z. B. /bal), gleiche Regex-Auswertung wie beim Shard-Tracker. */
const STAT_FILE = path.join(DATA, `stats-${id}.json`);
const ST_ = { pts: [] };
try { const j = JSON.parse(fs.readFileSync(STAT_FILE, 'utf8')); if (Array.isArray(j.pts)) ST_.pts = j.pts.filter(x => Array.isArray(x) && Number.isFinite(x[0])).slice(-4000); } catch { /* neu */ }
const SS = { waitUntil: 0, nextAt: 0, tok: 0 };
function statRecord(money) {
  const K = cfg.stats, lim = Math.min(4000, Math.ceil(K.keepDays * 1440 / K.intervalMin));
  ST_.pts.push([Date.now(), Number.isFinite(S.health) ? S.health : null, Number.isFinite(S.food) ? S.food : null, Number.isFinite(money) ? money : null]);
  if (ST_.pts.length > lim) ST_.pts.splice(0, ST_.pts.length - lim);
  try { const f = STAT_FILE + '.tmp'; fs.writeFileSync(f, JSON.stringify(ST_), { mode: 0o600 }); fs.renameSync(f, STAT_FILE); } catch { /* ignorieren */ }
}
function statText(text) {
  const v = reNum(cfg.stats.money.pattern, text);
  if (v !== null) { SS.waitUntil = 0; SS.tok++; statRecord(v); }
}
function statTick() {
  const c = S.bot, now = Date.now(), K = cfg.stats;
  if (!K.enabled || !c || S.state !== 'online' || now < SS.nextAt) return;
  if (!K.money.enabled || !K.money.command) { SS.nextAt = now + K.intervalMin * 60000; statRecord(null); return; }
  if (S.eat.busy || S.sell.busy) return;
  if (cfg.autoAfk && ['waiting', 'lobby', 'entering'].includes(S.afk.phase)) return;
  SS.nextAt = now + K.intervalMin * 60000;
  SS.waitUntil = now + 6000; const tok = ++SS.tok;
  try { say(c, K.money.command); } catch (x) { SS.waitUntil = 0; statRecord(null); return; }
  setTimeout(() => { if (SS.tok === tok && SS.waitUntil) { SS.waitUntil = 0; statRecord(null); } }, 6500).unref();
}
function statsView(hours) {
  const now = Date.now(), from = now - hours * 3600e3, K = cfg.stats;
  const down = a => { if (a.length <= 400) return a; const k = Math.ceil(a.length / 400); return a.filter((_, i) => i % k === 0 || i === a.length - 1); };
  const col = i => down(ST_.pts.filter(x => x[0] >= from && Number.isFinite(x[i])).map(x => [x[0], x[i]]));
  return { on: K.enabled, intervalMin: K.intervalMin, moneyOn: K.money.enabled, hp: col(1), food: col(2), money: col(3), shards: down(SH.samples.filter(x => x[0] >= from)) };
}
function trimMem() { logs.splice(0, Math.max(0, logs.length - 100)); ST_.pts.splice(0, Math.floor(ST_.pts.length / 2)); }
timersAll.push(setInterval(statTick, 10000).unref());

function applyConfig(b) {
  b = JSON.parse(JSON.stringify(b || {}));
  delete b.autoAfk; // wird über den Schalter gesetzt
  delete b.lang;    // wird über /api/lang gesetzt
  delete b.id;
  if (b.web && typeof b.web.lanOnly === 'boolean') GCFG.web.lanOnly = b.web.lanOnly;   // global (alle Accounts)
  delete b.web;     // Port/Passwort sind über diese Schnittstelle nicht änderbar
  if (b.proxy && b.proxy.password === '') delete b.proxy.password;                    // leer = bisheriges Passwort behalten
  const n = merge(cfg, b);
  n.name = String(n.name || '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 40);
  const P = n.proxy;
  P.type = ['socks5', 'http'].includes(P.type) ? P.type : 'none';
  P.host = String(P.host || '').trim();
  P.port = clampInt(P.port, 1080, 1, 65535);
  P.username = String(P.username || '').replace(/[\u0000-\u001f\u007f]/g, '').slice(0, 255);
  P.password = String(P.password || '').replace(/[\u0000-\u001f\u007f]/g, '').slice(0, 255);
  if (P.type !== 'none' && !/^[A-Za-z0-9._:-]{1,253}$/.test(P.host)) throw new UserError(t('proxyBad'));
  // Server-Adresse prüfen ("host" oder "host:port"; keine Sonderzeichen)
  let host = String(n.server.host || '').trim().replace(/^[a-z]+:\/\//i, '').replace(/\/.*$/, '');
  const pm = /^(.*):(\d{1,5})$/.exec(host);
  if (pm && !pm[1].includes(':')) { host = pm[1]; n.server.port = Number(pm[2]); }
  if (host && !/^[A-Za-z0-9._-]{1,253}$/.test(host)) throw new UserError(t('badHost'));
  n.server.host = host;
  n.server.port = clampInt(n.server.port, 25565, 1, 65535);
  n.server.version = String(n.server.version || '').trim();
  if (n.server.version && !/^(\d{1,2}(\.\d{1,3}){1,2}|\d{2}w\d{2}[a-z])$/.test(n.server.version)) throw new UserError(t('badVersion'));
  normEdition(n);
  n.account.auth = n.account.auth === 'offline' ? 'offline' : 'microsoft';
  n.account.username = String(n.account.username).replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 100);
  n.autoConnect = !!n.autoConnect;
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
  const E = n.autoEat;
  E.enabled = !!E.enabled;
  E.hunger = clampInt(E.hunger, 6, 1, 10);
  E.minHealth = clampInt(E.minHealth, 8, 0, 20);
  E.items = foodList(E.items).join(', ');
  const AS = n.autoSell;
  AS.enabled = !!AS.enabled;
  AS.command = String(AS.command || '').trim().slice(0, 256) || '/sell';
  AS.items = foodList(AS.items).join(', ');
  AS.confirmItems = foodList(AS.confirmItems).join(', ');
  AS.minStacks = clampInt(AS.minStacks, 1, 1, 36);
  AS.intervalSec = clampInt(AS.intervalSec, 15, 5, 3600);
  const AC = n.autoClick;
  AC.enabled = !!AC.enabled;
  AC.mode = ['left', 'right', 'use'].includes(AC.mode) ? AC.mode : 'left';
  AC.holdMs = clampInt(AC.holdMs, 700, 50, 30000);
  AC.intervalMs = clampInt(AC.intervalMs, 100, 50, 60000);
  AC.offsetY = clampInt(AC.offsetY, 0, -3, 3);
  n.viewDistance = clampInt(n.viewDistance, 10, 2, 32);
  const AL = n.alerts;
  AL.enabled = !!AL.enabled; AL.kick = !!AL.kick; AL.death = !!AL.death; AL.lowHp = !!AL.lowHp;
  AL.hp = clampInt(AL.hp, 6, 1, 19);
  AL.failAfter = clampInt(AL.failAfter, 3, 1, 50);
  const EM = n.emergency;
  EM.enabled = !!EM.enabled;
  EM.hp = clampInt(EM.hp, 4, 1, 19);
  EM.action = EM.action === 'command' ? 'command' : 'disconnect';
  EM.command = String(EM.command || '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 256);
  if (EM.enabled && EM.action === 'command' && !EM.command) throw new UserError(L('Emergency rule: a command is required.', 'Notfall-Regel: Ein Befehl wird benötigt.'));
  n.invMgr.enabled = !!n.invMgr.enabled;
  n.invMgr.items = foodList(n.invMgr.items).join(', ');
  const KS = n.stats;
  KS.enabled = !!KS.enabled;
  KS.intervalMin = clampInt(KS.intervalMin, 5, 1, 60);
  KS.keepDays = clampInt(KS.keepDays, 7, 1, 14);
  KS.money.enabled = !!KS.money.enabled;
  KS.money.command = String(KS.money.command || '').trim().slice(0, 256);
  KS.money.pattern = String(KS.money.pattern || '').trim();
  if (KS.money.pattern.length > 120) throw new UserError(t('shardBad'));
  try { new RegExp(KS.money.pattern || '.'); } catch { throw new UserError(t('shardBad')); }
  const Mv = n.move;
  Mv.enabled = !!Mv.enabled;
  Mv.intervalSec = clampInt(Mv.intervalSec, 60, 5, 3600);
  Mv.jump = !!Mv.jump;
  Mv.wiggle = ['look', 'step', 'off'].includes(Mv.wiggle) ? Mv.wiggle : 'look';
  Mv.duringAfk = !!Mv.duringAfk;
  const SH_ = n.shards;
  SH_.enabled = !!SH_.enabled;
  SH_.source = SH_.source === 'scoreboard' ? 'scoreboard' : 'chat';
  SH_.command = String(SH_.command || '').trim().slice(0, 256);
  SH_.intervalMin = clampInt(SH_.intervalMin, 5, 1, 1440);
  SH_.pattern = String(SH_.pattern || '').trim();
  if (!SH_.pattern || SH_.pattern.length > 120) throw new UserError(t('shardBad'));
  try { new RegExp(SH_.pattern); } catch { throw new UserError(t('shardBad')); }
  E.hotkey = /^[A-Za-z0-9]$/.test(String(E.hotkey || '').trim()) ? String(E.hotkey).trim().toLowerCase() : 'e';
  Object.assign(acc, n);
  applyView(S.bot);
  saveCfg();
  log('sys', t('cfgSaved'));
  emit('config', publicConfig());
  pushStatus();
}
function api(name, b) {      // kontospezifische API; false = unbekannt
  switch (name) {
    case 'start':
      if (!cfg.server.host || !cfg.account.username) throw new UserError(t('needServer'));
      cfg.autoConnect = true; saveCfg();
      if (!cfg.autoAfk) setAutoAfk(true);
      log('sys', t('startLog'));
      connect(); break;
    case 'stop':
      cfg.autoConnect = false; saveCfg();
      if (cfg.autoAfk) setAutoAfk(false);
      log('sys', t('stopLog'));
      disconnect(); break;
    case 'send': sendChat(b.text); break;
    case 'connect': connect(); break;
    case 'disconnect': disconnect(); break;
    case 'afk': setAutoAfk(b.enabled); break;
    case 'autoeat': cfg.autoEat.enabled = !!b.enabled; saveCfg(); log('sys', t('eatToggle', { s: t(cfg.autoEat.enabled ? 'on' : 'off') })); emit('config', publicConfig()); pushStatus(); break;
    case 'autoclick': cfg.autoClick.enabled = !!b.enabled; saveCfg(); S.click.nextAt = 0; log('sys', t('clickToggle', { s: t(cfg.autoClick.enabled ? 'on' : 'off') })); emit('config', publicConfig()); pushStatus(); break;
    case 'invmgr': cfg.invMgr.enabled = !!b.enabled; saveCfg(); S.sell.dropNextAt = 0; log('sys', t('invToggle', { s: t(cfg.invMgr.enabled ? 'on' : 'off') })); emit('config', publicConfig()); pushStatus(); break;
    case 'autosell': cfg.autoSell.enabled = !!b.enabled; saveCfg(); S.sell.nextAt = 0; log('sys', t('sellToggle', { s: t(cfg.autoSell.enabled ? 'on' : 'off') })); emit('config', publicConfig()); pushStatus(); break;
    case 'shards': cfg.shards.enabled = !!b.enabled; saveCfg(); S.shard.nextAt = 0; log('sys', t('shardToggle', { s: t(cfg.shards.enabled ? 'on' : 'off') })); emit('config', publicConfig()); emit('shards', shardsView()); break;
    case 'statson': cfg.stats.enabled = !!b.enabled; SS.nextAt = 0; saveCfg(); emit('config', publicConfig()); break;
    case 'statsclear': ST_.pts.length = 0; try { fs.rmSync(STAT_FILE, { force: true }); } catch { /* ignorieren */ } break;
    case 'shards/now': if (!cfg.shards.enabled) throw new UserError(t('off')); S.shard.nextAt = 0; shardTick(true); break;
    case 'move': cfg.move.enabled = !!b.enabled; saveCfg(); S.move.nextAt = 0; log('sys', t('moveToggle', { s: t(cfg.move.enabled ? 'on' : 'off') })); emit('config', publicConfig()); pushStatus(); break;
    case 'afk/run':
      if (S.state !== 'online' || !cfg.autoAfk) throw new UserError(t('onlyOnline'));
      S.afk.attempts = 0;
      startSequence(t('rManual')); break;
    case 'config': applyConfig(b); break;
    case 'forgetms':
      disconnect();
      wipeAuth(authDir, id === 'main');
      if (id !== 'main') { fs.rmSync(authDir, { recursive: true, force: true }); fs.mkdirSync(authDir, { recursive: true, mode: 0o700 }); }
      authEncAt = 0;
      log('sys', t('msForgot'));
      break;
    case 'clearlog': logs.length = 0; emit('clearlog', null); break;
    default: return false;
  }
  return true;
}
function destroy() {
  S.manualStop = true;
  try { if (S.bot) S.bot.end(); } catch { /* ignorieren */ }
  for (const k of Object.keys(S.timers)) clearTimeout(S.timers[k]);
  for (const k of Object.keys(S.timers)) clearInterval(S.timers[k]);
  for (const x of timersAll) clearInterval(x);
  clearTimeout(pushTimer);
}
return { id, cfg, logs, S, log, emit, pushStatus, status, publicConfig, shardsView, statsView, trimMem, connect, disconnect, hardEnd, destroy, api, complete, authDir };
}

/* ====================== Discord-Bridge (private Nachricht) ======================
 * Reines HTTPS (keine Abhängigkeit): Der Bot öffnet einen DM-Kanal zu DEINER Nutzer-ID und fragt ihn per REST ab.
 * Nur Nachrichten dieser einen Nutzer-ID werden ausgeführt, nur Befehle mit "!". Der Token liegt nur in data/config.json (0600),
 * geht nie an den Browser und wird nie geloggt. Live-Chat: neue Chatzeilen werden gebündelt an die DM gesendet. */
const L = (en, de) => (LANGV === 'de' ? de : en);
const DC = { ch: null, lastId: null, bot: '', err: '', timer: null, run: 0, acc: null, buf: [], flushT: null, q: Promise.resolve() };
const discordView = () => {
  const D = GCFG.discord;
  return { enabled: D.enabled, userId: D.userId, live: D.live, tokenSet: !!D.token, bot: DC.bot, err: DC.err, state: !D.enabled ? 'off' : DC.err ? 'error' : DC.ch ? 'ok' : 'connecting' };
};
function dcReq(method, p, body) {
  return new Promise((resolve, reject) => {
    const data = body ? Buffer.from(JSON.stringify(body)) : null;
    const req = https.request({
      host: 'discord.com', path: '/api/v10' + p, method, timeout: 15000,
      headers: { Authorization: 'Bot ' + GCFG.discord.token, 'User-Agent': `DiscordBot (https://github.com/Hansi1234onandroid/StasisCore-AFK, ${VERSION})`, ...(data ? { 'Content-Type': 'application/json', 'Content-Length': data.length } : {}) }
    }, res => {
      const ch = []; let n = 0;
      res.on('data', d => { n += d.length; if (n > 1e6) req.destroy(new Error('too large')); else ch.push(d); });
      res.on('end', () => {
        let j = null; try { j = JSON.parse(Buffer.concat(ch).toString('utf8')); } catch { /* leer */ }
        if (res.statusCode >= 200 && res.statusCode < 300) return resolve(j);
        const e = new Error('HTTP ' + res.statusCode); e.status = res.statusCode;
        e.retry = res.statusCode === 429 ? Math.min(60, Number(j && j.retry_after) || Number(res.headers['retry-after']) || 5) : 0;
        reject(e);
      });
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', reject);
    if (data) req.write(data);
    req.end();
  });
}
function discordStop() { DC.run++; clearTimeout(DC.timer); clearTimeout(DC.flushT); DC.flushT = null; DC.ch = null; DC.lastId = null; DC.bot = ''; DC.err = ''; DC.buf.length = 0; }
function discordStart() {
  discordStop();
  const D = GCFG.discord;
  if (!D.enabled || !D.token || !D.userId) return;
  const run = DC.run;
  const setErr = m => { if (DC.err !== m) { DC.err = m; emitAll('discord', discordView()); } };
  const loop = async () => {
    let wait = 3000;
    try {
      if (!DC.ch) {
        const me = await dcReq('GET', '/users/@me');
        const ch = await dcReq('POST', '/users/@me/channels', { recipient_id: D.userId });
        if (run !== DC.run) return;
        DC.bot = String((me && me.username) || '').slice(0, 60); DC.ch = ch.id;
        const last = await dcReq('GET', `/channels/${DC.ch}/messages?limit=1`);   // Grundlinie: alte Nachrichten werden nie ausgeführt
        if (run !== DC.run) return;
        DC.lastId = last && last[0] ? last[0].id : '0';
        log('sys', L('Discord bot connected.', 'Discord-Bot verbunden.'));
        discordSend(L('Connected. Send !help for the commands.', 'Verbunden. Mit !help siehst du die Befehle.'));
      } else {
        const msgs = await dcReq('GET', `/channels/${DC.ch}/messages?limit=50&after=${DC.lastId}`);
        if (run !== DC.run) return;
        const list = (Array.isArray(msgs) ? msgs : []).sort((a, b) => (BigInt(a.id) < BigInt(b.id) ? -1 : 1));
        for (const m of list) {
          DC.lastId = m.id;
          if (m.author && m.author.id === D.userId && !m.author.bot && m.content) await discordCommand(String(m.content));
        }
      }
      setErr('');
      emitAll('discord', discordView());
    } catch (e) {
      if (run !== DC.run) return;
      DC.ch = null;
      if (e.status === 401) { setErr(L('Invalid bot token.', 'Ungültiger Bot-Token.')); return; }   // endgültig: erst nach neuem Speichern wieder
      setErr(e.status === 403 || e.status === 400
        ? L('Cannot open a DM (check the user ID; you need a shared server with the bot and DMs allowed).', 'DM nicht möglich (Nutzer-ID prüfen; ihr braucht einen gemeinsamen Server und erlaubte DMs).')
        : String(e && e.message).slice(0, 80));
      wait = e.retry ? e.retry * 1000 : 30000;
    }
    if (run === DC.run) DC.timer = setTimeout(loop, wait);
  };
  DC.timer = setTimeout(loop, 500);
  emitAll('discord', discordView());
}
function discordSend(text, code) {
  if (!DC.ch) return;
  const ch = DC.ch, run = DC.run;
  let m = String(text).replace(/```/g, "'''");
  if (m.length > 1850) m = m.slice(0, 1850) + '…';
  const content = code ? '```\n' + m + '\n```' : m;
  DC.q = DC.q.then(async () => {
    for (let i = 0; i < 3; i++) {
      if (run !== DC.run) return;
      try { await dcReq('POST', `/channels/${ch}/messages`, { content, allowed_mentions: { parse: [] } }); await sleep(700); return; }
      catch (e) { if (e.retry) await sleep(e.retry * 1000); else return; }
    }
  }).catch(() => { /* ignorieren */ });
}
function discordLive(id, text) {
  if (!DC.ch || !GCFG.discord.live) return;
  const i = INST.get(id), tag = INST.size > 1 ? `[${(i && i.cfg.name) || id}] ` : '';
  if (DC.buf.length < 25) DC.buf.push(tag + text); else if (DC.buf.length === 25) DC.buf.push('…');
  if (!DC.flushT) DC.flushT = setTimeout(() => { DC.flushT = null; const b = DC.buf.splice(0); if (b.length) discordSend(b.join('\n'), true); }, 3000);
}
const DC_TOGGLE = { afk: 'afk', eat: 'autoeat', sell: 'autosell', inv: 'invmgr', clicker: 'autoclick', move: 'move' };
async function discordCommand(text) {
  const m = /^!(\w+)(?:\s+([\s\S]*))?$/.exec(text.trim());
  if (!m) return discordSend(L('Commands start with !  – see !help', 'Befehle beginnen mit !  – siehe !help'));
  const cmd = m[1].toLowerCase(), arg = (m[2] || '').trim();
  const inst = INST.get(DC.acc) || INST.values().next().value;
  const ok = () => discordSend('✓');
  try {
    switch (cmd) {
      case 'help':
        return discordSend(L(
          '!status\n!chat [n]   last chat lines\n!log [n]    last log lines\n!say <text>  chat or /command\n!start  !stop  !connect  !disconnect\n!afk|eat|sell|inv|clicker|move on|off\n!live on|off  forward chat live\n!acc [id]  list/select account',
          '!status\n!chat [n]   letzte Chatzeilen\n!log [n]    letzte Logzeilen\n!say <Text>  Chat oder /Befehl\n!start  !stop  !connect  !disconnect\n!afk|eat|sell|inv|clicker|move on|off\n!live on|off  Chat live weiterleiten\n!acc [id]  Account anzeigen/wählen'), true);
      case 'acc':
        if (arg) { if (!INST.has(arg.toLowerCase())) throw new UserError(L('Unknown account.', 'Unbekannter Account.')); DC.acc = arg.toLowerCase(); return ok(); }
        return discordSend([...INST.values()].map(i => `${i.id === inst.id ? '*' : ' '} ${i.id}  ${i.cfg.name || i.cfg.account.username}`).join('\n'), true);
      case 'status': {
        const s = inst.status(), on = v => (v ? 'on' : 'off');
        return discordSend([
          `${inst.cfg.name || inst.id}: ${s.state}${s.uptime ? ' (' + s.uptime + ' s)' : ''}`,
          `Server: ${s.server || '-'}  Version: ${s.version || '-'}`,
          `AFK: ${s.autoAfk ? s.afk.phase : 'off'}${s.pos ? `  Pos: ${s.pos.x} ${s.pos.y} ${s.pos.z}` : ''}`,
          `HP: ${s.health ?? '-'}/20  Food: ${s.food ?? '-'}/20`,
          `Eat ${on(s.autoEat)} · Sell ${on(s.autoSell)} · Inv ${on(s.invMgr)} · Clicker ${on(s.autoClick)} · Move ${on(s.move && s.move.on)}`,
          s.lastKick ? `Kick: ${s.lastKick}` : ''
        ].filter(Boolean).join('\n'), true);
      }
      case 'chat': case 'log': {
        const n = clampInt(arg, 15, 1, 40);
        const rows = inst.logs.filter(e => cmd === 'log' || e.type === 'chat').slice(-n);
        return discordSend(rows.length ? rows.map(e => `${new Date(e.t).toLocaleTimeString(LANGV === 'de' ? 'de-DE' : 'en-GB')} ${e.type === 'chat' ? '' : '· '}${e.text}`).join('\n') : L('No messages yet.', 'Noch keine Nachrichten.'), true);
      }
      case 'say': if (!arg) throw new UserError(L('Usage: !say <text>', 'Nutzung: !say <Text>')); inst.api('send', { text: arg }); return ok();
      case 'start': case 'stop': case 'connect': case 'disconnect': inst.api(cmd, {}); return ok();
      case 'live': {
        const v = /^(on|an|1|true)$/i.test(arg), o = /^(off|aus|0|false)$/i.test(arg);
        if (!v && !o) throw new UserError(L('Usage: !live on|off', 'Nutzung: !live on|off'));
        GCFG.discord.live = v; saveCfg(); emitAll('discord', discordView()); return ok();
      }
      default:
        if (DC_TOGGLE[cmd]) {
          const v = /^(on|an|1|true)$/i.test(arg), o = /^(off|aus|0|false)$/i.test(arg);
          if (!v && !o) throw new UserError(L(`Usage: !${cmd} on|off`, `Nutzung: !${cmd} on|off`));
          inst.api(DC_TOGGLE[cmd], { enabled: v }); return ok();
        }
        return discordSend(L('Unknown command – see !help', 'Unbekannter Befehl – siehe !help'));
    }
  } catch (e) {
    discordSend('⚠ ' + (e instanceof UserError ? e.message : L('Error.', 'Fehler.')));
  }
}
function discordConfig(b) {
  const D = GCFG.discord, tok = String(b.token || '').trim(), uid = String(b.userId || '').trim();
  if (b.clearToken) { D.token = ''; D.enabled = false; saveCfg(); discordStart(); emitAll('discord', discordView()); return; }
  if (tok && !/^[A-Za-z0-9._-]{30,120}$/.test(tok)) throw new UserError(L('Invalid bot token format.', 'Ungültiges Token-Format.'));
  if (uid && !/^\d{15,25}$/.test(uid)) throw new UserError(L('Invalid Discord user ID (digits only).', 'Ungültige Discord-Nutzer-ID (nur Ziffern).'));
  const en = !!b.enabled;
  if (en && !(tok || D.token) || en && !uid) throw new UserError(L('Token and user ID are required.', 'Token und Nutzer-ID werden benötigt.'));
  if (tok) D.token = tok;
  D.userId = uid; D.live = !!b.live; D.enabled = en;
  saveCfg(); discordStart(); emitAll('discord', discordView());
}

/* ====================== Sicherheit & System (2FA, Login-Protokoll, Gesundheit, RAM-Grenze, Selbsttest) ======================
 * Alles abschaltbar (cfg.security / cfg.ops). 2FA = TOTP (RFC 6238) rein lokal; das Update-Verfahren bleibt unberührt. */
const OPS = { ramWarnAt: 0, test: null, lag: 0 };
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const b32enc = buf => { let bits = 0, v = 0, o = ''; for (const b of buf) { v = (v << 8) | b; bits += 8; while (bits >= 5) { o += B32[(v >>> (bits - 5)) & 31]; bits -= 5; } } if (bits > 0) o += B32[(v << (5 - bits)) & 31]; return o; };
const b32dec = str => { let bits = 0, v = 0; const o = []; for (const ch of String(str).replace(/[\s=]/g, '').toUpperCase()) { const i = B32.indexOf(ch); if (i < 0) return null; v = (v << 5) | i; bits += 5; if (bits >= 8) { o.push((v >>> (bits - 8)) & 255); bits -= 8; } } return Buffer.from(o); };
const hotp = (key, ctr) => { const b = Buffer.alloc(8); b.writeBigUInt64BE(BigInt(ctr)); const h = crypto.createHmac('sha1', key).update(b).digest(); const o = h[19] & 15; return String((((h[o] & 127) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3]) % 1000000).padStart(6, '0'); };
let totpLast = 0, totpPending = null;
function totpCheck(secret, code) {     // ±30 s Toleranz; ein Code gilt nur einmal (Replay-Schutz)
  const key = secret && b32dec(secret); code = String(code || '').replace(/\s/g, '');
  if (!key || !key.length || !/^\d{6}$/.test(code)) return false;
  const c0 = Math.floor(Date.now() / 30000);
  for (let d = -1; d <= 1; d++) { const c = c0 + d; if (c > totpLast && sameStr(hotp(key, c), code)) { totpLast = c; return true; } }
  return false;
}
const LOGIN_FILE = path.join(DATA, 'logins.json');
let LOGINS = [];
try { const j = JSON.parse(fs.readFileSync(LOGIN_FILE, 'utf8')); if (Array.isArray(j)) LOGINS = j.slice(-50); } catch { /* neu */ }
function logLogin(ip, ok, why) {
  if (!GCFG.security.loginLog) return;
  LOGINS.push({ t: Date.now(), ip: String(normalizeIp(ip)).slice(0, 64), ok: !!ok, why: why || '' });
  if (LOGINS.length > 50) LOGINS.splice(0, LOGINS.length - 50);
  try { const f = LOGIN_FILE + '.tmp'; fs.writeFileSync(f, JSON.stringify(LOGINS), { mode: 0o600 }); fs.renameSync(f, LOGIN_FILE); } catch { /* ignorieren */ }
}
function opsView() {
  const O = GCFG.ops, R = O.ramLimit;
  return { health: O.health, selfTest: O.selfTest, loginLog: GCFG.security.loginLog, ramLimit: { enabled: R.enabled, mb: R.mb, restart: R.restart }, totp: GCFG.security.totp.enabled, test: OPS.test };
}
function healthView() {
  const m = process.memoryUsage();
  return { rss: Math.round(m.rss / 1048576), heap: Math.round(m.heapUsed / 1048576), limit: GCFG.ops.ramLimit.enabled ? GCFG.ops.ramLimit.mb : 0, uptime: Math.round(process.uptime()), lag: OPS.lag, node: process.version,
    accounts: [...INST.values()].map(i => ({ id: i.id, name: i.cfg.name || i.cfg.account.username || i.id, state: i.S.state })), test: OPS.test };
}
function opsConfig(b) {
  const O = GCFG.ops, R = O.ramLimit, x = b && b.ramLimit || {};
  if (typeof b.health === 'boolean') O.health = b.health;
  if (typeof b.selfTest === 'boolean') O.selfTest = b.selfTest;
  if (typeof b.loginLog === 'boolean') GCFG.security.loginLog = b.loginLog;
  if (typeof x.enabled === 'boolean') R.enabled = x.enabled;
  if (typeof x.restart === 'boolean') R.restart = x.restart;
  if (x.mb !== undefined) R.mb = clampInt(x.mb, 160, 96, 2048);
  saveCfg(); emitAll('ops', opsView());
}
{ let last = Date.now(); setInterval(() => { const n = Date.now(); OPS.lag = Math.max(0, n - last - 1000); last = n; }, 1000).unref(); }
setInterval(() => {                    // weiche RAM-Grenze: ab 80 % kürzen, ab 95 % warnen, darüber sauber neu starten (nur nach 10 Min. Laufzeit)
  const R = GCFG.ops.ramLimit;
  if (!R.enabled) return;
  const mb = process.memoryUsage().rss / 1048576, pct = mb / R.mb;
  if (pct >= 0.8) for (const i of INST.values()) i.trimMem();
  if (pct >= 0.95 && Date.now() - OPS.ramWarnAt > 600000) {
    OPS.ramWarnAt = Date.now();
    const m = L(`RAM ${Math.round(mb)} of ${R.mb} MB used.`, `RAM ${Math.round(mb)} von ${R.mb} MB belegt.`);
    log('warn', m); discordSend('⚠ ' + m);
  }
  if (pct >= 1 && R.restart && process.uptime() > 600) { log('err', L('RAM limit exceeded – restarting.', 'RAM-Grenze überschritten – Neustart.')); restartSoon(); }
}, 30000).unref();
function selfTest() {
  const probs = [];
  if (!fs.existsSync(path.join(PUBLIC_DIR, 'index.html'))) probs.push('index.html');
  try { if (typeof require('minecraft-protocol').createClient !== 'function') probs.push('minecraft-protocol'); } catch { probs.push('minecraft-protocol'); }
  if (!INST.size) probs.push('accounts');
  return new Promise(res => {
    const rq = (SECURE ? https : http).get({ host: '127.0.0.1', port: cfg.web.port, path: '/session', rejectUnauthorized: false, timeout: 3000 }, r => { r.resume(); if (r.statusCode !== 401) probs.push('http ' + r.statusCode); res(probs); });
    rq.on('error', () => { probs.push('http'); res(probs); });
    rq.on('timeout', () => rq.destroy());
  });
}
setTimeout(async () => {                // nach dem Start (v. a. nach einem Update): Funktionsprüfung; bei Fehler in der Probezeit automatischer Rückfall
  if (!GCFG.ops.selfTest) return;
  const p = await selfTest();
  OPS.test = { at: Date.now(), ok: !p.length, problems: p };
  if (p.length) {
    log('err', L('Self-test failed: ', 'Selbsttest fehlgeschlagen: ') + p.join(', '));
    if (RUN_FROM_UPDATE && !readCurrent().good) { try { rollback(); } catch { /* ignorieren */ } }
  } else log('sys', L('Self-test passed.', 'Selbsttest bestanden.'));
  emitAll('ops', opsView());
}, 15000).unref();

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
  for (const i of INST.values()) { i.S.manualStop = true; try { if (i.S.bot) i.S.bot.end(); } catch { /* ignorieren */ } }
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
if (!fs.existsSync(CONFIG_FILE) || (raw.web && 'password' in raw.web) || !Array.isArray(raw.accounts)) saveCfg();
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
  let html = fs.readFileSync(path.join(PUBLIC_DIR, file), 'utf8').replaceAll('__NONCE__', nonce).replaceAll('__MODE__', mode);
  if (process.platform === 'win32') {
    const cmd = `Get-Content '${SETUP_FILE.replaceAll('\\', '/')}' # (Admin)`;
    html = html.replaceAll('sudo cat /opt/stasiscore-afk/data/setup-code.txt', () => cmd)
      .replaceAll('Pi status', 'PC status').replaceAll('Pi-Status', 'PC-Status');
  }
  reply(res, 200, html, 'text/html; charset=utf-8', {
    'Content-Security-Policy': `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; img-src data:; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'`,
  });
}
function readJson(req) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', c => { size += c.length; if (size > 65536) { reject(new UserError(t('reqBig'))); req.destroy(); } else chunks.push(c); });
    req.on('end', () => { try { const j = chunks.length ? JSON.parse(Buffer.concat(chunks)) : {}; resolve(j && typeof j === 'object' && !Array.isArray(j) ? j : {}); } catch { reject(new UserError(t('badJson'))); } });
    req.on('error', reject);
  });
}
const sameOrigin = req => { const o = req.headers.origin; if (!o) return true; try { return new URL(o).host === req.headers.host; } catch { return false; } };
const clientToken = new WeakMap();
const AUTH_API = new Set(['login', 'setup', 'password', 'totp/enable', 'totp/disable']), authBusy = new Set();

async function doLogin(req, res, b, ip) {
  const wait = lockedFor(ip);
  if (wait) return json(res, { error: t('tooManyTries', { m: wait }) }, 429);
  const ok = typeof b.password === 'string' && b.password.length <= 200 && await checkPw(b.password, cfg.web.passHash);
  if (!ok) { noteFail(ip); logLogin(ip, false, 'password'); await failDelay(); return json(res, { error: t('pwWrong') }, 401); }
  const T2 = GCFG.security.totp;
  if (T2.enabled) {
    if (!b.code) return json(res, { error: L('Enter the 6-digit code from your authenticator app.', 'Gib den 6-stelligen Code aus deiner Authenticator-App ein.'), need2fa: true }, 401);
    if (!totpCheck(T2.secret, b.code)) { noteFail(ip); logLogin(ip, false, '2fa'); await failDelay(); return json(res, { error: L('Wrong code.', 'Falscher Code.'), need2fa: true }, 401); }
  }
  attempts.delete(ip);
  logLogin(ip, true);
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
        res.write(`retry: 3000\nevent: init\ndata: ${JSON.stringify(initPayload())}\n\n`);
        clients.add(res);
        clientToken.set(res, tok);
        req.on('close', () => clients.delete(res));
        return;
      }
      if (p === '/summary') {   // kleiner Status für die App (Datensparen), nur angemeldet
        if (!sessionOf(req)) return json(res, { error: 'unauthorized' }, 401);
        return json(res, { accs: Object.fromEntries([...INST].map(([id, i]) => { const v = i.shardsView(); return [id, { name: i.cfg.name, status: { state: i.S.state }, shards: { on: v.on, value: v.value } }]; })) });
      }
      return reply(res, 404, t('notFound'));
    }

    if (req.method === 'POST' && p.startsWith('/api/')) {
      if (req.headers['x-requested-with'] !== 'afk-panel' || !sameOrigin(req)) return reply(res, 403, t('forbidden'));
      const name = p.slice(5);
      if (AUTH_API.has(name)) {   // eine Passwort-/Code-Prüfung pro IP gleichzeitig: sonst umgehen parallele Anfragen die 5er-Sperre
        if (authBusy.has(ip) || authBusy.size >= 4) return json(res, { error: t('tooManyTries', { m: 1 }) }, 429);
        authBusy.add(ip);
      }
      try {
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
        case 'update/cancel': pending = null; return json(res, { ok: true });
        case 'update/rollback': rollback(); return json(res, { ok: true });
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
        case 'lang':
          setLang(b.lang); cfg.lang = LANGV; saveCfg();
          for (const i of INST.values()) { i.emit('config', i.publicConfig()); i.pushStatus(); }
          return json(res, { ok: true });
        case 'account/add': {
          if (cfg.accounts.length >= MAX_ACCOUNTS) throw new UserError(t('accMax', { n: MAX_ACCOUNTS }));
          const nid = accId('', new Set(cfg.accounts.map(x => x.id)));
          const nacc = merge(ACC_DEFAULTS, { id: nid, name: String(b.name || '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 40) });
          cfg.accounts.push(nacc); saveCfg();
          INST.set(nid, createAccount(nacc));
          INST.get(nid).log('sys', t('accAdded'));
          emitAll('init', initPayload());
          return json(res, { ok: true, acc: nid });
        }
        case 'account/remove': {
          const inst = INST.get(String(b.acc || ''));
          if (!inst) throw new UserError(t('notFound'));
          if (INST.size <= 1) throw new UserError(t('accLast'));
          inst.destroy(); INST.delete(inst.id);
          cfg.accounts = cfg.accounts.filter(x => x.id !== inst.id); saveCfg();
          try { wipeAuth(inst.authDir, inst.id === 'main'); if (inst.id !== 'main') fs.rmSync(inst.authDir, { recursive: true, force: true }); } catch { /* ignorieren */ }
          fs.rmSync(path.join(DATA, `shards-${inst.id}.json`), { force: true });
          fs.rmSync(path.join(DATA, `stats-${inst.id}.json`), { force: true });
          emitAll('init', initPayload());
          return json(res, { ok: true });
        }
        case 'discord': discordConfig(b); return json(res, { ok: true });
        case 'ops': opsConfig(b); return json(res, { ok: true, ops: opsView() });
        case 'health': if (!GCFG.ops.health) throw new UserError(L('Health page is off.', 'Gesundheitsseite ist aus.')); return json(res, { ok: true, health: healthView() });
        case 'logins': return json(res, { ok: true, on: GCFG.security.loginLog, list: LOGINS.slice().reverse() });
        case 'logins/clear': LOGINS = []; try { fs.rmSync(LOGIN_FILE, { force: true }); } catch { /* ignorieren */ } return json(res, { ok: true });
        case 'complete': { const inst = getInst(b.acc); if (!inst) return reply(res, 404, t('notFound')); return json(res, { ok: true, list: await inst.complete(b.text) }); }
        case 'stats': { const inst = getInst(b.acc); if (!inst) return reply(res, 404, t('notFound')); return json(res, { ok: true, stats: inst.statsView(clampInt(b.hours, 24, 1, 336)) }); }
        case 'totp/setup':
          if (GCFG.security.totp.enabled) throw new UserError(L('2FA is already on.', '2FA ist bereits aktiv.'));
          totpPending = b32enc(crypto.randomBytes(20));
          return json(res, { ok: true, secret: totpPending, uri: `otpauth://totp/StasisCore-AFK?secret=${totpPending}&issuer=StasisCore-AFK&algorithm=SHA1&digits=6&period=30` });
        case 'totp/enable': {
          const wait = lockedFor(ip); if (wait) throw new UserError(t('tooManyTries', { m: wait }));
          if (!totpPending) throw new UserError(L('Start the setup first.', 'Starte zuerst die Einrichtung.'));
          if (!totpCheck(totpPending, b.code)) { noteFail(ip); await failDelay(); throw new UserError(L('Wrong code.', 'Falscher Code.')); }
          GCFG.security.totp = { enabled: true, secret: totpPending }; totpPending = null; saveCfg(); emitAll('ops', opsView());
          log('sys', L('2FA enabled.', '2FA aktiviert.'));
          return json(res, { ok: true });
        }
        case 'totp/disable': {
          const wait = lockedFor(ip); if (wait) throw new UserError(t('tooManyTries', { m: wait }));
          if (!GCFG.security.totp.enabled) throw new UserError(L('2FA is off.', '2FA ist aus.'));
          if (!(typeof b.password === 'string' && await checkPw(b.password, cfg.web.passHash)) || !totpCheck(GCFG.security.totp.secret, b.code)) { noteFail(ip); await failDelay(); throw new UserError(L('Password or code wrong.', 'Passwort oder Code falsch.')); }
          GCFG.security.totp = { enabled: false, secret: '' }; saveCfg(); emitAll('ops', opsView());
          log('sys', L('2FA disabled.', '2FA deaktiviert.'));
          return json(res, { ok: true });
        }
        default: {
          const inst = getInst(b.acc);
          if (!inst || !inst.api(name, b)) return reply(res, 404, t('notFound'));
          return json(res, { ok: true, config: inst.publicConfig() });
        }
      }
      } finally { if (AUTH_API.has(name)) authBusy.delete(ip); }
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
  if (clients.size) for (const i of INST.values()) i.emit('status', i.status());
}, 2000);

/* ====================== Start / Ende ====================== */
process.on('uncaughtException', e => {
  log('err', t('unexpected', { e: e && e.stack || e }));
  for (const i of INST.values()) if (i.S.bot) i.hardEnd(i.S.bot, t('resetErr'));
});
process.on('unhandledRejection', e => log('err', t('unhandled', { e: e && e.message || e })));
for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => {
    for (const i of INST.values()) { i.S.manualStop = true; try { if (i.S.bot) i.S.bot.end(); } catch { /* ignorieren */ } }
    setTimeout(() => process.exit(0), 600);
  });
}
for (const a of cfg.accounts) INST.set(a.id, createAccount(a));
discordStart();
let startN = 0;
for (const i of INST.values()) if (i.cfg.autoConnect && i.cfg.server.host) setTimeout(() => i.connect(), 2000 + 4000 * startN++);   // gestaffelt: Server drosseln schnelle Verbindungen derselben IP
