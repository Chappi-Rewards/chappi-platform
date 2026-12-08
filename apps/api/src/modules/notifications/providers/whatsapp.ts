import { refused, type ChannelAdapter, type Fetch, type Outgoing } from '../channels.js';

// Meta WhatsApp Business Cloud API (POST graph.facebook.com/{version}/{phone number id}/messages).
// Business-started messages must use templates Meta approved; a Chappi template without one is
// refused here, so the next channel is tried.
export interface WhatsAppSettings {
  phoneNumberId: string;
  accessToken: string;
  apiVersion: string;
  // Chappi template key to the approved WhatsApp template name and language.
  templates: Record<string, { name: string; language: string }>;
}

// Authentication templates take the code in the body and again in the copy-code button.
function components(template: string, data: Record<string, string>) {
  if (template === 'sign_in_code') {
    const code = [{ type: 'text', text: data.code }];
    return [
      { type: 'body', parameters: code },
      { type: 'button', sub_type: 'url', index: '0', parameters: code },
    ];
  }
  return [];
}

export class WhatsAppCloud implements ChannelAdapter {
  readonly channel = 'whatsapp' as const;
  readonly provider = 'whatsapp_cloud';

  constructor(
    private readonly settings: WhatsAppSettings,
    private readonly fetchFn: Fetch = fetch,
  ) {}

  async send(message: Outgoing): Promise<{ providerRef: string }> {
    const approved = this.settings.templates[message.template];
    if (!approved) throw new Error(`no approved WhatsApp template for ${message.template}`);
    const url = `https://graph.facebook.com/${this.settings.apiVersion}/${this.settings.phoneNumberId}/messages`;
    const response = await this.fetchFn(url, {
      method: 'POST',
      headers: { Authorization: `Bearer ${this.settings.accessToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        to: (message.to.phone ?? '').replace(/^\+/, ''),
        type: 'template',
        template: {
          name: approved.name,
          language: { code: approved.language },
          components: components(message.template, message.data),
        },
      }),
    });
    if (!response.ok) throw await refused(this.provider, response);
    const body = (await response.json()) as { messages?: { id?: string }[] };
    const id = body.messages?.[0]?.id;
    if (!id) throw new Error('whatsapp gave no message id');
    return { providerRef: id };
  }
}
