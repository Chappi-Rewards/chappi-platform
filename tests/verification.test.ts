import { describe, expect, it, vi } from 'vitest';
import {
  NotificationsSaleCode,
  TEMPLATES,
  type NotificationsService,
} from '../apps/api/src/modules/notifications/index.js';
import {
  FakeSaleCodeSender,
  qrKeyFrom,
} from '../apps/api/src/modules/verification/index.js';
import {
  SaleQrSigner,
  tokenHash,
} from '../apps/api/src/modules/verification/qr.js';

const QR = '0193a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b';
const SALE = '0193a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5c';

describe('sale QR signing', () => {
  const signer = new SaleQrSigner(Buffer.alloc(32, 9));

  it('signs the QR, the sale and the expiry together', () => {
    const token = signer.token(QR, SALE, 1_765_000_000);
    const parsed = signer.parse(token);
    expect(parsed).toMatchObject({ qrId: QR, expiresAt: 1_765_000_000 });
    expect(parsed && signer.matches(parsed, SALE)).toBe(true);
    // The same signature for another sale or with another key does not match.
    expect(parsed && signer.matches(parsed, QR)).toBe(false);
    expect(
      parsed && new SaleQrSigner(Buffer.alloc(32, 8)).matches(parsed, SALE),
    ).toBe(false);
    expect(tokenHash(token)).toHaveLength(32);
  });

  it('reads only well-formed tokens', () => {
    const token = signer.token(QR, SALE, 1_765_000_000);
    for (const bad of [
      undefined,
      42,
      '',
      `${token}.`,
      token.replace(QR, 'x'.repeat(36)),
      token.slice(1),
    ]) {
      expect(signer.parse(bad)).toBeNull();
    }
  });

  it('keeps phone codes only as hashes tied to their sale', () => {
    expect(
      signer.codeHash(SALE, '1234').equals(signer.codeHash(SALE, '1234')),
    ).toBe(true);
    expect(
      signer.codeHash(SALE, '1234').equals(signer.codeHash(QR, '1234')),
    ).toBe(false);
  });

  it('needs a 32-byte key', () => {
    expect(() => new SaleQrSigner(Buffer.alloc(16))).toThrow('32 bytes');
    expect(() => qrKeyFrom({})).toThrow('VERIFICATION_QR_KEY');
    expect(
      qrKeyFrom({
        VERIFICATION_QR_KEY: Buffer.alloc(32, 1).toString('base64'),
      }),
    ).toHaveLength(32);
  });
});

describe('sale codes', () => {
  it('sends the code with the shop name by SMS, then WhatsApp, and fails when nothing takes it', async () => {
    const send = vi
      .fn()
      .mockResolvedValueOnce({ status: 'sent' })
      .mockResolvedValueOnce({ status: 'failed' });
    const sender = new NotificationsSaleCode({
      send,
    } as unknown as NotificationsService);
    await sender.send('+2348031234567', '4821', {
      shop: 'Mama Ngozi Provisions',
    });
    expect(send).toHaveBeenCalledWith(
      { phone: '+2348031234567' },
      'sale_code',
      { code: '4821', shop: 'Mama Ngozi Provisions' },
      ['sms', 'whatsapp'],
    );
    await expect(
      sender.send('+2348031234567', '4821', { shop: 'x' }),
    ).rejects.toThrow('reached no channel');
    expect(TEMPLATES.sale_code.secret).toEqual(['code']);
  });

  it('keeps the last code in the fake', async () => {
    const fake = new FakeSaleCodeSender();
    await fake.send('+2348031234567', '0042', { shop: 'Iya Basira' });
    expect([
      fake.lastCode('+2348031234567'),
      fake.lastShop('+2348031234567'),
    ]).toEqual(['0042', 'Iya Basira']);
  });
});
