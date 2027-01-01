'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

const DAYS = 825;            // longest lifetime iOS accepts for a certificate you trust by hand
const RENEW_BEFORE_MS = 30 * 864e5;

/**
 * A self-signed certificate for the device-facing HTTPS port. It encrypts traffic on the Wi-Fi, but it is not
 * issued by a public authority, so a device shows a one-time warning until the user accepts it.
 * Kept in the config folder and re-made only when it is about to expire or this PC's addresses change.
 * A re-made certificate keeps the same key, so a device that remembers the key still recognises this PC.
 */
async function ensureCert(dir, ips) {
  const file = path.join(dir, 'tls.json');
  const want = [...new Set(ips)].sort();
  let keyPair; // the key of the certificate being replaced, if there is one
  try {
    const c = JSON.parse(fs.readFileSync(file, 'utf8'));
    try { keyPair = { privateKey: c.key, publicKey: crypto.createPublicKey(c.key).export({ type: 'spki', format: 'pem' }) }; } catch {}
    if (c.key && c.cert && c.expires - Date.now() > RENEW_BEFORE_MS && want.every((ip) => (c.ips || []).includes(ip))) return { key: c.key, cert: c.cert };
  } catch {}
  const { generate } = require('selfsigned');
  const host = os.hostname();
  const now = new Date();
  const expires = new Date(now.getTime() + DAYS * 864e5);
  const pems = await generate([{ name: 'commonName', value: 'Alun' }], {
    notBeforeDate: new Date(now.getTime() - 864e5), notAfterDate: expires, keySize: 2048, algorithm: 'sha256', ...(keyPair ? { keyPair } : {}),
    extensions: [
      { name: 'basicConstraints', cA: false },
      { name: 'keyUsage', digitalSignature: true, keyEncipherment: true },
      { name: 'extKeyUsage', serverAuth: true },
      { name: 'subjectAltName', altNames: [{ type: 2, value: 'localhost' }, ...(host ? [{ type: 2, value: host }] : []), { type: 7, ip: '127.0.0.1' }, ...want.map((ip) => ({ type: 7, ip }))] },
    ],
  });
  const out = { key: pems.private, cert: pems.cert, ips: want, expires: expires.getTime() };
  try { fs.writeFileSync(file, JSON.stringify(out), { mode: 0o600 }); } catch {}
  return { key: out.key, cert: out.cert };
}

module.exports = { ensureCert };
