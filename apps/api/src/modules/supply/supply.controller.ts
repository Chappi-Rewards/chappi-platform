import { Body, Controller, Get, HttpCode, Inject, Param, Post, Put, Query, Req, Res } from '@nestjs/common';
import type { Pool } from 'pg';
import { Roles, type Caller, type GatewayRequest } from '../../gateway.js';
import { currentTransaction } from '../../idempotency.js';
import { Supply } from './supply.service.js';
import { SUPPLY_POOL } from './tokens.js';

type Signed = GatewayRequest & { caller: Caller };
type Fields = Record<string, unknown> | null;
type Page = { status?: string; cursor?: string; limit?: string };
const STORE = ['merchant_owner', 'merchant_staff'];
const BOTH = [...STORE, 'distributor'];

@Controller('v1')
export class SupplyController {
  constructor(
    @Inject(Supply) private readonly supply: Supply,
    @Inject(SUPPLY_POOL) private readonly pool: Pool,
  ) {}

  @Get('stores/:storeId/suppliers')
  @Roles(...STORE)
  listStoreSuppliers(@Req() request: Signed, @Param('storeId') storeId: string) {
    return this.supply.suppliersFor(this.pool, request.caller, storeId);
  }

  @Get('suppliers/:supplierId/offers')
  @Roles(...BOTH)
  listSupplierOffers(@Param('supplierId') supplierId: string) {
    return this.supply.offers(this.pool, supplierId);
  }

  @Put('suppliers/:supplierId/offers/:productId')
  @Roles('distributor')
  setSupplierOffer(@Req() request: Signed, @Param('supplierId') supplierId: string, @Param('productId') productId: string, @Body() body: Fields) {
    return this.supply.setOffer(currentTransaction(), request.caller, supplierId, productId, body ?? {});
  }

  @Post('stores/:storeId/restock-orders')
  @Roles(...STORE)
  async placeRestockOrder(
    @Req() request: Signed,
    @Param('storeId') storeId: string,
    @Body() body: Fields,
    @Res({ passthrough: true }) response: { status(code: number): unknown },
  ) {
    const { order, created } = await this.supply.place(currentTransaction(), request.caller, storeId, body ?? {});
    response.status(created ? 201 : 200);
    return order;
  }

  @Get('stores/:storeId/restock-orders')
  @Roles(...STORE)
  listStoreRestockOrders(@Req() request: Signed, @Param('storeId') storeId: string, @Query() query: Page) {
    return this.supply.forStore(this.pool, request.caller, storeId, query);
  }

  @Get('suppliers/:supplierId/restock-orders')
  @Roles('distributor')
  listSupplierRestockOrders(@Req() request: Signed, @Param('supplierId') supplierId: string, @Query() query: Page) {
    return this.supply.forSupplier(this.pool, request.caller, supplierId, query);
  }

  @Get('restock-orders/:restockOrderId')
  @Roles(...BOTH)
  getRestockOrder(@Req() request: Signed, @Param('restockOrderId') id: string) {
    return this.supply.get(this.pool, request.caller, id);
  }

  @Post('restock-orders/:restockOrderId/accept')
  @Roles('distributor')
  @HttpCode(200)
  acceptRestockOrder(@Req() request: Signed, @Param('restockOrderId') id: string, @Body() body: Fields) {
    return this.supply.accept(currentTransaction(), request.caller, id, body ?? {});
  }

  @Post('restock-orders/:restockOrderId/decline')
  @Roles('distributor')
  @HttpCode(200)
  declineRestockOrder(@Req() request: Signed, @Param('restockOrderId') id: string, @Body() body: Fields) {
    return this.supply.decline(currentTransaction(), request.caller, id, body ?? {});
  }

  @Post('restock-orders/:restockOrderId/dispatch')
  @Roles('distributor')
  @HttpCode(200)
  dispatchRestockOrder(@Req() request: Signed, @Param('restockOrderId') id: string) {
    return this.supply.dispatch(currentTransaction(), request.caller, id);
  }

  @Post('restock-orders/:restockOrderId/confirm-delivery')
  @Roles(...BOTH)
  @HttpCode(200)
  confirmRestockDelivery(@Req() request: Signed, @Param('restockOrderId') id: string, @Body() body: Fields) {
    return this.supply.confirmDelivery(currentTransaction(), request.caller, id, body ?? {});
  }

  @Get('suppliers/:supplierId/profile')
  @Roles('distributor')
  getSupplierProfile(@Req() request: Signed, @Param('supplierId') supplierId: string) {
    return this.supply.profile(this.pool, request.caller, supplierId);
  }

  @Get('suppliers/:supplierId/stores')
  @Roles('distributor')
  listSupplierStores(@Req() request: Signed, @Param('supplierId') supplierId: string) {
    return this.supply.storesOf(this.pool, request.caller, supplierId);
  }

  @Get('suppliers/:supplierId/settlements')
  @Roles('distributor')
  listSupplierSettlements(@Req() request: Signed, @Param('supplierId') supplierId: string) {
    return this.supply.settlements(this.pool, request.caller, supplierId);
  }

  @Get('suppliers/:supplierId/campaigns')
  @Roles('distributor')
  listSupplierCampaigns(@Req() request: Signed, @Param('supplierId') supplierId: string) {
    return this.supply.campaignsFor(this.pool, request.caller, supplierId);
  }

  @Get('suppliers/:supplierId/reps')
  @Roles('distributor')
  listSupplierReps(@Req() request: Signed, @Param('supplierId') supplierId: string) {
    return this.supply.reps(this.pool, request.caller, supplierId);
  }
}
