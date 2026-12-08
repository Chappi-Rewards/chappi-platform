import { describe, expect, it } from 'vitest';
import { FakeRegistry, parseSize, validGtin } from '../apps/api/src/modules/catalogue/index.js';

describe('barcodes', () => {
  it('accept GTIN-8, 12, 13 and 14 with a right check digit only', () => {
    for (const gtin of ['96385074', '5449000000996', '2000000000015', '6001087340908', '036000291452', '10012345678902']) {
      expect(validGtin(gtin), gtin).toBe(true);
    }
    for (const gtin of ['5449000000997', '123', '544900000099', 'abcdefgh', '6154000032018']) {
      expect(validGtin(gtin), gtin).toBe(false);
    }
  });
});

describe('pack sizes', () => {
  it('read sizes as printed', () => {
    expect(parseSize('330 ml')).toEqual({ value: 330, unit: 'ml' });
    expect(parseSize('330ml')).toEqual({ value: 330, unit: 'ml' });
    expect(parseSize('50cl')).toEqual({ value: 500, unit: 'ml' });
    expect(parseSize('1.5 L')).toEqual({ value: 1.5, unit: 'l' });
    expect(parseSize('2 sachets')).toEqual({ value: 2, unit: 'sachet' });
    expect(parseSize(' 1 Mudu ')).toEqual({ value: 1, unit: 'mudu' });
  });

  it('refuse what is not a size', () => {
    for (const text of ['big', '0 g', '12 bottles', '1,5 l', '', '3']) expect(parseSize(text), text).toBeNull();
  });
});

describe('the fake GS1 registry', () => {
  it('answers what it was given and counts lookups', async () => {
    const registry = new FakeRegistry();
    registry.add({ gtin: '96385074', brand: 'Maltina', name: 'Maltina Classic', size: '330 ml' });
    await expect(registry.lookup('96385074')).resolves.toMatchObject({ brand: 'Maltina' });
    await expect(registry.lookup('5449000000996')).resolves.toBeNull();
    expect(registry.lookups).toBe(2);
  });
});
