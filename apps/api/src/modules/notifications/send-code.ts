import type { SendCode } from '../identity/index.js';
import type { SaleCodeSender } from '../verification/index.js';
import type { Channel } from './channels.js';
import type { NotificationsService } from './notifications.service.js';

// Identity's SendCode on top of Notifications: SMS first on the transactional route, then
// WhatsApp (partners.md: if SMS fails the code goes another way). A code that reaches no
// channel is an error, so the person is told to try again.
export class NotificationsSendCode implements SendCode {
  constructor(
    private readonly notifications: NotificationsService,
    private readonly channels: Channel[] = ['sms', 'whatsapp'],
  ) {}

  async send(phone: string, code: string): Promise<void> {
    const result = await this.notifications.send({ phone }, 'sign_in_code', { code }, this.channels);
    if (result.status !== 'sent') throw new Error('The sign-in code reached no channel');
  }
}

// Verification's SaleCodeSender: the till's one-time code for a shopper without the app, by SMS
// first, then WhatsApp.
export class NotificationsSaleCode implements SaleCodeSender {
  constructor(
    private readonly notifications: NotificationsService,
    private readonly channels: Channel[] = ['sms', 'whatsapp'],
  ) {}

  async send(phone: string, code: string, details: { shop: string }): Promise<void> {
    const result = await this.notifications.send({ phone }, 'sale_code', { code, shop: details.shop }, this.channels);
    if (result.status !== 'sent') throw new Error('The sale code reached no channel');
  }
}
