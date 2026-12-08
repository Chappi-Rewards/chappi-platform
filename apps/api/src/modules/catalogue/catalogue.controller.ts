import { Body, Controller, Get, HttpCode, Inject, Param, Post, Query, Req } from '@nestjs/common';
import { Roles, type Caller, type GatewayRequest } from '../../gateway.js';
import { currentTransaction } from '../../idempotency.js';
import { CatalogueService } from './catalogue.service.js';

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
