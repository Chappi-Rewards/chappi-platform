const crypto = require('node:crypto');

function normalizePhone(phone) {
  if (typeof phone !== 'string') return null;
  const compact = phone.replace(/[\s()-]/g, '');
  if (/^0[789]\d{9}$/.test(compact)) return `+234${compact.slice(1)}`;
  if (/^\+234[789]\d{9}$/.test(compact)) return compact;
  return null;
}

function digest(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function codeDigest(secret, phone, code) {
  return crypto.createHmac('sha256', secret).update(`${phone}:${code}`).digest('hex');
}

function equalHash(a, b) {
  const left = Buffer.from(a, 'hex');
  const right = Buffer.from(b, 'hex');
  return left.length === right.length && crypto.timingSafeEqual(left, right);
}

module.exports = { normalizePhone, digest, codeDigest, equalHash };
