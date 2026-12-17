import { Body, Controller, Get, HttpCode, Inject, Param, Post, Req, Res } from '@nestjs/common';
import type { Pool } from 'pg';
import { Roles, type Caller, type GatewayRequest } from '../../gateway.js';
import { currentTransaction } from '../../idempotency.js';
import { Campaigns } from './campaigns.service.js';
import { CAMPAIGNS_POOL } from './tokens.js';

type Signed = GatewayRequest & { caller: Caller };
type Fields = Record<string, unknown> | null;
const MERCHANT = ['merchant_owner', 'merchant_staff'];

@Controller('v1')
export class CampaignsController {
  constructor(
    @Inject(Campaigns) private readonly campaigns: Campaigns,
    @Inject(CAMPAIGNS_POOL) private readonly pool: Pool,
  ) {}

  @Post('campaigns')
  @Roles('brand')
  async createCampaign(@Req() request: Signed, @Body() body: Fields, @Res({ passthrough: true }) response: { status(code: number): unknown }) {
    const { campaign, created } = await this.campaigns.create(currentTransaction(), request.caller, body ?? {});
    response.status(created ? 201 : 200);
    return campaign;
  }

  @Get('campaigns')
  @Roles('brand')
  listCampaigns(@Req() request: Signed) {
    return this.campaigns.list(this.pool, request.caller);
  }

  @Get('campaigns/:campaignId')
  @Roles('brand')
  getCampaign(@Req() request: Signed, @Param('campaignId') campaignId: string) {
    return this.campaigns.get(this.pool, request.caller, campaignId);
  }

  @Post('campaigns/:campaignId/certificate')
  @Roles('brand')
  @HttpCode(200)
  addCampaignCertificate(@Req() request: Signed, @Param('campaignId') campaignId: string, @Body() body: Fields) {
    return this.campaigns.addCertificate(currentTransaction(), request.caller, campaignId, body ?? {});
  }

  @Post('campaigns/:campaignId/launch')
  @Roles('brand')
  @HttpCode(200)
  launchCampaign(@Req() request: Signed, @Param('campaignId') campaignId: string) {
    return this.campaigns.launch(currentTransaction(), request.caller, campaignId);
  }

  @Post('campaigns/:campaignId/pause')
  @Roles('brand')
  @HttpCode(200)
  pauseCampaign(@Req() request: Signed, @Param('campaignId') campaignId: string) {
    return this.campaigns.pause(currentTransaction(), request.caller, campaignId);
  }

  @Post('campaigns/:campaignId/resume')
  @Roles('brand')
  @HttpCode(200)
  resumeCampaign(@Req() request: Signed, @Param('campaignId') campaignId: string) {
    return this.campaigns.resume(currentTransaction(), request.caller, campaignId);
  }

  @Post('campaigns/:campaignId/end')
  @Roles('brand')
  @HttpCode(200)
  endCampaign(@Req() request: Signed, @Param('campaignId') campaignId: string) {
    return this.campaigns.end(currentTransaction(), request.caller, campaignId);
  }

  @Get('campaigns/:campaignId/results')
  @Roles('brand')
  getCampaignResults(@Req() request: Signed, @Param('campaignId') campaignId: string) {
    return this.campaigns.results(this.pool, request.caller, campaignId);
  }

  @Get('brand/wallet')
  @Roles('brand')
  getBrandWallet(@Req() request: Signed) {
    return this.campaigns.walletOf(this.pool, request.caller);
  }

  @Get('stores/:storeId/campaigns')
  @Roles(...MERCHANT)
  listStoreCampaigns(@Req() request: Signed, @Param('storeId') storeId: string) {
    return this.campaigns.forStore(this.pool, request.caller, storeId);
  }

  @Post('stores/:storeId/campaigns/:campaignId/join')
  @Roles('merchant_owner')
  @HttpCode(200)
  joinCampaign(@Req() request: Signed, @Param('storeId') storeId: string, @Param('campaignId') campaignId: string) {
    return this.campaigns.join(currentTransaction(), request.caller, storeId, campaignId);
  }

  @Get('offers')
  @Roles('shopper')
  listShopperOffers() {
    return this.campaigns.offers(this.pool);
  }
}
