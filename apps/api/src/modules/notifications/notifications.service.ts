import type { Pool } from 'pg';
import type { Channel, ChannelAdapter, Contact } from './channels.js';
import { masked, render, TEMPLATES, type Template } from './templates.js';

// Who a message is for: a user, found through the contact book, or a bare phone for someone
// who has no account yet (sign-in codes).
export type Recipient = { userId: string } | { phone: string };

export interface ContactBook {
  contactOf(userId: string): Promise<Contact | null>;
}

export interface NotificationsDependencies {
  pool: Pool;
  adapters: ChannelAdapter[];
  contacts: ContactBook;
  // The keyed hash Identity uses for phones, so the log never holds a phone number.
  phoneKey: (phone: string) => Buffer;
  templates?: Record<string, Template>;
}

export interface SendResult {
  messageId: string;
  status: 'sent' | 'failed';
  channel: Channel | null;
}

function timeout(seconds: number): Promise<never> {
  return new Promise((_, reject) => {
    const timer = setTimeout(() => reject(new Error(`no answer in ${seconds} seconds`)), seconds * 1000);
    timer.unref();
  });
}

// One way to send anything: the channels are tried in order, each given the template's
// timeout, until one takes the message. Every message and every attempt is logged with its
// final status. Sending happens outside any request transaction, as it reaches providers.
export class NotificationsService {
  private readonly adapters = new Map<Channel, ChannelAdapter>();
  private readonly templates: Record<string, Template>;

  constructor(private readonly deps: NotificationsDependencies) {
    for (const adapter of deps.adapters) this.adapters.set(adapter.channel, adapter);
    this.templates = deps.templates ?? TEMPLATES;
  }

  async send(
    recipient: Recipient,
    templateKey: string,
    data: Record<string, string>,
    channels: Channel[],
  ): Promise<SendResult> {
    const template = this.templates[templateKey];
    if (!template) throw new Error(`Unknown template ${templateKey}`);
    if (channels.length === 0) throw new Error('A message needs at least one channel');
    const userId = 'userId' in recipient ? recipient.userId : null;
    const contact: Contact =
      'phone' in recipient ? { phone: recipient.phone } : ((await this.deps.contacts.contactOf(recipient.userId)) ?? {});
    const message = await this.deps.pool.query<{ id: string }>(
      `INSERT INTO notify.messages (recipient_user_id, recipient_hash, template_key, data, channels)
       VALUES ($1, $2, $3, $4, $5) RETURNING id`,
      [
        userId,
        'phone' in recipient ? this.deps.phoneKey(recipient.phone) : null,
        templateKey,
        JSON.stringify(masked(template, data)),
        channels,
      ],
    );
    const messageId = message.rows[0].id;

    for (const channel of channels) {
      const outcome = await this.attempt(messageId, template, channel, contact, data, userId);
      if (outcome) return { messageId, status: 'sent', channel };
    }
    return { messageId, status: 'failed', channel: null };
  }

  private async attempt(
    messageId: string,
    template: Template,
    channel: Channel,
    contact: Contact,
    data: Record<string, string>,
    userId: string | null,
  ): Promise<boolean> {
    const log = (provider: string, status: 'sent' | 'failed', ref: string | null, error: string | null) =>
      this.deps.pool.query(
        `INSERT INTO notify.deliveries (message_id, channel, provider, provider_ref, status, final_at, error)
         VALUES ($1, $2, $3, $4, $5, now(), $6)`,
        [messageId, channel, provider, ref, status, error],
      );
    if (template.bodies[channel] === undefined) {
      await log('none', 'failed', null, `no ${channel} text`);
      return false;
    }
    if (channel === 'in_app') {
      // The notification centre reads the message itself; it needs an account to show it in.
      if (!userId) {
        await log('chappi', 'failed', null, 'no account');
        return false;
      }
      await log('chappi', 'sent', messageId, null);
      return true;
    }
    const adapter = this.adapters.get(channel);
    const reachable = channel === 'push' ? (contact.pushTokens?.length ?? 0) > 0 : Boolean(contact.phone);
    if (!adapter || !reachable) {
      await log(adapter?.provider ?? 'none', 'failed', null, adapter ? 'no address' : 'no adapter');
      return false;
    }
    try {
      const text = render(template, channel, data);
      const accepted = await Promise.race([
        adapter.send({ to: contact, text, template: template.key, data }),
        timeout(template.timeoutSeconds),
      ]);
      await log(accepted.provider ?? adapter.provider, 'sent', accepted.providerRef, null);
      return true;
    } catch (error) {
      await log(adapter.provider, 'failed', null, error instanceof Error ? error.message : String(error));
      return false;
    }
  }
}
