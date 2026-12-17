import { createHmac, timingSafeEqual } from 'node:crypto';

// A transfer that arrived at the partner for one of our references.
export interface TransferNotice {
  // Our checkout reference, as given when the account was opened.
  reference: string;
  // The partner's own ID for the transfer; a repeated notice carries the same one.
  partnerRef: string;
  amountKobo: number;
  paidAt: Date;
}

export interface OrderAccount {
  bankName: string;
  accountNumber: string;
  accountName: string;
  partnerRef: string;
}

// The bank that holds shop accounts and one-time order accounts (Payrep MFB, DECISIONS.md,
// money partners Option 2). The fake stands in until Payrep's API documentation and keys come.
export interface PaymentPartner {
  readonly name: string;
  // A one-time account that takes exactly this amount for this reference until it expires.
  openOrderAccount(input: {
    reference: string;
    amountKobo: number;
    accountName: string;
    expiresAt: Date;
  }): Promise<OrderAccount>;
  // A brand's standing funding account; transfers to it come back with this reference.
  openWalletAccount(input: { reference: string; accountName: string }): Promise<{ bankName: string; accountNumber: string; accountName: string }>;
  // The partner's callback, checked for its signature; null when the signature is wrong.
  readTransferNotice(headers: Record<string, string | string[] | undefined>, body: unknown): TransferNotice | null;
  // Sends a held payment back to the payer.
  refund(input: { reference: string; partnerRef: string; amountKobo: number }): Promise<{ partnerRef: string }>;
}

// Signs callbacks with a shared secret, as a bank would; tests and the test version use it.
export class FakePaymentPartner implements PaymentPartner {
  readonly name = 'fake';
  readonly refunds: { reference: string; amountKobo: number }[] = [];

  constructor(private readonly secret: Buffer) {}

  async openOrderAccount(input: { reference: string; accountName: string }): Promise<OrderAccount> {
    const digest = createHmac('sha256', this.secret).update(`account:${input.reference}`).digest();
    return {
      bankName: 'Payrep MFB',
      accountNumber: String(8_000_000_000 + (digest.readUInt32BE(0) % 1_000_000_000)),
      accountName: input.accountName,
      partnerRef: `fake-acct-${input.reference}`,
    };
  }

  async openWalletAccount(input: { reference: string; accountName: string }): Promise<{ bankName: string; accountNumber: string; accountName: string }> {
    const digest = createHmac('sha256', this.secret).update(`wallet:${input.reference}`).digest();
    return {
      bankName: 'Sterling Bank',
      accountNumber: String(5_000_000_000 + (digest.readUInt32BE(0) % 1_000_000_000)),
      accountName: input.accountName,
    };
  }

  sign(body: unknown): string {
    return createHmac('sha256', this.secret).update(JSON.stringify(body)).digest('hex');
  }

  readTransferNotice(headers: Record<string, string | string[] | undefined>, body: unknown): TransferNotice | null {
    const given = headers['x-chappi-signature'];
    if (typeof given !== 'string' || !/^[0-9a-f]{64}$/.test(given)) return null;
    if (!timingSafeEqual(Buffer.from(given, 'hex'), Buffer.from(this.sign(body), 'hex'))) return null;
    const b = body as Record<string, unknown> | null;
    if (
      typeof b?.reference !== 'string' ||
      typeof b.transferId !== 'string' ||
      !Number.isSafeInteger(b.amountKobo) ||
      typeof b.paidAt !== 'string'
    ) {
      return null;
    }
    return { reference: b.reference, partnerRef: b.transferId, amountKobo: b.amountKobo as number, paidAt: new Date(b.paidAt) };
  }

  async refund(input: { reference: string; amountKobo: number }): Promise<{ partnerRef: string }> {
    this.refunds.push({ reference: input.reference, amountKobo: input.amountKobo });
    return { partnerRef: `fake-refund-${input.reference}` };
  }
}
