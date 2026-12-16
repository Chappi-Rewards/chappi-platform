import { Body, Controller, Get, Inject, Post, Query, Req, Res } from '@nestjs/common';
import type { Pool } from 'pg';
import { Roles, type Caller, type GatewayRequest } from '../../gateway.js';
import { currentTransaction } from '../../idempotency.js';
import { Bills } from './bills.service.js';
import { BILLS_POOL } from './tokens.js';

type Signed = GatewayRequest & { caller: Caller };
const BUYERS = ['shopper', 'merchant_owner', 'merchant_staff'];

@Controller('v1')
export class BillsController {
  constructor(
    @Inject(Bills) private readonly bills: Bills,
    @Inject(BILLS_POOL) private readonly pool: Pool,
  ) {}

  @Get('bills/billers')
  @Roles(...BUYERS)
  listBillers(@Query('kind') kind?: string) {
    return this.bills.billers(kind);
  }

  @Post('bill-purchases')
  @Roles(...BUYERS)
  async buyBill(
    @Req() request: Signed,
    @Body() body: Record<string, unknown> | null,
    @Res({ passthrough: true }) response: { status(code: number): unknown },
  ) {
    const { purchase, created } = await this.bills.buy(currentTransaction(), request.caller, body ?? {});
    response.status(created ? 201 : 200);
    return purchase;
  }

  @Get('bill-purchases')
  @Roles(...BUYERS)
  listBillPurchases(@Req() request: Signed) {
    return this.bills.list(this.pool, request.caller);
  }
}
