#!/usr/bin/env node
// Builds a signed update to be uploaded under "Updates" in the web interface.
//   Usage:   node tools/make-update.js <version> "<notes>" <output.tgz> [key.pem]
//   Example: node tools/make-update.js 3.4.0 "New features" stasiscore-afk-update-v3.4.0.tgz
// The key must match the one in src/verify.js (see tools/generate-key.js). Requires "tar" (Linux/Mac/Git Bash/Windows 10+).
// Text language: STASISCORE_LANG=de|en (default en).
const fs = require('fs'), os = require('os'), path = require('path'), crypto = require('crypto'), cp = require('child_process');
const L = (en, de) => (process.env.STASISCORE_LANG === 'de' ? de : en);   // tool texts: English default, STASISCORE_LANG=de for German
const [, , ver, notes, out, keyArg] = process.argv;
if (!ver || !out || !/^\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(ver)) { console.error(L('Usage: node tools/make-update.js <x.y.z> "<notes>" <output.tgz> [key.pem]', 'Aufruf: node tools/make-update.js <x.y.z> "<Hinweise>" <ausgabe.tgz> [schluessel.pem]')); process.exit(1); }
const root = path.join(__dirname, '..');
const { digestOf } = require(path.join(root, 'src', 'verify.js'));
const keyFile = keyArg || path.join(os.homedir(), '.hugo-afk-signing', 'update-key.pem');
const priv = crypto.createPrivateKey(fs.readFileSync(keyFile));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'stasiscore-upd-')); fs.mkdirSync(path.join(tmp, 'public'));
const js = fs.readFileSync(path.join(root, 'src/index.js'), 'utf8').replace(/const VERSION = '[^']*';/, `const VERSION = '${ver}';`);
const deps = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).dependencies;
const files = {
  'manifest.json': Buffer.from(JSON.stringify({ name: 'hugo-afk', version: ver, launcher: 1, dependencies: deps, notes: notes || '' }, null, 2)),
  'index.js': Buffer.from(js),
  'public/index.html': fs.readFileSync(path.join(root, 'public/index.html')),
  'public/login.html': fs.readFileSync(path.join(root, 'public/login.html'))
};
files['manifest.sig'] = Buffer.from(crypto.sign(null, digestOf(files), priv).toString('base64'));
for (const [k, v] of Object.entries(files)) fs.writeFileSync(path.join(tmp, k), v);
cp.execFileSync('tar', ['--format=ustar', '--owner=0', '--group=0', '--numeric-owner', '-czf', path.resolve(out), 'manifest.json', 'index.js', 'public/index.html', 'public/login.html', 'manifest.sig'], { cwd: tmp });
fs.rmSync(tmp, { recursive: true });
console.log(L(`Update built: ${out} (${fs.statSync(out).size} bytes)`, `Update gebaut: ${out} (${fs.statSync(out).size} Bytes)`));
