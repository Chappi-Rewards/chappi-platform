import { Body, Controller, Get, Inject, Param, Put, Req } from '@nestjs/common';
import type { Pool } from 'pg';
import { Roles, type Caller, type GatewayRequest } from '../../gateway.js';
import { currentTransaction } from '../../idempotency.js';
import { ORDERS_POOL } from './tokens.js';
import { ShoppingLists } from './shopping-list.service.js';

type Signed = GatewayRequest & { caller: Caller };

@Controller('v1/me/shopping-list')
export class ShoppingListController {
  constructor(
    @Inject(ShoppingLists) private readonly lists: ShoppingLists,
    @Inject(ORDERS_POOL) private readonly pool: Pool,
  ) {}

  @Get()
  @Roles('shopper')
  getMyShoppingList(@Req() request: Signed) {
    return this.lists.view(this.pool, request.caller.id);
  }

  @Put('items/:productId')
  @Roles('shopper')
  setMyShoppingListItem(@Req() request: Signed, @Param('productId') productId: string, @Body() body: Record<string, unknown> | null) {
    return this.lists.setQuantity(currentTransaction(), request.caller.id, productId, body ?? {});
  }
}
