import { Body, Controller, Get, HttpCode, Inject, Param, Post, Query, Req } from '@nestjs/common';
import type { Pool } from 'pg';
import { Roles, type Caller, type GatewayRequest } from '../../gateway.js';
import { currentTransaction } from '../../idempotency.js';
import { Ops } from './ops.service.js';
import { OPS_POOL } from './tokens.js';

type Signed = GatewayRequest & { caller: Caller };
type Fields = Record<string, unknown> | null;
const ALL = ['ops_support', 'ops_fraud', 'ops_finance', 'ops_admin'];

@Controller('v1/ops')
export class OpsController {
  constructor(
    @Inject(Ops) private readonly ops: Ops,
    @Inject(OPS_POOL) private readonly pool: Pool,
  ) {}

  @Get('merchants')
  @Roles(...ALL, 'city_manager')
  listOpsMerchants(@Query() query: { q?: string; city?: string; cursor?: string; limit?: string }) {
    return this.ops.merchants(this.pool, query);
  }

  @Get('merchants/:storeId')
  @Roles(...ALL, 'city_manager')
  getOpsMerchant(@Param('storeId') storeId: string) {
    return this.ops.merchantProfile(this.pool, storeId);
  }

  @Post('merchants/:storeId/notes')
  @Roles(...ALL)
  @HttpCode(200)
  addMerchantNote(@Req() r: Signed, @Param('storeId') storeId: string, @Body() body: Fields) {
    return this.ops.addNote(currentTransaction(), r.caller, storeId, body ?? {});
  }

  @Post('merchants/:storeId/status')
  @Roles('ops_fraud', 'ops_admin')
  @HttpCode(200)
  setMerchantStatus(@Req() r: Signed, @Param('storeId') storeId: string, @Body() body: Fields) {
    return this.ops.setStatus(currentTransaction(), r.caller, storeId, body ?? {});
  }

  @Get('shoppers')
  @Roles(...ALL)
  findOpsShoppers(@Query('phone') phone?: string) {
    return this.ops.shoppers(this.pool, phone);
  }

  @Get('data-requests')
  @Roles('ops_support', 'ops_admin')
  listDataRequests() {
    return this.ops.dataRequests(this.pool);
  }

  @Post('data-requests/:requestId/complete')
  @Roles('ops_support', 'ops_admin')
  @HttpCode(200)
  completeDataRequest(@Req() r: Signed, @Param('requestId') id: string, @Body() body: Fields) {
    return this.ops.completeDataRequest(currentTransaction(), r.caller, id, body ?? {});
  }

  @Get('audit-log')
  @Roles('ops_admin')
  listAuditLog(@Query() query: { cursor?: string; limit?: string }) {
    return this.ops.auditLog(this.pool, query);
  }

  @Get('settings')
  @Roles(...ALL)
  getOpsSettings() {
    return this.ops.settings(this.pool);
  }
}
