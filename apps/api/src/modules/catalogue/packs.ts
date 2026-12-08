// Barcodes and pack sizes as the catalogue stores them.

// A GTIN-8, 12, 13 or 14 with a correct check digit; anything else is a misread or a typo.
export function validGtin(gtin: string): boolean {
  if (!/^[0-9]{8}$|^[0-9]{12,14}$/.test(gtin)) return false;
  const digits = [...gtin].map(Number);
  const check = digits.pop() as number;
  const sum = digits.reverse().reduce((total, digit, i) => total + digit * (i % 2 === 0 ? 3 : 1), 0);
  return (10 - (sum % 10)) % 10 === check;
}

export type SizeUnit = 'g' | 'kg' | 'ml' | 'l' | 'piece' | 'pack' | 'sachet' | 'carton' | 'mudu' | 'basket' | 'portion';
const UNITS: Record<string, SizeUnit> = {
  g: 'g', gram: 'g', grams: 'g', kg: 'kg', ml: 'ml', l: 'l', litre: 'l', litres: 'l', liter: 'l', liters: 'l',
  piece: 'piece', pieces: 'piece', pcs: 'piece', pack: 'pack', packs: 'pack', sachet: 'sachet', sachets: 'sachet',
  carton: 'carton', cartons: 'carton', mudu: 'mudu', basket: 'basket', baskets: 'basket', portion: 'portion', portions: 'portion',
};

// "330 ml", "330ml", "50cl" (as 500 ml), "1.5 L", "2 sachets".
export function parseSize(text: string): { value: number; unit: SizeUnit } | null {
  const match = /^\s*([0-9]+(?:\.[0-9]{1,3})?)\s*([a-z]+)\s*$/i.exec(text);
  if (!match) return null;
  const value = Number(match[1]);
  const word = match[2].toLowerCase();
  if (!(value > 0)) return null;
  if (word === 'cl') return { value: Math.round(value * 10 * 1000) / 1000, unit: 'ml' };
  const unit = UNITS[word];
  return unit ? { value, unit } : null;
}

export function sizeText(value: string | number | null, unit: string | null): string {
  return value === null || unit === null ? '' : `${Number(value)} ${unit}`;
}

export function slug(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}
