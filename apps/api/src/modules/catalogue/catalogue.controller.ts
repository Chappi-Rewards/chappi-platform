import { Body, Controller, Get, HttpCode, Inject, Param, Post, Query, Req } from '@nestjs/common';
import { Roles, type Caller, type GatewayRequest } from '../../gateway.js';
import { currentTransaction } from '../../idempotency.js';
import { CatalogueService } from './catalogue.service.js';
import { ClaimsService } from './claims.service.js';

type Signed = GatewayRequest & { caller: Caller };
type Fields = Record<string, unknown> | null;

// Which store the caller acts for: a staff session's store, or the owner's store. Identity
// answers it; the app shell wires it in.
export const STORE_OF = Symbol('STORE_OF');
export type StoreOf = (caller: Caller) => Promise<string | null>;

const REVIEWERS = ['ops_catalogue', 'ops_support', 'ops_admin'];

@Controller('v1')
export class CatalogueController {
  constructor(
    @Inject(CatalogueService) private readonly catalogue: CatalogueService,
    @Inject(STORE_OF) private readonly storeOf: StoreOf,
  ) {}

  @Get('catalogue/products')
  async searchProducts(
    @Req() request: Signed,
    @Query('barcode') barcode?: string,
    @Query('q') q?: string,
    @Query('limit') limit?: string,
  ) {
    const store = barcode === undefined ? null : await this.storeOf(request.caller);
    return this.catalogue.search(request.caller, store, { barcode, q, limit: limit ? Number(limit) || undefined : undefined });
  }

  @Post('catalogue/submissions')
  @Roles('merchant_owner', 'merchant_staff')
  @HttpCode(201)
  async submitProduct(@Req() request: Signed, @Body() body: Fields) {
    return this.catalogue.submit(currentTransaction(), request.caller, await this.storeOf(request.caller), body ?? {});
  }

  @Get('ops/catalogue/submissions')
  @Roles(...REVIEWERS)
  listCatalogueSubmissions() {
    return this.catalogue.queue();
  }

  @Post('ops/catalogue/submissions/:productId/approve')
  @Roles(...REVIEWERS)
  @HttpCode(200)
  approveCatalogueSubmission(@Req() request: Signed, @Param('productId') productId: string, @Body() body: Fields) {
    return this.catalogue.approve(currentTransaction(), request.caller.id, productId, body?.mergeIntoProductId);
  }

  @Post('ops/catalogue/submissions/:productId/reject')
  @Roles(...REVIEWERS)
  @HttpCode(200)
  rejectCatalogueSubmission(@Req() request: Signed, @Param('productId') productId: string, @Body() body: Fields) {
    return this.catalogue.reject(currentTransaction(), request.caller.id, productId, body?.note);
  }
}

// Which brands the caller works for (Identity's brand memberships).
export const BRANDS_OF = Symbol('BRANDS_OF');
export type BrandsOf = (caller: Caller) => Promise<string[]>;

@Controller('v1')
export class ClaimsController {
  constructor(
    @Inject(ClaimsService) private readonly claims: ClaimsService,
    @Inject(BRANDS_OF) private readonly brandsOf: BrandsOf,
  ) {}

  @Get('catalogue/starter-lists/:shopType')
  @Roles('merchant_owner', 'merchant_staff', 'field_agent', 'field_supervisor', 'city_manager', ...REVIEWERS)
  getStarterList(@Param('shopType') shopType: string) {
    return this.claims.starterList(shopType);
  }

  @Post('brands/:brandId/claims')
  @Roles('brand')
  @HttpCode(201)
  async requestBrandClaim(@Req() request: Signed, @Param('brandId') brandId: string, @Body() body: Fields) {
    return this.claims.request(currentTransaction(), request.caller.id, await this.brandsOf(request.caller), brandId, body?.productId);
  }

  @Get('brands/:brandId/claims')
  @Roles('brand')
  async listBrandClaims(@Req() request: Signed, @Param('brandId') brandId: string) {
    return this.claims.ofBrand(await this.brandsOf(request.caller), brandId);
  }

  @Get('ops/catalogue/claims')
  @Roles(...REVIEWERS)
  listClaimRequests() {
    return this.claims.waiting();
  }

  @Post('ops/catalogue/claims/:claimId/approve')
  @Roles(...REVIEWERS)
  @HttpCode(200)
  approveBrandClaim(@Req() request: Signed, @Param('claimId') claimId: string) {
    return this.claims.approve(currentTransaction(), request.caller.id, claimId);
  }

  @Post('ops/catalogue/claims/:claimId/reject')
  @Roles(...REVIEWERS)
  @HttpCode(200)
  rejectBrandClaim(@Req() request: Signed, @Param('claimId') claimId: string, @Body() body: Fields) {
    return this.claims.reject(currentTransaction(), request.caller.id, claimId, body?.note);
  }
}
