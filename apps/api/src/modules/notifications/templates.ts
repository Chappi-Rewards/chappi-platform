import {
  NOTIFY_CODE_CHANNEL_TIMEOUT_SECONDS,
  NOTIFY_QUEUED_CHANNEL_TIMEOUT_SECONDS,
} from '../../../../../packages/config/params.js';
import type { Channel } from './channels.js';

// Message templates, in English, with {placeholders}. Fields listed as secret are never stored:
// the delivery log keeps the message with those fields masked.
export interface Template {
  key: string;
  timeoutSeconds: number;
  secret: string[];
  bodies: Partial<Record<Channel, string>>;
}

export const TEMPLATES: Record<string, Template> = {
  sign_in_code: {
    key: 'sign_in_code',
    timeoutSeconds: NOTIFY_CODE_CHANNEL_TIMEOUT_SECONDS,
    secret: ['code'],
    bodies: {
      sms: 'Your Chappi code is {code}. It expires in 5 minutes. Never share it with anyone.',
      whatsapp: 'Your Chappi code is {code}. It expires in 5 minutes. Never share it with anyone.',
      push: 'Your Chappi code is {code}.',
    },
  },
  sale_receipt: {
    key: 'sale_receipt',
    timeoutSeconds: NOTIFY_QUEUED_CHANNEL_TIMEOUT_SECONDS,
    secret: [],
    bodies: {
      in_app: 'You earned {points} points at {shop}. Your balance is {balance} points.',
      push: 'You earned {points} points at {shop}. Your balance is {balance} points.',
    },
  },
  sale_code: {
    key: 'sale_code',
    timeoutSeconds: NOTIFY_CODE_CHANNEL_TIMEOUT_SECONDS,
    secret: ['code'],
    bodies: {
      sms: 'Your Chappi code for your purchase at {shop} is {code}. Read it to the cashier to earn your points.',
      whatsapp: 'Your Chappi code for your purchase at {shop} is {code}. Read it to the cashier to earn your points.',
    },
  },
};

export function render(template: Template, channel: Channel, data: Record<string, string>): string {
  const body = template.bodies[channel];
  if (body === undefined) throw new Error(`Template ${template.key} has no ${channel} text`);
  return body.replace(/\{(\w+)\}/g, (_, name: string) => {
    const value = data[name];
    if (value === undefined) throw new Error(`Template ${template.key} needs ${name}`);
    return value;
  });
}

export function masked(template: Template, data: Record<string, string>): Record<string, string> {
  return Object.fromEntries(
    Object.entries(data).map(([name, value]) => [name, template.secret.includes(name) ? '***' : value]),
  );
}
