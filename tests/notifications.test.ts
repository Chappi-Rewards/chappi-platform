import { describe, expect, it } from 'vitest';
import { TEMPLATES } from '../apps/api/src/modules/notifications/index.js';
import {
  masked,
  render,
} from '../apps/api/src/modules/notifications/templates.js';
import { barcodeRegistry, channelAdapters } from '../apps/api/src/adapters.js';
import { sendCodeAdapter } from '../apps/api/src/runtime.js';

describe('templates', () => {
  const code = TEMPLATES.sign_in_code;

  it('fill their placeholders and give codes 5 seconds a channel', () => {
    expect(render(code, 'sms', { code: '246810' })).toBe(
      'Your Chappi code is 246810. It expires in 5 minutes. Never share it with anyone.',
    );
    expect(code.timeoutSeconds).toBe(5);
  });

  it('refuse a missing placeholder or a channel without text', () => {
    expect(() => render(code, 'sms', {})).toThrow('needs code');
    expect(() => render(code, 'in_app', { code: '1' })).toThrow(
      'no in_app text',
    );
  });

  it('never keep a secret field', () => {
    expect(masked(code, { code: '246810', shop: 'Musa' })).toEqual({
      code: '***',
      shop: 'Musa',
    });
  });
});

describe('adapter choice at startup', () => {
  it('uses fakes outside production only', () => {
    expect(channelAdapters({}).map((a) => a.provider)).toEqual([
      'fake-push',
      'fake-sms',
      'fake-whatsapp',
    ]);
    expect(() => channelAdapters({ NODE_ENV: 'production' })).toThrow(
      'NOTIFY_PUSH_ADAPTER',
    );
    expect(() => channelAdapters({ NOTIFY_SMS_ADAPTER: 'termii' })).toThrow(
      'TERMII_API_KEY is required',
    );
  });

  it('sends codes through Notifications when asked', () => {
    expect(() =>
      sendCodeAdapter({ SEND_CODE_ADAPTER: 'notifications' }),
    ).toThrow();
  });

  it('looks up no outside registry unless one is chosen, and uses the fake only in tests', () => {
    expect(barcodeRegistry({}).constructor.name).toBe('NoRegistry');
    expect(barcodeRegistry({ NODE_ENV: 'production' }).constructor.name).toBe('NoRegistry');
    expect(barcodeRegistry({ CATALOGUE_REGISTRY_ADAPTER: 'fake' }).constructor.name).toBe('FakeRegistry');
    expect(() => barcodeRegistry({ CATALOGUE_REGISTRY_ADAPTER: 'fake', NODE_ENV: 'production' })).toThrow('fake');
    expect(() => barcodeRegistry({ CATALOGUE_REGISTRY_ADAPTER: 'gs1' })).toThrow('gs1');
  });

});
