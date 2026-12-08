import type { Pool, PoolClient } from 'pg';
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

  // Queues a message in the caller's transaction, for event consumers that may only write to the
  // database. In-app messages show at once; other channels wait for sendQueued. Templates with
  // secrets (codes) are sent at once with send(), never queued.
  async queue(
    client: PoolClient,
    userId: string,
    templateKey: string,
    data: Record<string, string>,
    channels: Channel[],
  ): Promise<string> {
    const template = this.templates[templateKey];
    if (!template) throw new Error(`Unknown template ${templateKey}`);
    if (template.secret.length > 0) throw new Error(`${templateKey} holds a secret and is never queued`);
    if (channels.length === 0) throw new Error('A message needs at least one channel');
    const message = await client.query<{ id: string }>(
      `INSERT INTO notify.messages (recipient_user_id, template_key, data, channels) VALUES ($1, $2, $3, $4) RETURNING id`,
      [userId, templateKey, JSON.stringify(data), channels],
    );
    const messageId = message.rows[0].id;
    for (const channel of channels) {
      if (channel === 'in_app') {
        await client.query(
          `INSERT INTO notify.deliveries (message_id, channel, provider, provider_ref, status, final_at)
           VALUES ($1, 'in_app', 'chappi', $2, 'sent', now())`,
          [messageId, messageId],
        );
      } else {
        await client.query(
          `INSERT INTO notify.deliveries (message_id, channel, provider, status) VALUES ($1, $2, $3, 'queued')`,
          [messageId, channel, this.adapters.get(channel)?.provider ?? 'none'],
        );
      }
    }
    return messageId;
  }

  // Sends queued deliveries, oldest first; a scheduled worker runs it. Returns how many it tried.
  async sendQueued(limit = 50): Promise<number> {
    const client = await this.deps.pool.connect();
    try {
      await client.query('BEGIN');
      const queued = await client.query<{
        id: string;
        channel: Exclude<Channel, 'in_app'>;
        user_id: string | null;
        template_key: string;
        data: Record<string, string>;
      }>(
        `SELECT d.id, d.channel, m.recipient_user_id AS user_id, m.template_key, m.data
         FROM notify.deliveries d JOIN notify.messages m ON m.id = d.message_id
         WHERE d.status = 'queued' ORDER BY d.attempted_at, d.id LIMIT $1 FOR UPDATE OF d SKIP LOCKED`,
        [limit],
      );
      for (const row of queued.rows) {
        const finish = (status: 'sent' | 'failed', provider: string, ref: string | null, error: string | null) =>
          client.query(
            `UPDATE notify.deliveries SET status = $2, provider = $3, provider_ref = $4, error = $5, final_at = now(), attempted_at = now()
             WHERE id = $1`,
            [row.id, status, provider, ref, error],
          );
        const template = this.templates[row.template_key];
        const adapter = this.adapters.get(row.channel);
        const contact = row.user_id ? ((await this.deps.contacts.contactOf(row.user_id)) ?? {}) : {};
        const reachable = row.channel === 'push' ? (contact.pushTokens?.length ?? 0) > 0 : Boolean(contact.phone);
        if (!template || !adapter || !reachable || template.bodies[row.channel] === undefined) {
          await finish('failed', adapter?.provider ?? 'none', null, !adapter ? 'no adapter' : !reachable ? 'no address' : 'no text');
          continue;
        }
        try {
          const accepted = await Promise.race([
            adapter.send({ to: contact, text: render(template, row.channel, row.data), template: template.key, data: row.data }),
            timeout(template.timeoutSeconds),
          ]);
          await finish('sent', accepted.provider ?? adapter.provider, accepted.providerRef, null);
        } catch (error) {
          await finish('failed', adapter.provider, null, error instanceof Error ? error.message : String(error));
        }
      }
      await client.query('COMMIT');
      return queued.rows.length;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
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
