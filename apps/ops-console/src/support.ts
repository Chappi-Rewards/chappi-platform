import type { ChappiApi } from '../../../packages/contracts/src/client.js';
import type { components } from '../../../packages/contracts/src/schema.js';

export type Ticket = components['schemas']['SupportTicket'];
export type TicketDetail = components['schemas']['SupportTicketDetail'];
export type TicketStatus = Ticket['status'];

// The support inbox: every conversation from shops, shoppers and distributors.
export class SupportDesk {
  constructor(
    private readonly api: ChappiApi,
    private readonly newId: () => string,
  ) {}

  async inbox(status: TicketStatus): Promise<Ticket[] | null> {
    const { data } = await this.api.GET('/v1/ops/support/tickets', {
      params: { query: { status } },
    });
    return data ? data.items : null;
  }

  // The ticket with the shop it is about, for the side panel.
  async ticket(id: string): Promise<TicketDetail | null> {
    const { data } = await this.api.GET('/v1/ops/support/tickets/{ticketId}', {
      params: { path: { ticketId: id } },
    });
    return data ?? null;
  }

  async reply(id: string, text: string): Promise<Ticket | 'too_short' | null> {
    if (!text.trim()) return 'too_short';
    const { data } = await this.api.POST(
      '/v1/support/tickets/{ticketId}/messages',
      {
        params: {
          path: { ticketId: id },
          header: { 'Idempotency-Key': this.newId() },
        },
        body: { text: text.trim() },
      },
    );
    return data ?? null;
  }

  // Closes the ticket with what was done, which goes into the audit log.
  async resolve(
    id: string,
    note: string,
  ): Promise<Ticket | 'too_short' | null> {
    if (note.trim().length < 3) return 'too_short';
    const { data } = await this.api.POST(
      '/v1/ops/support/tickets/{ticketId}/resolve',
      {
        params: {
          path: { ticketId: id },
          header: { 'Idempotency-Key': this.newId() },
        },
        body: { note: note.trim() },
      },
    );
    return data ?? null;
  }
}

// Minutes a customer has waited for an answer, or null once support has replied.
export function waitingMinutes(ticket: Ticket, now: number): number | null {
  return ticket.waitingSince
    ? Math.max(0, Math.floor((now - Date.parse(ticket.waitingSince)) / 60000))
    : null;
}
