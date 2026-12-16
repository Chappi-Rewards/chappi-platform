import { Controller, Get, HttpCode, HttpException, Inject, Post, Query, Req } from '@nestjs/common';
import type { Pool } from 'pg';
import { POINT_VALUE_KOBO } from '../../../../../packages/config/params.js';
import { Roles, type Caller, type GatewayRequest } from '../../gateway.js';
import { currentTransaction } from '../../idempotency.js';
import { CheckIns } from './checkins.js';
import { LedgerService } from './ledger.service.js';

export const LEDGER_POOL = Symbol('LEDGER_POOL');

@Controller('v1/me')
export class LedgerController {
  constructor(
    @Inject(LedgerService) private readonly books: LedgerService,
    @Inject(LEDGER_POOL) private readonly pool: Pool,
    @Inject(CheckIns) private readonly checkIns: CheckIns,
  ) {}

  // The shopper's spendable points now, and what they are worth.
  @Get('points')
  @Roles('shopper')
  async getMyPoints(@Req() request: GatewayRequest & { caller: Caller }) {
    const points = await this.books.pointsOf(this.pool, request.caller.id);
    return { points, valueKobo: points * POINT_VALUE_KOBO };
  }

  // What moved the shopper's points, newest first.
  @Get('points/history')
  @Roles('shopper')
  getMyPointsHistory(
    @Req() request: GatewayRequest & { caller: Caller },
    @Query('cursor') cursor?: string,
    @Query('limit') limit?: string,
  ) {
    return this.books.pointsHistory(this.pool, request.caller.id, { cursor, limit: limit ? Number(limit) || undefined : undefined });
  }

  // Today's check-in: done or not, the streak, and the points it gives.
  @Get('check-ins')
  @Roles('shopper')
  getMyCheckIn(@Req() request: GatewayRequest & { caller: Caller }) {
    return this.checkIns.state(this.pool, request.caller.id);
  }

  @Post('check-ins')
  @Roles('shopper')
  @HttpCode(201)
  async checkIn(@Req() request: GatewayRequest & { caller: Caller }) {
    const result = await this.checkIns.checkIn(currentTransaction(), request.caller.id);
    if (result.awarded === 0) {
      throw new HttpException({ error: 'already_checked_in', message: 'You have checked in today. Come back tomorrow.' }, 409);
    }
    return result;
  }
}
