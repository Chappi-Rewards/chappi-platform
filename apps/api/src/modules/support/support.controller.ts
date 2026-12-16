import { Body, Controller, Get, HttpCode, Inject, Param, Post, Query, Req } from '@nestjs/common';
import type { Pool } from 'pg';
import { Roles, type Caller, type GatewayRequest } from '../../gateway.js';
import { currentTransaction } from '../../idempotency.js';
import { Support } from './support.service.js';
import { SUPPORT_POOL } from './tokens.js';

type Signed = GatewayRequest & { caller: Caller };
const CUSTOMERS = ['shopper', 'merchant_owner', 'merchant_staff', 'distributor'];
const SUPPORT = ['ops_support', 'ops_admin'];

@Controller('v1')
export class SupportController {
  constructor(
    @Inject(Support) private readonly support: Support,
    @Inject(SUPPORT_POOL) private readonly pool: Pool,
  ) {}

  @Post('support/tickets')
  @Roles(...CUSTOMERS)
  @HttpCode(201)
  openSupportTicket(@Req() request: Signed, @Body() body: Record<string, unknown> | null) {
    return this.support.open(currentTransaction(), request.caller, body ?? {});
  }

  @Get('support/tickets')
  @Roles(...CUSTOMERS)
  listMySupportTickets(@Req() request: Signed) {
    return this.support.mine(this.pool, request.caller);
  }

  @Post('support/tickets/:ticketId/messages')
  @Roles(...CUSTOMERS, ...SUPPORT)
  @HttpCode(200)
  replyToSupportTicket(@Req() request: Signed, @Param('ticketId') ticketId: string, @Body() body: Record<string, unknown> | null) {
    return this.support.reply(currentTransaction(), request.caller, ticketId, body ?? {});
  }

  @Get('ops/support/tickets')
  @Roles(...SUPPORT)
  listSupportInbox(@Query('status') status?: string) {
    return this.support.inbox(this.pool, status);
  }

  @Get('ops/support/tickets/:ticketId')
  @Roles(...SUPPORT)
  getSupportTicket(@Param('ticketId') ticketId: string) {
    return this.support.detail(this.pool, ticketId);
  }

  @Post('ops/support/tickets/:ticketId/resolve')
  @Roles(...SUPPORT)
  @HttpCode(200)
  resolveSupportTicket(@Req() request: Signed, @Param('ticketId') ticketId: string, @Body() body: Record<string, unknown> | null) {
    return this.support.resolve(currentTransaction(), request.caller, ticketId, body ?? {});
  }
}
