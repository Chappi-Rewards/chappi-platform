// Orders: public interface. Shopping lists and pickup orders (T19); delivery comes later.
import { Module, type DynamicModule } from '@nestjs/common';
import { PickupController } from './pickup.controller.js';
import { PickupOrders, type PickupDependencies } from './pickup.service.js';
import { ShoppingListController } from './shopping-list.controller.js';
import { ShoppingLists, type ShoppingListDependencies } from './shopping-list.service.js';
import { ORDERS_POOL } from './tokens.js';

export type { ShoppingItem, ShoppingList, ShoppingListDependencies } from './shopping-list.service.js';
export type { CancelReason, Order, OrderLine, OrderStatus, PickupDependencies } from './pickup.service.js';
export { commissionOn } from './pickup.service.js';
export { PickupOrders, ShoppingLists };

@Module({})
export class OrdersModule {}

export type OrdersDependencies = ShoppingListDependencies & Omit<PickupDependencies, 'pool'>;

export function orders(deps: OrdersDependencies): {
  module: DynamicModule;
  lists: ShoppingLists;
  pickup: PickupOrders;
} {
  const lists = new ShoppingLists(deps);
  const pickup = new PickupOrders(deps);
  return {
    lists,
    pickup,
    module: {
      module: OrdersModule,
      controllers: [ShoppingListController, PickupController],
      providers: [
        { provide: ShoppingLists, useValue: lists },
        { provide: PickupOrders, useValue: pickup },
        { provide: ORDERS_POOL, useValue: deps.pool },
      ],
    },
  };
}
