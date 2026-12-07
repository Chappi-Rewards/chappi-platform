// Shops type numbers the local way (0803 412 7781); the API takes +234 and 10 digits.
export function toInternational(typed: string): string | null {
  const digits = typed.replace(/[\s-]/g, '');
  if (/^\+234[0-9]{10}$/.test(digits)) return digits;
  if (/^234[0-9]{10}$/.test(digits)) return `+${digits}`;
  if (/^0[0-9]{10}$/.test(digits)) return `+234${digits.slice(1)}`;
  return null;
}

// +2348034127781 -> 0803 412 7781, as Nigerians write it.
export function toLocal(international: string): string {
  const local = `0${international.slice(4)}`;
  return `${local.slice(0, 4)} ${local.slice(4, 7)} ${local.slice(7)}`;
}
