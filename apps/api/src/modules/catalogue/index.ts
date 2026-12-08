// Catalogue's public interface.
import { Module, type DynamicModule } from '@nestjs/common';
import { CatalogueController, STORE_OF, type StoreOf } from './catalogue.controller.js';
import { CatalogueService, type CatalogueDependencies } from './catalogue.service.js';

export { FakeRegistry, type BarcodeRegistry, type RegistryProduct } from './gs1.js';
export { parseSize, validGtin } from './packs.js';
export type { Product, StoreDirectory, Submission } from './catalogue.service.js';
export { CatalogueService, type StoreOf };

@Module({})
export class CatalogueModule {}

export function catalogue(deps: CatalogueDependencies & { storeOf: StoreOf }): {
  module: DynamicModule;
  service: CatalogueService;
} {
  const service = new CatalogueService(deps);
  return {
    service,
    module: {
      module: CatalogueModule,
      controllers: [CatalogueController],
      providers: [
        { provide: CatalogueService, useValue: service },
        { provide: STORE_OF, useValue: deps.storeOf },
      ],
    },
  };
}
