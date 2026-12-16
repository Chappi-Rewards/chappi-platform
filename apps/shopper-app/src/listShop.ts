import type { ShopOffer } from './api.js';
import { pointsFor } from './basket.js';

// The shop the list is priced at (design SList): its live offers and its points rate.
export interface ListShop {
  name: string;
  distance: string | null;
  offers: ShopOffer[];
  pointsRateBps: number;
}

// Each list item at the chosen shop: its price there, or null when the shop does not have it.
export function atShop(
  items: { id: string; quantity: number }[],
  shop: ListShop,
): { id: string; priceKobo: number | null; points: number }[] {
  return items.map((item) => {
    const offer = shop.offers.find((o) => o.productId === item.id && o.inStock);
    const price = offer ? offer.priceKobo : null;
    return {
      id: item.id,
      priceKobo: price,
      points:
        price === null
          ? 0
          : pointsFor(price * item.quantity, shop.pointsRateBps),
    };
  });
}
