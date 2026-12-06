import en from '../packs/en.json' with { type: 'json' };
import ha from '../packs/ha.json' with { type: 'json' };
import { formatCount } from './format.mjs';

// English is the base pack: it defines every key. Any other pack is added as data,
// with the same keys; an empty value falls back to English until it is translated.
export type MessageKey = keyof typeof en.strings;
export type Plural = { one: string; other: string };
export type Message = string | Plural;
export interface LanguagePack {
  meta: { code: string; name: string; locale: string };
  strings: Partial<Record<MessageKey, Message>>;
}
export type Values = Record<string, string | number>;

export const BASE_PACK: LanguagePack = en;
export const BUNDLED_PACKS: readonly LanguagePack[] = [en, ha];

// Saves the chosen language against the user's account, so it follows them across devices.
export interface LanguagePreferenceAdapter {
  load(): Promise<string | null>;
  save(code: string): Promise<void>;
}

function isPlural(message: Message): message is Plural {
  return typeof message === 'object' && message !== null;
}

function isEmpty(message: Message | undefined): boolean {
  if (message === undefined) return true;
  return isPlural(message)
    ? message.one === '' || message.other === ''
    : message === '';
}

function show(value: string | number): string {
  return typeof value === 'number' && Number.isSafeInteger(value)
    ? formatCount(value)
    : String(value);
}

function fill(text: string, values: Values): string {
  return text.replace(/\{(\w+)\}/g, (match, name: string) =>
    Object.prototype.hasOwnProperty.call(values, name)
      ? show(values[name])
      : match,
  );
}

export function missingKeys(pack: LanguagePack): MessageKey[] {
  return (Object.keys(BASE_PACK.strings) as MessageKey[]).filter((key) =>
    isEmpty(pack.strings[key]),
  );
}

export function unknownKeys(pack: LanguagePack): string[] {
  return Object.keys(pack.strings).filter((key) => !(key in BASE_PACK.strings));
}

export class Translator {
  private readonly packs = new Map<string, LanguagePack>();
  private readonly listeners = new Set<(code: string) => void>();
  private current: LanguagePack = BASE_PACK;

  constructor(
    packs: readonly LanguagePack[] = BUNDLED_PACKS,
    private readonly preference?: LanguagePreferenceAdapter,
  ) {
    for (const pack of [BASE_PACK, ...packs]) this.addPack(pack);
  }

  addPack(pack: LanguagePack): void {
    const extra = unknownKeys(pack);
    if (extra.length > 0)
      throw new Error(
        `Pack ${pack.meta.code} has keys the base pack lacks: ${extra.join(', ')}`,
      );
    this.packs.set(pack.meta.code, pack);
  }

  languages(): { code: string; name: string }[] {
    return [...this.packs.values()].map(({ meta }) => ({
      code: meta.code,
      name: meta.name,
    }));
  }

  get language(): string {
    return this.current.meta.code;
  }

  get locale(): string {
    return this.current.meta.locale;
  }

  async restore(): Promise<void> {
    const saved = await this.preference?.load();
    if (saved && this.packs.has(saved)) this.apply(saved);
  }

  async setLanguage(code: string): Promise<void> {
    if (!this.packs.has(code))
      throw new RangeError(`No language pack for ${code}`);
    this.apply(code);
    await this.preference?.save(code);
  }

  subscribe(listener: (code: string) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  t(key: MessageKey, values: Values = {}): string {
    const own = this.current.strings[key];
    const message = isEmpty(own) ? BASE_PACK.strings[key] : own;
    if (message === undefined)
      throw new RangeError(`Unknown message key ${key}`);
    if (!isPlural(message)) return fill(message, values);
    const count = Number(values.count);
    if (!Number.isFinite(count))
      throw new RangeError(`Message ${key} needs a numeric count`);
    return fill(count === 1 ? message.one : message.other, values);
  }

  private apply(code: string): void {
    const pack = this.packs.get(code);
    if (!pack || pack === this.current) return;
    this.current = pack;
    for (const listener of this.listeners) listener(code);
  }
}
