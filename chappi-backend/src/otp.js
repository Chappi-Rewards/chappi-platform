function createOtpDelivery(config, fetchImpl = fetch) {
  if (config.otpProvider === 'development') {
    return {
      async send(phone, code) {
        console.log(`[DEVELOPMENT ONLY] Verification code for ${phone}: ${code}`);
      },
    };
  }
  if (config.otpProvider === 'termii') {
    return {
      async send(phone, code) {
        try {
          const response = await fetchImpl(`${config.termii.baseUrl}/api/sms/send`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              api_key: config.termii.apiKey,
              to: phone.slice(1),
              from: config.termii.senderId,
              sms: `Your Chappi verification code is ${code}. It expires in 10 minutes. Do not share it.`,
              type: 'plain',
              channel: 'dnd',
            }),
            redirect: 'error',
            signal: AbortSignal.timeout(10000),
          });
          if (!response.ok) throw new Error(`HTTP ${response.status}`);
        } catch (error) {
          console.error('Termii OTP delivery failed:', error.name === 'AbortError' || error.name === 'TimeoutError' ? 'request timed out' : 'provider request failed');
          const unavailable = new Error('Unable to send a verification code. Please try again later.');
          unavailable.status = 503;
          throw unavailable;
        }
      },
    };
  }
  return {
    async send() {
      const error = new Error('Phone verification is not configured');
      error.status = 503;
      throw error;
    },
  };
}

module.exports = { createOtpDelivery };
