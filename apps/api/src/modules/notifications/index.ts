// Notifications' public interface. Other modules and the app shell import only from here.
export { FakeChannel, type Channel, type ChannelAdapter, type Contact, type Fetch, type Outgoing } from './channels.js';
export { AfricasTalkingSms } from './providers/africastalking.js';
export { ProviderChain } from './providers/chain.js';
export { FcmPush, type ServiceAccount } from './providers/fcm.js';
export { TermiiSms } from './providers/termii.js';
export { WhatsAppCloud } from './providers/whatsapp.js';
export {
  NotificationsService,
  type ContactBook,
  type NotificationsDependencies,
  type Recipient,
  type SendResult,
} from './notifications.service.js';
export { NotificationsSaleCode, NotificationsSendCode } from './send-code.js';
export { TEMPLATES, type Template } from './templates.js';
export { Inbox, type InboxMessage } from './inbox.js';

import { Module, type DynamicModule } from '@nestjs/common';
import type { Pool } from 'pg';
import { Inbox } from './inbox.js';
import { InboxController } from './inbox.controller.js';

@Module({})
export class NotificationsModule {}

// The shopper's in-app inbox routes.
export function inboxModule(pool: Pool): { module: DynamicModule; inbox: Inbox } {
  const inbox = new Inbox(pool);
  return {
    inbox,
    module: { module: NotificationsModule, controllers: [InboxController], providers: [{ provide: Inbox, useValue: inbox }] },
  };
}

