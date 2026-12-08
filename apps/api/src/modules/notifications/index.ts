// Notifications' public interface. Other modules and the app shell import only from here.
export { FakeChannel, type Channel, type ChannelAdapter, type Contact, type Outgoing } from './channels.js';
export {
  NotificationsService,
  type ContactBook,
  type NotificationsDependencies,
  type Recipient,
  type SendResult,
} from './notifications.service.js';
export { NotificationsSendCode } from './send-code.js';
export { TEMPLATES, type Template } from './templates.js';
