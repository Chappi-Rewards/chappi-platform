// Field operations: public interface. Agents' day, onboarding, kit, follow-ups and audits;
// supervisors' teams; ops' field figures, hubs and city launches; field photos.
import { Module, type DynamicModule } from '@nestjs/common';
import { FieldController } from './field.controller.js';
import { Field, type FieldDependencies } from './field.service.js';
import { FIELD_POOL } from './tokens.js';

export { Field, type FieldDependencies };
export { DatabasePhotoStore, type PhotoStore } from './photos.js';

@Module({})
export class FieldModule {}

export function field(deps: FieldDependencies): { module: DynamicModule; service: Field } {
  const service = new Field(deps);
  return {
    service,
    module: {
      module: FieldModule,
      controllers: [FieldController],
      providers: [
        { provide: Field, useValue: service },
        { provide: FIELD_POOL, useValue: deps.pool },
      ],
    },
  };
}
