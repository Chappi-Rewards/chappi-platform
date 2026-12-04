function validateGtin(gtin) {
  if (typeof gtin !== 'string' || !/^\d{8,14}$/.test(gtin)) return { valid: false, reason: 'GTIN must contain 8 to 14 digits' };
  const digits = gtin.split('').map(Number);
  const checkDigit = digits.pop();
  const reversed = digits.reverse();
  let sum = 0;
  for (let index = 0; index < reversed.length; index += 1) {
    sum += reversed[index] * (index % 2 === 0 ? 3 : 1);
  }
  const calculated = (10 - (sum % 10)) % 10;
  return calculated === checkDigit
    ? { valid: true, reason: null }
    : { valid: false, reason: 'GTIN check digit is invalid' };
}

function normalizeChappiCode(code) {
  if (typeof code !== 'string') return null;
  const normalized = code.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
  return normalized.length >= 6 && normalized.length <= 64 ? normalized : null;
}

function normalizeProductName(name) {
  if (typeof name !== 'string') return null;
  const normalized = name.trim().toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
  return normalized.length >= 2 && normalized.length <= 160 ? normalized : null;
}

async function lookupGs1Registry(gtin, config) {
  if (!config?.gs1?.baseUrl || !config.gs1.apiKey) {
    return { available: false, verified: false, record: null };
  }
  try {
    const url = new URL(`/api/products/${encodeURIComponent(gtin)}`, config.gs1.baseUrl);
    const response = await fetch(url, {
      headers: { Authorization: `Bearer ${config.gs1.apiKey}`, Accept: 'application/json' },
      signal: AbortSignal.timeout(8000),
    });
    if (response.status === 404) return { available: true, verified: false, record: null };
    if (!response.ok) throw new Error('GS1 registry lookup failed');
    const record = await response.json();
    return {
      available: true,
      verified: record?.gtin === gtin,
      record: record && typeof record === 'object' ? record : null,
    };
  } catch (error) {
    throw new Error(error instanceof Error && error.message === 'GS1 registry lookup failed'
      ? error.message
      : 'GS1 registry lookup unavailable');
  }
}

module.exports = { validateGtin, normalizeChappiCode, normalizeProductName, lookupGs1Registry };
