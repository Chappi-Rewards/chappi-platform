import type { Biller } from './api.js';
import { internationalPhone } from './phone.js';

// What the shopper types for each kind of biller, as the API wants it; null when it is not valid.
export function customerIdFor(
  format: Biller['customerIdFormat'],
  typed: string,
): string | null {
  if (format === 'phone') return internationalPhone(typed);
  const digits = typed.replace(/\D/g, '');
  const length = format === 'meter' ? 11 : 10;
  return digits.length === length ? digits : null;
}
