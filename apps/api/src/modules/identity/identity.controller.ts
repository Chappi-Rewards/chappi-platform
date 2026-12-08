import { Body, Controller, Get, HttpCode, Inject, Post, Put, Req } from '@nestjs/common';
import { PublicWrite, type Caller, type GatewayRequest } from '../../gateway.js';
import { currentTransaction } from '../../idempotency.js';
import { IdentityService } from './identity.service.js';

type Signed = GatewayRequest & { caller: Caller };

// The device a code request comes from: the app's install ID when it sends one, else the
// network address.
function deviceOf(request: GatewayRequest): string {
  const header = request.headers['x-device-id'];
  return typeof header === 'string' && header.length > 0 && header.length <= 200
    ? `id:${header}`
    : `ip:${request.ip}`;
}

@Controller('v1')
export class IdentityController {
  // Explicit, as the test runner's compiler does not emit constructor type metadata.
  constructor(@Inject(IdentityService) private readonly identity: IdentityService) {}

  @Post('auth/codes')
  @PublicWrite()
  @HttpCode(202)
  sendSignInCode(@Req() request: GatewayRequest, @Body() body: { phone?: unknown } | null) {
    return this.identity.sendCode(body?.phone, deviceOf(request));
  }

  @Post('auth/sessions')
  @PublicWrite()
  @HttpCode(201)
  signIn(@Body() body: { phone?: unknown; code?: unknown } | null) {
    return this.identity.signIn(currentTransaction(), body?.phone, body?.code);
  }

  @Post('auth/refresh')
  @PublicWrite()
  @HttpCode(201)
  refreshSession(@Body() body: { refreshToken?: unknown } | null) {
    return this.identity.refresh(currentTransaction(), body?.refreshToken);
  }

  @Post('auth/sign-out')
  @HttpCode(200)
  signOut(@Req() request: Signed, @Body() body: { refreshToken?: unknown } | null) {
    return this.identity.signOut(currentTransaction(), request.caller.id, body?.refreshToken);
  }

  @Get('me')
  getMe(@Req() request: Signed) {
    return this.identity.meForRead(request.caller);
  }

  @Put('me/push-token')
  setMyPushToken(@Req() request: Signed, @Body() body: Record<string, unknown> | null) {
    return this.identity.setPushToken(currentTransaction(), request.caller.id, body ?? {});
  }

  @Put('me/language')
  setMyLanguage(@Req() request: Signed, @Body() body: { language?: unknown } | null) {
    return this.identity.setLanguage(currentTransaction(), request.caller.id, body?.language);
  }
}
