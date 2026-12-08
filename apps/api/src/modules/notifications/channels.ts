// The channels a message can go by, and the adapter each provider implements. The service sees
// only ChannelAdapter; which provider stands behind each channel is chosen at startup.
export type Channel = 'push' | 'sms' | 'whatsapp' | 'in_app';

export interface Contact {
  phone?: string;
  pushTokens?: string[];
}

export interface Outgoing {
  to: Contact;
  text: string;
  template: string;
  // The template's values, for providers that fill their own approved template (WhatsApp).
  data: Record<string, string>;
}

// How providers reach the network; tests pass their own.
export type Fetch = typeof fetch;

// A provider's answer that is not a success, with what it said, for the delivery log.
export async function refused(provider: string, response: Response): Promise<Error> {
  const body = (await response.text()).slice(0, 300);
  return new Error(`${provider} answered ${response.status}: ${body}`);
}

export interface ChannelAdapter {
  readonly channel: Exclude<Channel, 'in_app'>;
  readonly provider: string;
  // Resolves once the provider has accepted the message, with its reference (and, for a chain,
  // which provider took it); rejects if not.
  send(message: Outgoing): Promise<{ providerRef: string; provider?: string }>;
}

// For tests and development: records what it is given, and can be told to fail or stall.
export class FakeChannel implements ChannelAdapter {
  readonly provider: string;
  readonly sent: Outgoing[] = [];
  failWith: string | null = null;
  delayMs = 0;
  private next = 1;

  constructor(readonly channel: Exclude<Channel, 'in_app'>) {
    this.provider = `fake-${channel}`;
  }

  async send(message: Outgoing): Promise<{ providerRef: string }> {
    if (this.delayMs > 0) await new Promise((resolve) => setTimeout(resolve, this.delayMs));
    if (this.failWith) throw new Error(this.failWith);
    this.sent.push(message);
    return { providerRef: `${this.provider}-${this.next++}` };
  }
}
