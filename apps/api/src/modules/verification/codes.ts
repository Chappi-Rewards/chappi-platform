// How a sale's one-time code reaches the shopper. Verification depends only on this interface;
// Notifications supplies the live sender, chosen at startup with the sign-in code sender.
export interface SaleCodeSender {
  send(phone: string, code: string, details: { shop: string }): Promise<void>;
}

// For tests and development: keeps the last code per phone in memory and sends nothing.
export class FakeSaleCodeSender implements SaleCodeSender {
  private readonly sent = new Map<string, { code: string; shop: string }>();

  async send(
    phone: string,
    code: string,
    details: { shop: string },
  ): Promise<void> {
    this.sent.set(phone, { code, shop: details.shop });
  }

  lastCode(phone: string): string | undefined {
    return this.sent.get(phone)?.code;
  }

  lastShop(phone: string): string | undefined {
    return this.sent.get(phone)?.shop;
  }
}
