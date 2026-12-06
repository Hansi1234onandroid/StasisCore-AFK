#!/usr/bin/env node
// Generates YOUR OWN update key pair and writes the public key into src/verify.js.
//   Usage:  node tools/generate-key.js [folder for the private key]
// The PRIVATE key (update-key.pem) stays with you and NEVER belongs in the repository or on the Pi!
// Then rebuild the installer (tools/build-installer.sh) and reinstall – installations with the old key
// only accept updates signed with the old key.
// Text language: STASISCORE_LANG=de|en (default en).
const fs = require('fs'), os = require('os'), path = require('path'), crypto = require('crypto');
const L = (en, de) => (process.env.STASISCORE_LANG === 'de' ? de : en);   // tool texts: English default, STASISCORE_LANG=de for German
const root = path.join(__dirname, '..');
const dir = process.argv[2] || path.join(os.homedir(), '.hugo-afk-signing');
const keyFile = path.join(dir, 'update-key.pem');
if (fs.existsSync(keyFile)) {
  console.error(L(`A key already exists: ${keyFile}\nDelete it only if you really want a new one.`, `Es gibt schon einen Schlüssel: ${keyFile}\nLösche ihn nur, wenn du wirklich einen neuen willst.`));
  process.exit(1);
}
fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
fs.writeFileSync(keyFile, privateKey.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600 });
const b64 = publicKey.export({ type: 'spki', format: 'der' }).toString('base64');
const vf = path.join(root, 'src', 'verify.js');
const src = fs.readFileSync(vf, 'utf8');
if (!/const PUBKEY_B64 = '[^']*';/.test(src)) throw new Error(L('PUBKEY_B64 not found in src/verify.js', 'PUBKEY_B64 in src/verify.js nicht gefunden'));
fs.writeFileSync(vf, src.replace(/const PUBKEY_B64 = '[^']*';/, `const PUBKEY_B64 = '${b64}';`));
const fp = crypto.createHash('sha256').update(Buffer.from(b64, 'base64')).digest('hex').slice(0, 16).toUpperCase().match(/.{4}/g).join('-');
console.log(L(`Private key: ${keyFile}   (keep it safe, never share it!)`, `Privater Schlüssel: ${keyFile}   (sicher aufbewahren, nicht weitergeben!)`));
console.log(L(`Public key was written to src/verify.js.\nFingerprint: ${fp}`, `Öffentlicher Schlüssel wurde in src/verify.js eingetragen.\nFingerabdruck: ${fp}`));
