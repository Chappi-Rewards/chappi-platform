import type { Pool } from 'pg';
import { render, TEMPLATES, type Template } from './templates.js';

export interface InboxMessage {
  id: string;
  title: string;
  message: string;
  createdAt: string;
  read: boolean;
}

// Headings shown above each in-app message, by template.
const TITLES: Record<string, string> = {
  sale_receipt: 'Points earned',
};

// The shopper's in-app messages: everything queued for them with the in-app channel (receipts
// first among them), newest first, with an unread count.
export class Inbox {
  constructor(
    private readonly pool: Pool,
    private readonly templates: Record<string, Template> = TEMPLATES,
  ) {}

  async list(userId: string, limit = 50): Promise<{ items: InboxMessage[]; unread: number }> {
    const rows = await this.pool.query<{ id: string; template_key: string; data: Record<string, string>; created_at: Date; read_at: Date | null }>(
      `SELECT id, template_key, data, created_at, read_at FROM notify.messages
       WHERE recipient_user_id = $1 AND 'in_app' = ANY(channels)
       ORDER BY created_at DESC, id DESC LIMIT $2`,
      [userId, Math.min(100, Math.max(1, limit))],
    );
    const unread = await this.unread(userId);
    const items: InboxMessage[] = [];
    for (const row of rows.rows) {
      const template = this.templates[row.template_key];
      if (!template?.bodies.in_app) continue;
      items.push({
        id: row.id,
        title: TITLES[row.template_key] ?? 'Chappi',
        message: render(template, 'in_app', row.data),
        createdAt: row.created_at.toISOString(),
        read: row.read_at !== null,
      });
    }
    return { items, unread };
  }

  async unread(userId: string): Promise<number> {
    const found = await this.pool.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM notify.messages
       WHERE recipient_user_id = $1 AND 'in_app' = ANY(channels) AND read_at IS NULL`,
      [userId],
    );
    return found.rows[0].n;
  }

  async markAllRead(userId: string): Promise<{ unread: number }> {
    await this.pool.query(
      `UPDATE notify.messages SET read_at = now()
       WHERE recipient_user_id = $1 AND 'in_app' = ANY(channels) AND read_at IS NULL`,
      [userId],
    );
    return { unread: 0 };
  }
}
