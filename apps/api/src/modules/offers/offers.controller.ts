import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Param,
  Post,
  Put,
  Query,
  Req,
} from '@nestjs/common';
import { Roles, type Caller, type GatewayRequest } from '../../gateway.js';
import { currentTransaction } from '../../idempotency.js';
import { OffersService } from './offers.service.js';

type Signed = GatewayRequest & { caller: Caller };

@Controller('v1/stores')
export class OffersController {
  constructor(@Inject(OffersService) private readonly offers: OffersService) {}

  @Get()
  listStores(
    @Query('lat') lat?: string,
    @Query('lng') lng?: string,
    @Query('radiusM') radiusM?: string,
    @Query('limit') limit?: string,
  ) {
    return this.offers.listStores({ lat, lng, radiusM, limit: limit ? Number(limit) || undefined : undefined });
  }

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
    return this.offers.list(storeId, {
      q,
      includeHidden: includeHidden === 'true',
      cursor,
      limit: limit ? Number(limit) : undefined,
    });
  }

  @Put(':storeId/points-rate')
  @Roles('merchant_owner')
  setStorePointsRate(@Req() request: Signed, @Param('storeId') storeId: string, @Body() body: Record<string, unknown> | null) {
    return this.offers.setPointsRate(currentTransaction(), request.caller, storeId, body ?? {});
  }

  @Post(':storeId/sync')
  @Roles('merchant_owner', 'merchant_staff')
  @HttpCode(200)
  syncStoreOffers(
    @Req() request: Signed,
    @Param('storeId') storeId: string,
    @Body() body: Record<string, unknown> | null,
  ) {
    return this.offers.sync(
      currentTransaction(),
      request.caller,
      storeId,
      body ?? {},
    );
  }

  @Put(':storeId/offers/:productId')
  @Roles('merchant_owner', 'merchant_staff')
  setStoreOffer(
    @Req() request: Signed,
    @Param('storeId') storeId: string,
    @Param('productId') productId: string,
    @Body() body: Record<string, unknown> | null,
  ) {
    return this.offers.setOffer(
      currentTransaction(),
      request.caller,
      storeId,
      productId,
      body ?? {},
    );
  }
}

@Controller('v1/catalogue/products')
export class NearbyController {
  constructor(@Inject(OffersService) private readonly offers: OffersService) {}

  @Get(':productId/nearby')
  nearbyOffers(
    @Param('productId') productId: string,
    @Query('lat') lat: string,
    @Query('lng') lng: string,
    @Query('radiusM') radiusM?: string,
    @Query('limit') limit?: string,
  ) {
    return this.offers.nearby(productId, {
      lat,
      lng,
      radiusM,
      limit: limit ? Number(limit) || undefined : undefined,
    });
  }
}
