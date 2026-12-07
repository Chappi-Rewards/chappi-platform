import type { ChappiApi } from '../../../packages/contracts/src/client.js';
import type { components } from '../../../packages/contracts/src/schema.js';

export type Ticket = components['schemas']['SupportTicket'];

// Help from Chappi support inside the app: one conversation per question.
export class Support {
  constructor(
    private readonly api: ChappiApi,
    readonly storeId: string,
    private readonly newId: () => string,
  ) {}

  async tickets(): Promise<Ticket[] | null> {
    const { data } = await this.api.GET('/v1/support/tickets');
    return data ? data.items : null;
  }

  // The first message opens the conversation; its opening words become the subject support sees.
  async ask(text: string): Promise<Ticket | 'too_short' | null> {
    const words = text.trim();
    if (words.length < 3) return 'too_short';
    const subject = words.length > 80 ? `${words.slice(0, 77)}...` : words;
    const { data } = await this.api.POST('/v1/support/tickets', {
      params: { header: { 'Idempotency-Key': this.newId() } },
      body: { subject, text: words, storeId: this.storeId },
    });
    return data ?? null;
  }

  async reply(
    ticketId: string,
    text: string,
  ): Promise<Ticket | 'too_short' | null> {
    const words = text.trim();
    if (!words) return 'too_short';
    const { data } = await this.api.POST(
      '/v1/support/tickets/{ticketId}/messages',
      {
        params: {
          path: { ticketId },
          header: { 'Idempotency-Key': this.newId() },
        },
        body: { text: words },
      },
    );
    return data ?? null;
  }
}
