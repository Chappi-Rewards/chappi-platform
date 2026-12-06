// One helper for every number, date and naira amount a user sees.
// Money is an integer number of kobo; dates are shown in West Africa Time.
export const TIME_ZONE = 'Africa/Lagos';
const FALLBACK_LOCALE = 'en-NG';

function group(whole: bigint): string {
  return whole.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

function toBigInt(value: number | bigint, what: string): bigint {
  if (typeof value === 'bigint') return value;
  if (!Number.isSafeInteger(value))
    throw new RangeError(`${what} must be a whole number, got ${value}`);
  return BigInt(value);
}

// 125000 kobo -> "₦1,250"; 125050 kobo -> "₦1,250.50"; -5000 kobo -> "-₦50".
export function formatNaira(kobo: number | bigint): string {
  const value = toBigInt(kobo, 'Kobo');
  const negative = value < 0n;
  const abs = negative ? -value : value;
  const naira = abs / 100n;
  const rest = abs % 100n;
  const cents = rest === 0n ? '' : `.${rest.toString().padStart(2, '0')}`;
  return `${negative ? '-' : ''}₦${group(naira)}${cents}`;
}

// Whole numbers with comma grouping: 18240 -> "18,240".
export function formatCount(count: number | bigint): string {
  const value = toBigInt(count, 'Count');
  return value < 0n ? `-${group(-value)}` : group(value);
}

// Basis points as a percentage: 250 -> "2.5%".
export function formatBps(bps: number): string {
  if (!Number.isSafeInteger(bps))
    throw new RangeError(`Basis points must be a whole number, got ${bps}`);
  const whole = Math.trunc(bps / 100);
  const rest = Math.abs(bps % 100);
  const decimals =
    rest === 0 ? '' : `.${String(rest).padStart(2, '0').replace(/0$/, '')}`;
  return `${bps < 0 && whole === 0 ? '-' : ''}${whole}${decimals}%`;
}

function supported(locale: string): string {
  return Intl.DateTimeFormat.supportedLocalesOf([locale]).length > 0
    ? locale
    : FALLBACK_LOCALE;
}

export type DateStyle = 'date' | 'time' | 'dateTime';

const OPTIONS: Record<DateStyle, Intl.DateTimeFormatOptions> = {
  date: { day: 'numeric', month: 'short', year: 'numeric' },
  time: { hour: 'numeric', minute: '2-digit' },
  dateTime: {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  },
};

export function formatDate(
  value: Date | string,
  locale: string,
  style: DateStyle = 'date',
): string {
  const date = typeof value === 'string' ? new Date(value) : value;
  if (Number.isNaN(date.getTime()))
    throw new RangeError(`Not a date: ${String(value)}`);
  return new Intl.DateTimeFormat(supported(locale), {
    ...OPTIONS[style],
    timeZone: TIME_ZONE,
  }).format(date);
}
