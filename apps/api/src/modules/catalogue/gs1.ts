// The GS1 Nigeria registry, asked when a barcode is not in the catalogue. The catalogue sees only
// this interface; the live adapter is chosen at startup (T05-3), and the fake serves tests.
export interface RegistryProduct {
  gtin: string;
  brand: string;
  name: string;
  size: string | null;
}

export interface BarcodeRegistry {
  lookup(gtin: string): Promise<RegistryProduct | null>;
}

export class FakeRegistry implements BarcodeRegistry {
  private readonly known = new Map<string, RegistryProduct>();
  lookups = 0;

  add(product: RegistryProduct): void {
    this.known.set(product.gtin, product);
  }

  async lookup(gtin: string): Promise<RegistryProduct | null> {
    this.lookups++;
    return this.known.get(gtin) ?? null;
  }
}

// No registry: the barcode is looked up in Chappi's own catalogue only. Chappi builds its own
// catalogue, so this is the setting unless GS1 is switched on.
export class NoRegistry implements BarcodeRegistry {
  async lookup(): Promise<null> {
    return null;
  }
}
