import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Param,
  Post,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import { Roles, type GatewayRequest } from '../../gateway.js';
import { currentTransaction } from '../../idempotency.js';
import { VerificationService } from './verification.service.js';

type Signed = GatewayRequest & {
  caller: NonNullable<GatewayRequest['caller']>;
};
const MERCHANT = ['merchant_owner', 'merchant_staff'];

@Controller('v1')
export class VerificationController {
  constructor(
    @Inject(VerificationService) private readonly sales: VerificationService,
  ) {}

  @Post('stores/:storeId/sales')
  @Roles(...MERCHANT)
  async createSale(
    @Req() request: Signed,
    @Param('storeId') storeId: string,
    @Body() body: Record<string, unknown> | null,
    @Res({ passthrough: true }) response: { status(code: number): unknown },
  ) {
    const { sale, created } = await this.sales.createSale(
      currentTransaction(),
      request.caller,
      storeId,
      body ?? {},
    );
    response.status(created ? 201 : 200);
    return sale;
  }

  @Get('stores/:storeId/sales')
  @Roles(...MERCHANT)
  listStoreSales(
    @Req() request: Signed,
    @Param('storeId') storeId: string,
    @Query('cursor') cursor?: string,
    @Query('limit') limit?: string,
  ) {
    return this.sales.listForStore(request.caller, storeId, {
      cursor,
      limit: limit ? Number(limit) || undefined : undefined,
    });
  }

  @Get('sales/:saleId')
  getSale(@Req() request: Signed, @Param('saleId') saleId: string) {
    return this.sales.sale(request.caller, saleId);
  }

  @Post('sales/:saleId/phone-code')
  @Roles(...MERCHANT)
  @HttpCode(200)
  sendSalePhoneCode(
    @Req() request: Signed,
    @Param('saleId') saleId: string,
    @Body() body: Record<string, unknown> | null,
  ) {
    return this.sales.sendPhoneCode(
      currentTransaction(),
      request.caller,
      saleId,
      body ?? {},
    );
  }

  @Post('sales/:saleId/phone-code/confirm')
  @Roles(...MERCHANT)
  @HttpCode(200)
  confirmSalePhoneCode(
    @Req() request: Signed,
    @Param('saleId') saleId: string,
    @Body() body: Record<string, unknown> | null,
  ) {
    return this.sales.confirmPhoneCode(
      currentTransaction(),
      request.caller,
      saleId,
      body ?? {},
    );
  }

  @Post('sale-claims')
  @Roles('shopper')
  @HttpCode(200)
  claimSale(
    @Req() request: Signed,
    @Body() body: Record<string, unknown> | null,
  ) {
    return this.sales.claim(currentTransaction(), request.caller, body ?? {});
  }
}
