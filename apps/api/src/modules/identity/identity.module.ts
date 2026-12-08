import { Module, type DynamicModule } from '@nestjs/common';
import type { Pool } from 'pg';
import { TokenAuthenticator } from './authenticator.js';
import { FieldCipher, type IdentityKeys } from './cipher.js';
import { SignInCodes, type CodeRedis } from './codes.js';
import { IdentityController } from './identity.controller.js';
import { IdentityService } from './identity.service.js';
import type { SendCode } from './send-code.js';
import { AccessTokens } from './tokens.js';

export interface IdentityOptions {
  pool: Pool;
  redis: CodeRedis;
  keys: IdentityKeys;
  sendCode: SendCode;
}

export interface Identity {
  module: DynamicModule;
  authenticator: TokenAuthenticator;
  service: IdentityService;
}

@Module({})
export class IdentityModule {}

export function identity(options: IdentityOptions): Identity {
  const cipher = new FieldCipher(options.keys);
  const tokens = new AccessTokens(options.keys.token);
  const codes = new SignInCodes(options.redis, (code) => cipher.lookup(`code:${code}`).toString('hex'));
  const service = new IdentityService({ pool: options.pool, cipher, codes, sendCode: options.sendCode, tokens });
  return {
    module: {
      module: IdentityModule,
      controllers: [IdentityController],
      providers: [{ provide: IdentityService, useValue: service }],
    },
    authenticator: new TokenAuthenticator(tokens),
    service,
  };
}
