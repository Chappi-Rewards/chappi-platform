// Catalogue's public interface.
import { Module, type DynamicModule } from '@nestjs/common';
import type { LedgerService } from '../ledger/index.js';
import {
  BRANDS_OF,
  CatalogueController,
  ClaimsController,
  STORE_OF,
  type BrandsOf,
  type StoreOf,
} from './catalogue.controller.js';
import { CatalogueService, type CatalogueDependencies } from './catalogue.service.js';
import { ClaimsService } from './claims.service.js';

export { FakeRegistry, NoRegistry, type BarcodeRegistry, type RegistryProduct } from './gs1.js';
export { parseSize, validGtin } from './packs.js';
export { loadCatalogueSeed, type CatalogueSeed } from './seed.js';
export {
  OpenSearchIndex,
  PostgresSearch,
  SEARCH_SUBSCRIBER,
  SearchIndexer,
  searchSubscriber,
  type OpenSearchSettings,
  type SearchDocument,
  type SearchIndex,
} from './search.js';
export type { BrandClaim } from './claims.service.js';
export type { Product, StoreDirectory, Submission } from './catalogue.service.js';
export { CatalogueService, ClaimsService, type BrandsOf, type StoreOf };

export { CATALOGUE_SEED } from './seed/catalogue-seed.js';

@Module({})
export class CatalogueModule {}

export function catalogue(
  deps: CatalogueDependencies & { storeOf: StoreOf; brandsOf: BrandsOf; ledger: LedgerService },
): { module: DynamicModule; service: CatalogueService; claims: ClaimsService } {
  const service = new CatalogueService(deps);
  const claims = new ClaimsService({ pool: deps.pool, ledger: deps.ledger, products: service });
  return {
    service,
    claims,
    module: {
      module: CatalogueModule,
      controllers: [CatalogueController, ClaimsController],
      providers: [
        { provide: CatalogueService, useValue: service },
        { provide: ClaimsService, useValue: claims },
        { provide: STORE_OF, useValue: deps.storeOf },
        { provide: BRANDS_OF, useValue: deps.brandsOf },
      ],
    },
  };
}
