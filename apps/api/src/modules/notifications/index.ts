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
