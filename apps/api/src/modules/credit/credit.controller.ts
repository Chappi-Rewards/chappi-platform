import { Body, Controller, Get, Inject, Param, Post, Req } from '@nestjs/common';
import type { Pool } from 'pg';
import { Roles, type Caller, type GatewayRequest } from '../../gateway.js';
import { currentTransaction } from '../../idempotency.js';
import { Credit } from './credit.service.js';
import { CREDIT_POOL } from './tokens.js';

type Signed = GatewayRequest & { caller: Caller };
const STORE = ['merchant_owner', 'merchant_staff'];

@Controller('v1/stores/:storeId/credit')
export class CreditController {
  constructor(
    @Inject(Credit) private readonly credit: Credit,
    @Inject(CREDIT_POOL) private readonly pool: Pool,
  ) {}

  @Get()
  @Roles(...STORE)
  getStoreCredit(@Req() request: Signed, @Param('storeId') storeId: string) {
    return this.credit.view(this.pool, request.caller, storeId);
  }

  @Post('applications')
  @Roles(...STORE)
  applyForCredit(@Req() request: Signed, @Param('storeId') storeId: string, @Body() body: Record<string, unknown> | null) {
    return this.credit.apply(currentTransaction(), request.caller, storeId, body ?? {});
  }

  @Get('applications')
  @Roles(...STORE)
  listCreditApplications(@Req() request: Signed, @Param('storeId') storeId: string) {
    return this.credit.applications(this.pool, request.caller, storeId);
  }
}
