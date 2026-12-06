'use strict';
/**
 * Stable launcher (owned by root, practically never changes). Er wählt die Programmversion:
 *   - the bundled version (src/index.js), or
 *   - an update installed via the web interface (data/versions/<x.y.z>/) – ONLY if its digital
 *     signature is valid on EVERY start. A modified or foreign version is never executed.
 * If an update crashes on startup, it automatically falls back to the previous version.
 * Settings and logins live in data/ and are never touched.
 */
const fs = require('fs');
const path = require('path');
const { verifyDir } = require('./verify.js');

const ROOT = path.join(__dirname, '..');
const DATA = path.join(ROOT, 'data');
const FILE = path.join(DATA, 'current.json');
const DE = (() => { try { return JSON.parse(fs.readFileSync(path.join(DATA, 'config.json'), 'utf8')).lang === 'de'; } catch { return false; } })();
const L = (en, de) => (DE ? de : en);   // console texts: English default, German if config lang = de

const read = () => { try { return JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch { return {}; } };
const write = o => {
  try {
    fs.mkdirSync(DATA, { recursive: true });
    const t = FILE + '.tmp';
    fs.writeFileSync(t, JSON.stringify(o, null, 2), { mode: 0o600 });
    fs.renameSync(t, FILE);
  } catch (e) { console.error('[launcher]', L('Could not save state:', 'Zustand nicht speicherbar:'), e.message); }
};
// Version nutzbar = Name zulässig, Dateien vorhanden und Signatur gültig
function usable(d) {
  if (!/^versions\/[0-9A-Za-z._-]+$/.test(d || '')) return false;
  try { verifyDir(path.join(DATA, d)); return true; }
  catch (e) { console.error(L(`[launcher] ${d} will NOT be used: ${e.message}`, `[launcher] ${d} wird NICHT verwendet: ${e.message}`)); return false; }
}

function start(dir) {
  const code = dir ? path.join(DATA, dir) : __dirname;
  process.env.HUGO_ROOT = ROOT;
  process.env.HUGO_CODE_DIR = code;
  process.env.HUGO_PUBLIC = dir ? path.join(code, 'public') : path.join(ROOT, 'public');
  require(path.join(code, 'index.js'));
}

let cur = read();

function fallback(reason) {
  const prev = usable(cur.previous) ? cur.previous : '';
  console.error(L(`[launcher] ${reason} – switching back to ${prev || 'the bundled version'}.`, `[launcher] ${reason} – wechsle zurück auf ${prev || 'die mitgelieferte Version'}.`));
  cur = { version: prev ? path.basename(prev) : 'bundled', dir: prev, previous: '', good: true, tries: 0, failed: cur.dir, reason };
  write(cur);
  start(prev);
}

if (cur.dir && !usable(cur.dir)) {
  cur = { ...cur, dir: '', good: true, tries: 0, failed: cur.dir, reason: 'files missing or signature invalid' };
  write(cur);
  console.error(L('[launcher] Update unusable – starting the bundled version.', '[launcher] Update nicht verwendbar – starte die mitgelieferte Version.'));
}
if (cur.dir && !cur.good) {
  cur.tries = (cur.tries || 0) + 1;
  write(cur);
  if (cur.tries > 3) { fallback(L('Update crashed repeatedly on startup', 'Update ist mehrfach beim Start abgestürzt')); cur = null; }
}
if (cur) {
  try { start(cur.dir); }
  catch (e) {
    console.error(e && e.stack || e);
    if (cur.dir) fallback(L('Startup error in update (', 'Startfehler im Update (') + (e && e.message) + ')'); else throw e;
  }
}
