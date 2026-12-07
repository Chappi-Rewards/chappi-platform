// A whole count as typed (1,200 or 20), or null.
export function toUnits(typed: string): number | null {
  const clean = typed.replace(/[,\s]/g, '');
  return /^\d{1,6}$/.test(clean) ? Number(clean) : null;
}
