// Orders: public interface. Shopping lists now; pickup orders and delivery come with T20.
import { Module, type DynamicModule } from '@nestjs/common';
import { ShoppingListController } from './shopping-list.controller.js';
import { ShoppingLists, type ShoppingListDependencies } from './shopping-list.service.js';
import { ORDERS_POOL } from './tokens.js';

export type { ShoppingItem, ShoppingList, ShoppingListDependencies } from './shopping-list.service.js';
export { ShoppingLists };

@Module({})
export class OrdersModule {}

export function orders(deps: ShoppingListDependencies): { module: DynamicModule; lists: ShoppingLists } {
  const lists = new ShoppingLists(deps);
  return {
    lists,
    module: {
      module: OrdersModule,
      controllers: [ShoppingListController],
      providers: [
        { provide: ShoppingLists, useValue: lists },
        { provide: ORDERS_POOL, useValue: deps.pool },
      ],
    },
  };
}
