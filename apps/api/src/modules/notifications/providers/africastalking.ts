import { refused, type ChannelAdapter, type Fetch, type Outgoing } from '../channels.js';

// Africa's Talking bulk SMS (POST {base}/version1/messaging/bulk, form fields, apiKey header).
// A recipient status of 100 Processed, 101 Sent or 102 Queued means it was taken.
export interface AfricasTalkingSettings {
  username: string;
  apiKey: string;
  senderId: string;
  baseUrl: string;
}

const TAKEN = new Set([100, 101, 102]);

export class AfricasTalkingSms implements ChannelAdapter {
  readonly channel = 'sms' as const;
  readonly provider = 'africastalking';

  constructor(
    private readonly settings: AfricasTalkingSettings,
    private readonly fetchFn: Fetch = fetch,
  ) {}

  async send(message: Outgoing): Promise<{ providerRef: string }> {
    const form = new URLSearchParams({
      username: this.settings.username,
      phoneNumber: message.to.phone ?? '',
      message: message.text,
      senderId: this.settings.senderId,
      bulkSMSMode: '1',
    });
    const response = await this.fetchFn(`${this.settings.baseUrl}/version1/messaging/bulk`, {
      method: 'POST',
      headers: {
        apiKey: this.settings.apiKey,
        Accept: 'application/json',
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: form.toString(),
    });
    if (!response.ok) throw await refused(this.provider, response);
    const body = (await response.json()) as {
      SMSMessageData?: { Recipients?: { statusCode?: number; status?: string; messageId?: string }[] };
    };
    const recipient = body.SMSMessageData?.Recipients?.[0];
    if (!recipient || !TAKEN.has(recipient.statusCode ?? 0) || !recipient.messageId) {
      throw new Error(`africastalking refused: ${recipient?.status ?? 'no recipient'}`);
    }
    return { providerRef: recipient.messageId };
  }
}
