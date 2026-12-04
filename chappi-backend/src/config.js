function loadConfig(env = process.env) {
  const nodeEnv = env.NODE_ENV || 'development';
  const otpProvider = env.OTP_PROVIDER || 'disabled';
  const host = env.HOST || '127.0.0.1';
  const port = Number(env.PORT || 3000);
  if (!env.DATABASE_URL) throw new Error('DATABASE_URL is required');
  if (!env.OTP_SECRET || env.OTP_SECRET.length < 32) throw new Error('OTP_SECRET must contain at least 32 characters');
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('PORT must be a valid port number');
  if (!['development', 'disabled', 'termii'].includes(otpProvider)) throw new Error('Unsupported OTP_PROVIDER');
  if (nodeEnv === 'production' && otpProvider === 'development') throw new Error('Development OTP delivery cannot be enabled in production');
  let termii;
  if (otpProvider === 'termii') {
    if (!env.TERMII_API_KEY || !env.TERMII_BASE_URL || !env.TERMII_SENDER_ID) throw new Error('TERMII_API_KEY, TERMII_BASE_URL and TERMII_SENDER_ID are required');
    let url;
    try { url = new URL(env.TERMII_BASE_URL); } catch { throw new Error('TERMII_BASE_URL must be an HTTPS origin'); }
    if (url.protocol !== 'https:' || url.username || url.password || url.pathname !== '/' || url.search || url.hash) throw new Error('TERMII_BASE_URL must be an HTTPS origin');
    if (!/^[A-Za-z0-9 ]{3,11}$/.test(env.TERMII_SENDER_ID)) throw new Error('TERMII_SENDER_ID must contain 3 to 11 alphanumeric characters or spaces');
    termii = { apiKey: env.TERMII_API_KEY, baseUrl: url.origin, senderId: env.TERMII_SENDER_ID };
  }
  const { isIP } = require('node:net');
  if (env.TRUSTED_PROXY_IP && !isIP(env.TRUSTED_PROXY_IP)) throw new Error('TRUSTED_PROXY_IP must be a single IP address');
  return {
    databaseUrl: env.DATABASE_URL,
    otpSecret: env.OTP_SECRET,
    nodeEnv,
    otpProvider,
    host,
    port,
    termii,
    trustedProxyIp: env.TRUSTED_PROXY_IP || null,
    opsSecret: env.CHAPPI_OPS_SECRET || null,
    vtpass: env.VTPASS_API_KEY && env.VTPASS_PUBLIC_KEY && env.VTPASS_SECRET_KEY
      ? { apiKey: env.VTPASS_API_KEY, publicKey: env.VTPASS_PUBLIC_KEY, secretKey: env.VTPASS_SECRET_KEY, baseUrl: env.VTPASS_BASE_URL || 'https://sandbox.vtpass.com/api' }
      : null,
    gs1: env.GS1_NIGERIA_API_URL && env.GS1_NIGERIA_API_KEY
      ? (() => {
          let url;
          try { url = new URL(env.GS1_NIGERIA_API_URL); } catch { throw new Error('GS1_NIGERIA_API_URL must be an absolute HTTPS URL'); }
          if (url.protocol !== 'https:' || url.username || url.password) throw new Error('GS1_NIGERIA_API_URL must be an absolute HTTPS URL');
          return { baseUrl: url.origin, apiKey: env.GS1_NIGERIA_API_KEY };
        })()
      : null,
  };
}

module.exports = { loadConfig };
