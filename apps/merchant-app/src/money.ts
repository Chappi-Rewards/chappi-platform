// A naira amount as typed (1100, 1,100, ₦1,100.50) to whole kobo, without floating point:
// money is always an integer number of kobo. Null for anything else.
export function nairaToKobo(typed: string): number | null {
  const clean = typed.replace(/[₦,\s]/g, '');
  const match = /^(\d{1,9})(?:\.(\d{1,2}))?$/.exec(clean);
  if (!match) return null;
  const kobo = Number(match[1]) * 100 + Number((match[2] ?? '').padEnd(2, '0'));
  return kobo;
}

// Kobo back to what a shop types: 110000 -> "1100", 110050 -> "1100.50".
export function koboToTyped(kobo: number): string {
  const naira = Math.floor(kobo / 100);
  const rest = kobo % 100;
  return rest === 0
    ? String(naira)
    : `${naira}.${String(rest).padStart(2, '0')}`;
}

// A whole count of units as typed, or null.
export function toUnits(typed: string): number | null {
  const clean = typed.replace(/[,\s]/g, '');
  return /^\d{1,6}$/.test(clean) ? Number(clean) : null;
}
