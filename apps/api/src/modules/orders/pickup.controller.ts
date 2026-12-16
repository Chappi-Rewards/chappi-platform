import { Body, Controller, Get, HttpCode, Inject, Param, Post, Query, Req, Res } from '@nestjs/common';
import type { Pool } from 'pg';
import { Roles, type Caller, type GatewayRequest } from '../../gateway.js';
import { currentTransaction } from '../../idempotency.js';
import { PickupOrders } from './pickup.service.js';
import { ORDERS_POOL } from './tokens.js';

type Signed = GatewayRequest & { caller: Caller };
const MERCHANT = ['merchant_owner', 'merchant_staff'];

@Controller('v1')
export class PickupController {
  constructor(
    @Inject(PickupOrders) private readonly orders: PickupOrders,
    @Inject(ORDERS_POOL) private readonly pool: Pool,
  ) {}

  @Post('orders')
  @Roles('shopper')
  async placeOrder(
    @Req() request: Signed,
    @Body() body: Record<string, unknown> | null,
    @Res({ passthrough: true }) response: { status(code: number): unknown },
  ) {
    const { order, created } = await this.orders.place(currentTransaction(), request.caller, body ?? {});
    response.status(created ? 201 : 200);
    return order;
  }

  @Get('me/orders')
  @Roles('shopper')
  listMyOrders(@Req() request: Signed, @Query('limit') limit?: string) {
    return this.orders.mine(this.pool, request.caller, limit ? Number(limit) || 50 : 50);
  }

  @Get('stores/:storeId/orders')
  @Roles(...MERCHANT)
  listStoreOrders(@Req() request: Signed, @Param('storeId') storeId: string, @Query('status') status?: string) {
    return this.orders.forStore(this.pool, request.caller, storeId, status);
  }

  @Get('orders/:orderId')
  @Roles('shopper', ...MERCHANT)
  getOrder(@Req() request: Signed, @Param('orderId') orderId: string) {
    return this.orders.get(this.pool, request.caller, orderId);
  }

  @Post('orders/:orderId/accept')
  @Roles(...MERCHANT)
  @HttpCode(200)
  acceptOrder(@Req() request: Signed, @Param('orderId') orderId: string) {
    return this.orders.accept(currentTransaction(), request.caller, orderId);
  }

  @Post('orders/:orderId/ready')
  @Roles(...MERCHANT)
  @HttpCode(200)
  markOrderReady(@Req() request: Signed, @Param('orderId') orderId: string, @Body() body: Record<string, unknown> | null) {
    return this.orders.ready(currentTransaction(), request.caller, orderId, body ?? {});
  }

  @Post('orders/:orderId/handover')
  @Roles(...MERCHANT)
  @HttpCode(200)
  handOverOrder(@Req() request: Signed, @Param('orderId') orderId: string, @Body() body: Record<string, unknown> | null) {
    return this.orders.handOver(currentTransaction(), request.caller, orderId, body ?? {});
  }

  @Post('orders/:orderId/cancel')
  @Roles('shopper', ...MERCHANT)
  @HttpCode(200)
  cancelOrder(@Req() request: Signed, @Param('orderId') orderId: string, @Body() body: Record<string, unknown> | null) {
    return this.orders.cancel(currentTransaction(), request.caller, orderId, body ?? {});
  }
}
