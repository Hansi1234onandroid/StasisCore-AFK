'use strict';
// Creates a self-signed ECDSA P-256 certificate (no OpenSSL needed). Usage: node mkcert.js <outdir> <dns,dns,...> <ip,ip,...>
const crypto = require('crypto'), fs = require('fs'), path = require('path');
const len = n => n < 128 ? Buffer.from([n]) : n < 256 ? Buffer.from([0x81, n]) : Buffer.from([0x82, n >> 8, n & 255]);
const tlv = (t, ...c) => { const b = Buffer.concat(c); return Buffer.concat([Buffer.from([t]), len(b.length), b]); };
const seq = (...c) => tlv(0x30, ...c), set = (...c) => tlv(0x31, ...c);
const oid = s => { const a = s.split('.').map(Number); const b = [a[0] * 40 + a[1]]; for (const x of a.slice(2)) { const t = [x & 127]; for (let v = x >> 7; v; v >>= 7) t.unshift((v & 127) | 128); b.push(...t); } return tlv(0x06, Buffer.from(b)); };
const int = b => { b = Buffer.from(b); while (b.length > 1 && b[0] === 0 && !(b[1] & 128)) b = b.subarray(1); if (b[0] & 128) b = Buffer.concat([Buffer.from([0]), b]); return tlv(0x02, b); };
const utc = d => tlv(0x17, Buffer.from(d.toISOString().replace(/[-:T]/g, '').slice(2, 14) + 'Z'));
const [dir, dnsArg = '', ipArg = ''] = process.argv.slice(2);
const { privateKey, publicKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
const ipBytes = ip => Buffer.from(ip.split('.').map(Number));
const names = [...dnsArg.split(',').filter(Boolean).map(d => tlv(0x82, Buffer.from(d))), ...ipArg.split(',').filter(x => /^\d+\.\d+\.\d+\.\d+$/.test(x)).map(ip => tlv(0x87, ipBytes(ip)))];
const sigAlg = seq(oid('1.2.840.10045.4.3.2'));
const name = seq(set(seq(oid('2.5.4.3'), tlv(0x0c, Buffer.from('stasiscore-afk')))));
const now = new Date(), end = new Date(now.getTime() + 3650 * 864e5);
const ext = seq(oid('2.5.29.17'), tlv(0x04, seq(...names)));
const tbs = seq(tlv(0xa0, int(Buffer.from([2]))), int(crypto.randomBytes(16)), sigAlg, name,
  seq(utc(new Date(now.getTime() - 864e5)), utc(end)), name, publicKey.export({ type: 'spki', format: 'der' }), tlv(0xa3, seq(ext)));
const sig = crypto.sign('sha256', tbs, privateKey);
const cert = seq(tbs, sigAlg, tlv(0x03, Buffer.concat([Buffer.from([0]), sig])));
const pem = (l, d) => `-----BEGIN ${l}-----\n${d.toString('base64').match(/.{1,64}/g).join('\n')}\n-----END ${l}-----\n`;
fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(dir, 'key.pem'), privateKey.export({ type: 'pkcs8', format: 'pem' }));
fs.writeFileSync(path.join(dir, 'cert.pem'), pem('CERTIFICATE', cert));
