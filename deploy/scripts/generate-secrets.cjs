'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');

const target = process.argv[2];
if (!target) throw new Error('usage: generate-secrets.cjs <target>');
if (fs.existsSync(target)) throw new Error('refusing to overwrite existing installation secrets');
const secret = () => crypto.randomBytes(32).toString('base64url');
const value = {
  schemaVersion: 1,
  generatedAt: new Date().toISOString(),
  mongoAdmin: secret(),
  mongoApp: secret(),
  hydroJudge: secret(),
};
fs.writeFileSync(target, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600, flag: 'wx' });
