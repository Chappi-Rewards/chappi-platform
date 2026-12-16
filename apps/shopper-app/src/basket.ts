import { POINT_VALUE_KOBO } from '../../../packages/config/params.js';
import type { ShopOffer } from './api.js';

const BPS = 10_000;

// A pickup basket holds one shop's products; choosing another shop starts a new one.
export interface Basket {
  storeId: string;
  storeName: string;
  pointsRateBps: number;
  lines: {
    productId: string;
    name: string;
    priceKobo: number;
    quantity: number;
  }[];
}

export function emptyBasket(
  storeId: string,
  storeName: string,
  pointsRateBps: number,
): Basket {
  return { storeId, storeName, pointsRateBps, lines: [] };
}

export function quantityOf(basket: Basket | null, productId: string): number {
  return basket?.lines.find((l) => l.productId === productId)?.quantity ?? 0;
}

// Sets one product's quantity; 0 takes it out.
export function setQuantity(
  basket: Basket,
  offer: Pick<ShopOffer, 'productId' | 'name' | 'priceKobo'>,
  quantity: number,
): Basket {
  const rest = basket.lines.filter((l) => l.productId !== offer.productId);
  if (quantity <= 0) return { ...basket, lines: rest };
  const at = basket.lines.findIndex((l) => l.productId === offer.productId);
  const line = {
    productId: offer.productId,
    name: offer.name,
    priceKobo: offer.priceKobo,
    quantity,
  };
  const lines = [...basket.lines];
  if (at >= 0) lines[at] = line;
  else lines.push(line);
  return { ...basket, lines };
}

export function itemCount(basket: Basket | null): number {
  return basket?.lines.reduce((sum, l) => sum + l.quantity, 0) ?? 0;
}

export function totalKobo(basket: Basket | null): number {
  return (
    basket?.lines.reduce((sum, l) => sum + l.priceKobo * l.quantity, 0) ?? 0
  );
}

// The store's own points on the basket, as the Ledger posts them at handover: the rate in basis
// points of the sale, in whole points.
export function pointsFor(amountKobo: number, pointsRateBps: number): number {
  return Math.floor((amountKobo * pointsRateBps) / BPS / POINT_VALUE_KOBO);
}

// The shopping list's items that this shop has in stock, as a basket.
export function basketFromList(
  base: Basket,
  list: { id: string; quantity: number }[],
  offers: ShopOffer[],
): { basket: Basket; missing: number } {
  let basket = base;
  let missing = 0;
  for (const item of list) {
    const offer = offers.find((o) => o.productId === item.id && o.inStock);
    if (offer) basket = setQuantity(basket, offer, item.quantity);
    else missing += 1;
  }
  return { basket, missing };
}
