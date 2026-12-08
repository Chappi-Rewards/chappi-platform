import { Body, Controller, Get, HttpCode, Inject, Post, Put, Req } from '@nestjs/common';
import { Roles, type Caller, type GatewayRequest } from '../../gateway.js';
import { currentTransaction } from '../../idempotency.js';
import { AccountService } from './account.service.js';

type Signed = GatewayRequest & { caller: Caller };
type Fields = Record<string, unknown> | null;

// The shopper's own account. A staff session on a shop device is not the person's shopper
// account, so it has no shopper role and cannot reach these routes.
@Controller('v1/me')
@Roles('shopper')
export class AccountController {
  constructor(@Inject(AccountService) private readonly account: AccountService) {}

  @Put('profile')
  setMyProfile(@Req() request: Signed, @Body() body: Fields) {
    return this.account.setProfile(currentTransaction(), request.caller.id, body ?? {});
  }

  @Get('transaction-pin')
  getMyPinState(@Req() request: Signed) {
    return this.account.pinState(request.caller.id);
  }

  @Put('transaction-pin')
  setMyTransactionPin(@Req() request: Signed, @Body() body: Fields) {
    return this.account.setPin(currentTransaction(), request.caller.id, body ?? {});
  }

  @Put('fingerprint')
  setMyFingerprint(@Req() request: Signed, @Body() body: Fields) {
    return this.account.setFingerprint(currentTransaction(), request.caller.id, body ?? {});
  }

  @Get('consents')
  listMyConsents(@Req() request: Signed) {
    return this.account.consents(request.caller.id);
  }

  @Post('consents')
  @HttpCode(201)
  recordMyConsent(@Req() request: Signed, @Body() body: Fields) {
    return this.account.recordConsent(currentTransaction(), request.caller.id, body ?? {});
  }

  @Post('data-requests')
  @HttpCode(201)
  requestMyData(@Req() request: Signed, @Body() body: Fields) {
    return this.account.requestData(currentTransaction(), request.caller.id, body?.kind);
  }
}
