import { Body, Controller, Get, Inject, Param, Put, Query, Req } from '@nestjs/common';
import { Roles, type Caller, type GatewayRequest } from '../../gateway.js';
import { currentTransaction } from '../../idempotency.js';
import { OffersService } from './offers.service.js';

type Signed = GatewayRequest & { caller: Caller };

@Controller('v1/stores')
export class OffersController {
  constructor(@Inject(OffersService) private readonly offers: OffersService) {}

  @Get(':storeId')
  getStore(@Param('storeId') storeId: string) {
    return this.offers.storeById(storeId);
  }

  @Get(':storeId/offers')
  listStoreOffers(
    @Param('storeId') storeId: string,
    @Query('q') q?: string,
    @Query('includeHidden') includeHidden?: string,
    @Query('cursor') cursor?: string,
    @Query('limit') limit?: string,
  ) {
    return this.offers.list(storeId, { q, includeHidden: includeHidden === 'true', cursor, limit: limit ? Number(limit) : undefined });
  }

  @Put(':storeId/offers/:productId')
  @Roles('merchant_owner', 'merchant_staff')
  setStoreOffer(
    @Req() request: Signed,
    @Param('storeId') storeId: string,
    @Param('productId') productId: string,
    @Body() body: Record<string, unknown> | null,
  ) {
    return this.offers.setOffer(currentTransaction(), request.caller, storeId, productId, body ?? {});
  }
}
