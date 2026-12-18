import type { Settlement, SupplierStore } from './desk.js';

export interface Demand {
  productId: string;
  name: string;
  area: string;
  shops: number;
  unitsDelivered: number;
  unitsSold: number;
  // Units sold as a share of units delivered, in basis points; null before any delivery.
  sellThroughBps: number | null;
}

const share = (part: number, whole: number) =>
  whole === 0 ? null : Math.floor((part * 10_000) / whole);

// What the shops on the distributor's routes sell of each product, by area, busiest first.
export function demandByProductAndArea(stores: SupplierStore[]): Demand[] {
  const rows = new Map<string, Demand>();
  for (const store of stores) {
    const area = store.area || store.city;
    for (const p of store.products) {
      const key = `${p.productId}|${area}`;
      const row = rows.get(key) ?? {
        productId: p.productId,
        name: p.name,
        area,
        shops: 0,
        unitsDelivered: 0,
        unitsSold: 0,
        sellThroughBps: null,
      };
      row.shops += 1;
      row.unitsDelivered += p.unitsDelivered;
      row.unitsSold += p.unitsSold;
      rows.set(key, row);
    }
  }
  return [...rows.values()]
    .map((r) => ({
      ...r,
      sellThroughBps: share(r.unitsSold, r.unitsDelivered),
    }))
    .sort(
      (a, b) =>
        b.unitsSold - a.unitsSold ||
        a.name.localeCompare(b.name) ||
        a.area.localeCompare(b.area),
    );
}

// One store's sell-through across the lines this distributor supplies.
export function storeSellThrough(store: SupplierStore): number | null {
  const delivered = store.products.reduce((n, p) => n + p.unitsDelivered, 0);
  const sold = store.products.reduce((n, p) => n + p.unitsSold, 0);
  return share(sold, delivered);
}

export interface Totals {
  deliveries: number;
  deliveredKobo: number;
  routingFeeKobo: number;
  netKobo: number;
  paidByStoresKobo: number;
  paidByCreditKobo: number;
}

export function totals(items: Settlement[]): Totals {
  return items.reduce<Totals>(
    (t, s) => ({
      deliveries: t.deliveries + 1,
      deliveredKobo: t.deliveredKobo + s.deliveredKobo,
      routingFeeKobo: t.routingFeeKobo + s.routingFeeKobo,
      netKobo: t.netKobo + s.netKobo,
      paidByStoresKobo:
        t.paidByStoresKobo + (s.paidBy === 'store' ? s.deliveredKobo : 0),
      paidByCreditKobo:
        t.paidByCreditKobo +
        (s.paidBy === 'bank_stock_credit' ? s.deliveredKobo : 0),
    }),
    {
      deliveries: 0,
      deliveredKobo: 0,
      routingFeeKobo: 0,
      netKobo: 0,
      paidByStoresKobo: 0,
      paidByCreditKobo: 0,
    },
  );
}

export interface PayDay extends Totals {
  paidOn: string;
  items: Settlement[];
}

// Settlements grouped by the day they are paid, newest first.
export function payDays(items: Settlement[]): PayDay[] {
  const days = new Map<string, Settlement[]>();
  for (const s of items) days.set(s.paidOn, [...(days.get(s.paidOn) ?? []), s]);
  return [...days.entries()]
    .sort(([a], [b]) => b.localeCompare(a))
    .map(([paidOn, list]) => ({ paidOn, items: list, ...totals(list) }));
}

// The months that have settlements, newest first, as YYYY-MM.
export function months(items: Settlement[]): string[] {
  return [...new Set(items.map((s) => s.paidOn.slice(0, 7)))].sort((a, b) =>
    b.localeCompare(a),
  );
}

export function monthTotals(items: Settlement[], month: string): Totals {
  return totals(items.filter((s) => s.paidOn.startsWith(month)));
}
