function createRedemptionAdapter(config) {
  if (!config.vtpass) {
    return {
      available: false,
      async purchase() {
        throw new Error('VTpass credentials are not configured');
      },
    };
  }

  return {
    available: true,
    async purchase(redemption) {
      const endpoint = redemption.redemption_type === 'electricity' ? '/pay' : redemption.redemption_type === 'data' ? '/pay' : '/pay';
      const response = await fetch(`${config.vtpass.baseUrl}${endpoint}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'api-key': config.vtpass.apiKey,
          'public-key': config.vtpass.publicKey,
          'secret-key': config.vtpass.secretKey,
        },
        body: JSON.stringify({
          request_id: redemption.idempotency_key,
          serviceID: redemption.provider,
          amount: Number(redemption.amount_kobo) / 100,
          phone: redemption.destination,
          billersCode: redemption.destination,
          variation_code: redemption.redemption_type === 'data' ? redemption.provider : undefined,
        }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.message || 'VTpass request failed');
      if (!result.requestId && !result.request_id) throw new Error('VTpass returned no request reference');
      return { providerReference: result.requestId || result.request_id, fulfilled: result.status === 'delivered' || result.code === '000' };
    },
  };
}

module.exports = { createRedemptionAdapter };
