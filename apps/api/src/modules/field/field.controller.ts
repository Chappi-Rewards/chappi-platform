import { Body, Controller, Get, HttpCode, Inject, Param, Post, Put, Query, Req } from '@nestjs/common';
import type { Pool } from 'pg';
import { Roles, type Caller, type GatewayRequest } from '../../gateway.js';
import { currentTransaction } from '../../idempotency.js';
import { Field } from './field.service.js';
import { FIELD_POOL } from './tokens.js';

type Signed = GatewayRequest & { caller: Caller };
type Fields = Record<string, unknown> | null;
const OPS = ['ops_admin', 'city_manager', 'ops_support'];

@Controller('v1')
export class FieldController {
  constructor(
    @Inject(Field) private readonly field: Field,
    @Inject(FIELD_POOL) private readonly pool: Pool,
  ) {}

  @Get('field/today')
  @Roles('field_agent')
  getFieldToday(@Req() r: Signed) {
    return this.field.today(this.pool, r.caller);
  }

  @Get('field/prospects/:prospectId')
  @Roles('field_agent')
  getProspect(@Req() r: Signed, @Param('prospectId') id: string) {
    return this.field.prospect(this.pool, r.caller, id);
  }

  @Post('field/prospects/:prospectId/outcome')
  @Roles('field_agent')
  @HttpCode(200)
  recordProspectOutcome(@Req() r: Signed, @Param('prospectId') id: string, @Body() body: Fields) {
    return this.field.prospectOutcome(currentTransaction(), r.caller, id, body ?? {});
  }

  @Post('field/onboardings')
  @Roles('field_agent')
  startOnboarding(@Req() r: Signed, @Body() body: Fields) {
    return this.field.startOnboarding(currentTransaction(), r.caller, body ?? {});
  }

  @Get('field/onboardings/:onboardingId')
  @Roles('field_agent')
  getOnboarding(@Req() r: Signed, @Param('onboardingId') id: string) {
    return this.field.getOnboarding(this.pool, r.caller, id);
  }

  @Put('field/onboardings/:onboardingId/location')
  @Roles('field_agent')
  setOnboardingLocation(@Req() r: Signed, @Param('onboardingId') id: string, @Body() body: Fields) {
    return this.field.setLocation(currentTransaction(), r.caller, id, body ?? {});
  }

  @Put('field/onboardings/:onboardingId/kit')
  @Roles('field_agent')
  setOnboardingKit(@Req() r: Signed, @Param('onboardingId') id: string, @Body() body: Fields) {
    return this.field.setKit(currentTransaction(), r.caller, id, body ?? {});
  }

  @Post('field/onboardings/:onboardingId/finish')
  @Roles('field_agent')
  @HttpCode(200)
  finishOnboarding(@Req() r: Signed, @Param('onboardingId') id: string) {
    return this.field.finish(currentTransaction(), r.caller, id);
  }

  @Get('field/kit')
  @Roles('field_agent')
  getFieldKit(@Req() r: Signed) {
    return this.field.kit(this.pool, r.caller);
  }

  @Post('field/kit-requests')
  @Roles('field_agent')
  requestKit(@Req() r: Signed, @Body() body: Fields) {
    return this.field.requestKit(currentTransaction(), r.caller, body ?? {});
  }

  @Get('field/follow-ups')
  @Roles('field_agent')
  listFollowUps(@Req() r: Signed) {
    return this.field.followUps(this.pool, r.caller);
  }

  @Post('field/follow-ups/:storeId/visits')
  @Roles('field_agent')
  @HttpCode(200)
  recordFollowUpVisit(@Req() r: Signed, @Param('storeId') storeId: string, @Body() body: Fields) {
    return this.field.recordVisit(currentTransaction(), r.caller, storeId, body ?? {});
  }

  @Get('field/audits')
  @Roles('field_agent')
  listFieldAudits(@Req() r: Signed) {
    return this.field.audits(this.pool, r.caller);
  }

  @Post('field/audits/:auditId')
  @Roles('field_agent')
  @HttpCode(200)
  submitFieldAudit(@Req() r: Signed, @Param('auditId') id: string, @Body() body: Fields) {
    return this.field.submitAudit(currentTransaction(), r.caller, id, body ?? {});
  }

  @Get('field/team')
  @Roles('field_supervisor')
  getFieldTeam(@Req() r: Signed) {
    return this.field.team(this.pool, r.caller);
  }

  @Get('field/team/:agentId')
  @Roles('field_supervisor')
  getTeamAgent(@Req() r: Signed, @Param('agentId') id: string) {
    return this.field.teamAgent(this.pool, r.caller, id);
  }

  @Post('photos')
  @Roles('field_agent', 'field_supervisor', 'merchant_owner', 'merchant_staff')
  uploadPhoto(@Req() r: Signed, @Body() body: Fields) {
    return this.field.uploadPhoto(currentTransaction(), r.caller, body ?? {});
  }

  @Get('ops/field')
  @Roles(...OPS)
  getFieldSummary(@Req() r: Signed, @Query('city') city?: string) {
    return this.field.citySummary(this.pool, r.caller, city);
  }

  @Get('ops/field/agents/:agentId')
  @Roles(...OPS)
  getFieldAgent(@Req() r: Signed, @Param('agentId') id: string) {
    return this.field.opsAgent(this.pool, r.caller, id);
  }

  @Post('ops/field/agents/:agentId/ride-along')
  @Roles('ops_admin', 'city_manager', 'field_supervisor')
  @HttpCode(200)
  assignRideAlong(@Req() r: Signed, @Param('agentId') id: string, @Body() body: Fields) {
    return this.field.rideAlong(currentTransaction(), r.caller, id, body ?? {});
  }

  @Get('ops/field/hubs')
  @Roles(...OPS)
  listFieldHubs(@Req() r: Signed, @Query('city') city?: string) {
    return this.field.hubs(this.pool, r.caller, city);
  }

  @Get('ops/cities')
  @Roles(...OPS)
  listCities() {
    return this.field.cities(this.pool);
  }

  @Get('ops/cities/:city/checklist')
  @Roles(...OPS)
  getCityChecklist(@Param('city') city: string) {
    return this.field.checklist(this.pool, city);
  }

  @Post('ops/cities/:city/checklist/:itemId/done')
  @Roles('ops_admin', 'city_manager')
  @HttpCode(200)
  completeChecklistItem(@Req() r: Signed, @Param('city') city: string, @Param('itemId') itemId: string, @Body() body: Fields) {
    return this.field.completeItem(currentTransaction(), r.caller, city, itemId, body ?? {});
  }
}
