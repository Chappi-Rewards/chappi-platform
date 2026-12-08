import { createHash, createHmac, timingSafeEqual } from 'node:crypto';

// The sale QR's text: the QR record's ID, its expiry in Unix seconds and an HMAC over both and
// the sale. Only its hash is stored; the till can redraw it from the record while it lives.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const SHAPE = /^([0-9a-f-]{36})\.([0-9]{10})\.([A-Za-z0-9_-]{43})$/;

export interface ParsedQr {
  qrId: string;
  expiresAt: number;
  signature: Buffer;
}

export class SaleQrSigner {
  constructor(private readonly key: Buffer) {
    if (key.length !== 32) throw new Error('The sale QR key must be 32 bytes');
  }

  private sign(qrId: string, saleId: string, expiresAt: number): Buffer {
    return createHmac('sha256', this.key)
      .update(`sale-qr:v1:${qrId}:${saleId}:${expiresAt}`)
      .digest();
  }

  token(qrId: string, saleId: string, expiresAt: number): string {
    return `${qrId}.${expiresAt}.${this.sign(qrId, saleId, expiresAt).toString('base64url')}`;
  }

  parse(token: unknown): ParsedQr | null {
    if (typeof token !== 'string') return null;
    const match = SHAPE.exec(token);
    if (!match || !UUID.test(match[1])) return null;
    return {
      qrId: match[1],
      expiresAt: Number(match[2]),
      signature: Buffer.from(match[3], 'base64url'),
    };
  }

  // True only for the signature made over this QR, this sale and this expiry.
  matches(parsed: ParsedQr, saleId: string): boolean {
    const expected = this.sign(parsed.qrId, saleId, parsed.expiresAt);
    return (
      parsed.signature.length === expected.length &&
      timingSafeEqual(parsed.signature, expected)
    );
  }

  // Phone codes are kept only as a keyed hash tied to their sale.
  codeHash(saleId: string, code: string): Buffer {
    return createHmac('sha256', this.key)
      .update(`sale-code:${saleId}:${code}`)
      .digest();
  }
}

export function tokenHash(token: string): Buffer {
  return createHash('sha256').update(token).digest();
}

export function qrKeyFrom(env: Record<string, string | undefined>): Buffer {
  const value = env.VERIFICATION_QR_KEY;
  const key = value ? Buffer.from(value, 'base64') : Buffer.alloc(0);
  if (key.length !== 32)
    throw new Error(
      'VERIFICATION_QR_KEY must be 32 random bytes, base64 encoded',
    );
  return key;
}
