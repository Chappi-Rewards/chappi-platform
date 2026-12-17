import { Body, Controller, Get, HttpCode, Inject, Param, Post, Put, Query, Req } from '@nestjs/common';
import type { Pool } from 'pg';
import { Roles, type Caller, type GatewayRequest } from '../../gateway.js';
import { currentTransaction } from '../../idempotency.js';
import { Money } from './money.service.js';
import { MONEY_POOL } from './tokens.js';

type Signed = GatewayRequest & { caller: Caller };
const STORE = ['merchant_owner', 'merchant_staff'];
const FINANCE = ['ops_finance', 'ops_admin'];
const OPS = ['ops_support', 'ops_fraud', 'ops_finance', 'ops_admin', 'city_manager'];

@Controller('v1')
export class MoneyController {
  constructor(
    @Inject(Money) private readonly money: Money,
    @Inject(MONEY_POOL) private readonly pool: Pool,
  ) {}

  @Get('banks')
  @Roles(...STORE)
  listBanks() {
    return this.money.banks();
  }

  @Get('stores/:storeId/wallet')
  @Roles(...STORE)
  getStoreWallet(@Req() request: Signed, @Param('storeId') storeId: string) {
    return this.money.wallet(this.pool, request.caller, storeId);
  }

  @Get('stores/:storeId/payouts')
  @Roles(...STORE)
  listStorePayouts(@Req() request: Signed, @Param('storeId') storeId: string, @Query() query: { cursor?: string; limit?: string }) {
    return this.money.payouts(this.pool, request.caller, storeId, query);
  }

  @Get('payouts/:payoutId')
  @Roles(...STORE)
  getPayout(@Req() request: Signed, @Param('payoutId') payoutId: string) {
    return this.money.payout(this.pool, request.caller, payoutId);
  }

  @Get('stores/:storeId/statements')
  @Roles(...STORE)
  listMonthlyStatements(@Req() request: Signed, @Param('storeId') storeId: string) {
    return this.money.statements(this.pool, request.caller, storeId);
  }

  @Put('stores/:storeId/payout-account')
  @Roles('merchant_owner')
  setPayoutAccount(@Req() request: Signed, @Param('storeId') storeId: string, @Body() body: Record<string, unknown> | null) {
    return this.money.setAccount(currentTransaction(), request.caller, storeId, body ?? {});
  }

  @Get('ops/payout-runs')
  @Roles(...FINANCE)
  listPayoutRuns() {
    return this.money.runs(this.pool);
  }

  @Post('ops/payout-runs/:runId/approve')
  @Roles(...FINANCE)
  @HttpCode(200)
  approvePayoutRun(@Req() request: Signed, @Param('runId') runId: string) {
    return this.money.approve(currentTransaction(), request.caller, runId);
  }

  @Get('ops/shoppers/:shopperId/points')
  @Roles(...OPS)
  getShopperPointsHistory(@Param('shopperId') shopperId: string) {
    return this.money.shopperPoints(this.pool, shopperId);
  }
}
