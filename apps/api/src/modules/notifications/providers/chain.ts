import type { ChannelAdapter, Outgoing } from '../channels.js';

// Several providers for one channel, tried in order: Termii, then Africa's Talking for SMS.
// Each send reports the provider that took the message, for the delivery log.
export class ProviderChain implements ChannelAdapter {
  readonly channel: ChannelAdapter['channel'];
  readonly provider: string;

  constructor(private readonly providers: ChannelAdapter[]) {
    if (providers.length === 0) throw new Error('A provider chain needs a provider');
    if (providers.some((p) => p.channel !== providers[0].channel)) throw new Error('One channel per chain');
    this.channel = providers[0].channel;
    this.provider = providers.map((p) => p.provider).join('+');
  }

  async send(message: Outgoing): Promise<{ providerRef: string; provider: string }> {
    const errors: string[] = [];
    for (const provider of this.providers) {
      try {
        const taken = await provider.send(message);
        return { providerRef: taken.providerRef, provider: taken.provider ?? provider.provider };
      } catch (error) {
        errors.push(`${provider.provider}: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    throw new Error(errors.join('; '));
  }
}
