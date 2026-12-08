// How a sign-in code reaches a phone. Identity depends only on this interface; T07 supplies the
// live adapter over Notifications (SMS, WhatsApp), chosen at startup by SEND_CODE_ADAPTER.
export interface SendCode {
  send(phone: string, code: string): Promise<void>;
}

// For tests and development: keeps the last code per phone in memory and sends nothing.
export class FakeSendCode implements SendCode {
  private readonly sent = new Map<string, string>();

  async send(phone: string, code: string): Promise<void> {
    this.sent.set(phone, code);
  }

  lastCode(phone: string): string | undefined {
    return this.sent.get(phone);
  }
}
