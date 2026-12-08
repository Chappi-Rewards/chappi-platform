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
}

export interface ChannelAdapter {
  readonly channel: Exclude<Channel, 'in_app'>;
  readonly provider: string;
  // Resolves once the provider has accepted the message, with its reference; rejects if not.
  send(message: Outgoing): Promise<{ providerRef: string }>;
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
