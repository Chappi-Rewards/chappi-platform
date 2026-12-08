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
} from '@nestjs/common';
import { Roles, type Caller, type GatewayRequest } from '../../gateway.js';
import { currentTransaction } from '../../idempotency.js';
import { CasesService } from './cases.service.js';

type Signed = GatewayRequest & { caller: Caller };
const READERS = ['ops_support', 'ops_fraud', 'ops_finance', 'ops_admin'];
const HANDLERS = ['ops_fraud', 'ops_admin'];
const DECIDERS = ['ops_fraud', 'ops_finance', 'ops_admin'];

@Controller('v1/ops/fraud-cases')
export class CasesController {
  constructor(@Inject(CasesService) private readonly cases: CasesService) {}

  @Get()
  @Roles(...READERS)
  listFraudCases(@Query('status') status?: string) {
    return this.cases.list(status);
  }

  @Get(':caseId')
  @Roles(...READERS)
  getFraudCase(@Param('caseId') caseId: string) {
    return this.cases.get(caseId);
  }

  @Post(':caseId/notes')
  @Roles(...HANDLERS)
  @HttpCode(200)
  addFraudCaseNote(
    @Req() request: Signed,
    @Param('caseId') caseId: string,
    @Body() body: Record<string, unknown> | null,
  ) {
    return this.cases.addNote(
      currentTransaction(),
      request.caller,
      caseId,
      body ?? {},
    );
  }

  @Post(':caseId/hold')
  @Roles(...HANDLERS)
  @HttpCode(200)
  holdFraudCase(
    @Req() request: Signed,
    @Param('caseId') caseId: string,
    @Body() body: Record<string, unknown> | null,
  ) {
    return this.cases.hold(
      currentTransaction(),
      request.caller,
      caseId,
      body ?? {},
    );
  }

  @Post(':caseId/actions')
  @Roles(...HANDLERS)
  @HttpCode(200)
  requestFraudAction(
    @Req() request: Signed,
    @Param('caseId') caseId: string,
    @Body() body: Record<string, unknown> | null,
  ) {
    return this.cases.request(
      currentTransaction(),
      request.caller,
      caseId,
      body ?? {},
    );
  }

  @Post(':caseId/actions/approve')
  @Roles(...DECIDERS)
  @HttpCode(200)
  approveFraudAction(@Req() request: Signed, @Param('caseId') caseId: string) {
    return this.cases.approve(currentTransaction(), request.caller, caseId);
  }

  @Post(':caseId/actions/reject')
  @Roles(...DECIDERS)
  @HttpCode(200)
  rejectFraudAction(
    @Req() request: Signed,
    @Param('caseId') caseId: string,
    @Body() body: Record<string, unknown> | null,
  ) {
    return this.cases.reject(
      currentTransaction(),
      request.caller,
      caseId,
      body ?? {},
    );
  }
}
