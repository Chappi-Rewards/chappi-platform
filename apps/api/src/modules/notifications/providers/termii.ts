import { refused, type ChannelAdapter, type Fetch, type Outgoing } from '../channels.js';

// Termii SMS on the DND route, so codes reach numbers on the do-not-disturb list
// (POST {base}/api/sms/send, api_key in the body).
export interface TermiiSettings {
  apiKey: string;
  senderId: string;
  baseUrl: string;
}

export class TermiiSms implements ChannelAdapter {
  readonly channel = 'sms' as const;
  readonly provider = 'termii';

  constructor(
    private readonly settings: TermiiSettings,
    private readonly fetchFn: Fetch = fetch,
  ) {}

  async send(message: Outgoing): Promise<{ providerRef: string }> {
    const response = await this.fetchFn(`${this.settings.baseUrl}/api/sms/send`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        api_key: this.settings.apiKey,
        to: (message.to.phone ?? '').replace(/^\+/, ''),
        from: this.settings.senderId,
        sms: message.text,
        type: 'plain',
        channel: 'dnd',
      }),
    });
    if (!response.ok) throw await refused(this.provider, response);
    const body = (await response.json()) as { message_id?: string | number };
    if (body.message_id === undefined) throw new Error('termii gave no message_id');
    return { providerRef: String(body.message_id) };
  }
}
