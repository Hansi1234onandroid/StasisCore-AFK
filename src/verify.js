'use strict';
/**
 * Verifies the digital signature (Ed25519) of program updates. This file is written by the installer only
 * (owned by root) and cannot be changed via the web interface. Only updates signed with the publisher's
 * matching private key are installed and started. Errors carry a `code`; index.js translates them.
 */
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const PUBKEY_B64 = 'MCowBQYDK2VwAyEAaIBhGur6bHFZr/gt8ldEZKtZ7MEQxrTxqHrQnqBwKGY=';
const PUBKEY_DER = Buffer.from(PUBKEY_B64, 'base64');
const PUBKEY = crypto.createPublicKey({ key: PUBKEY_DER, format: 'der', type: 'spki' });
const FINGERPRINT = crypto.createHash('sha256').update(PUBKEY_DER).digest('hex').slice(0, 16).toUpperCase().match(/.{4}/g).join('-');
const FILES = ['manifest.json', 'index.js', 'public/index.html', 'public/login.html'];

// Kanonischer Hash über alle Programmdateien (feste Reihenfolge, Name + SHA-256 je Datei)
function digestOf(files) {
  const h = crypto.createHash('sha256');
  for (const k of FILES) {
    if (!files[k]) throw Object.assign(new Error('File missing: ' + k), { code: 'missing', file: k });
    h.update(k + '\0' + crypto.createHash('sha256').update(files[k]).digest('hex') + '\n');
  }
  return h.digest();
}
function verifyFiles(files) {
  const sig = files['manifest.sig'];
  if (!sig) throw Object.assign(new Error('The update is not signed.'), { code: 'unsigned' });
  let ok = false;
  try { ok = crypto.verify(null, digestOf(files), PUBKEY, Buffer.from(sig.toString('utf8').trim(), 'base64')); } catch { ok = false; }
  if (!ok) throw Object.assign(new Error('The update signature is invalid – it does not come from the publisher or was modified.'), { code: 'badsig' });
}
function verifyDir(dir) {
  const out = {};
  for (const k of [...FILES, 'manifest.sig']) out[k] = fs.readFileSync(path.join(dir, k));
  verifyFiles(out);
}
module.exports = { verifyFiles, verifyDir, digestOf, FILES, FINGERPRINT };
