import type { CatalogueSeed } from '../seed.js';

// The catalogue team's seed: categories, starter-list products and the starter list for each
// shop type, loaded at API startup and safe to load again. Products are named by barcode, or by
// name when unbarcoded. Empty until the catalogue team supplies the lists.
export const CATALOGUE_SEED: CatalogueSeed = {
  categories: [],
  products: [],
  starterLists: { provisions: [], pharmacy: [], bukka: [], beauty: [] },
};
