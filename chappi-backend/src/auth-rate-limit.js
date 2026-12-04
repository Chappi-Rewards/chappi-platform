const crypto = require('node:crypto');
const { isIP } = require('node:net');

function clientAddress(req, trustedProxyIp) {
  const remote = req.socket.remoteAddress;
  if (!remote || !isIP(remote)) throw new Error('Client address is unavailable');
  if (remote !== trustedProxyIp) return remote;
  const forwarded = req.headers['x-forwarded-for'];
  if (typeof forwarded !== 'string' || !isIP(forwarded.trim())) {
    const error = new Error('Invalid client address');
    error.status = 400;
    throw error;
  }
  return forwarded.trim();
}

async function limit(pool, secret, action, scope, value, max) {
  const bucket = crypto.createHmac('sha256', secret).update(`${action}:${scope}:${value}`).digest('hex');
  const result = await pool.query(`
    INSERT INTO auth_rate_limits (bucket, window_started_at, attempts)
    VALUES ($1, now(), 1)
    ON CONFLICT (bucket) DO UPDATE SET
      attempts = CASE WHEN auth_rate_limits.window_started_at <= now() - interval '1 hour' THEN 1 ELSE auth_rate_limits.attempts + 1 END,
      window_started_at = CASE WHEN auth_rate_limits.window_started_at <= now() - interval '1 hour' THEN now() ELSE auth_rate_limits.window_started_at END
    RETURNING attempts
  `, [bucket]);
  if (result.rows[0].attempts > max) {
    const error = new Error('Too many requests. Please try again later.');
    error.status = 429;
    throw error;
  }
}

module.exports = { clientAddress, limit };
