import { Module, type DynamicModule } from '@nestjs/common';
import type { Pool } from 'pg';
import { AccountController } from './account.controller.js';
import { AccountService } from './account.service.js';
import { TokenAuthenticator } from './authenticator.js';
import { FieldCipher, type IdentityKeys } from './cipher.js';
import { SignInCodes } from './codes.js';
import { IdentityController } from './identity.controller.js';
import { IdentityService } from './identity.service.js';
import type { SendCode } from './send-code.js';
import { StaffController } from './staff.controller.js';
import { StaffService, type PinRedis } from './staff.service.js';
import { AccessTokens } from './tokens.js';
import { WebTokens, type SigningKeySource } from './web-tokens.js';

export interface IdentityOptions {
  pool: Pool;
  redis: PinRedis;
  keys: IdentityKeys;
  sendCode: SendCode;
  // Staging only (refused by the runtime in production): these phones, as +234 and 10 digits,
  // get this code instead of a random one.
  testers?: { phones: string[]; code: string };
  // Keycloak for web users; leave out to accept only phone sign-in tokens.
  web?: { issuer: string; clients: string[]; keys: SigningKeySource };
}

export interface Identity {
  module: DynamicModule;
  authenticator: TokenAuthenticator;
  service: IdentityService;
  staff: StaffService;
  account: AccountService;
}

@Module({})
export class IdentityModule {}

export function identity(options: IdentityOptions): Identity {
  const cipher = new FieldCipher(options.keys);
  const tokens = new AccessTokens(options.keys.token);
  const testerKeys = new Set((options.testers?.phones ?? []).map((phone) => cipher.lookup(phone).toString('hex')));
  const codes = new SignInCodes(
    options.redis,
    (code) => cipher.lookup(`code:${code}`).toString('hex'),
    options.testers ? (phoneKey) => (testerKeys.has(phoneKey) ? options.testers!.code : undefined) : undefined,
  );
  const service = new IdentityService({ pool: options.pool, cipher, codes, sendCode: options.sendCode, tokens });
  const staff = new StaffService({
    pool: options.pool,
    redis: options.redis,
    cipher,
    pepper: options.keys.lookup,
    identity: service,
  });
  const account = new AccountService({ pool: options.pool, cipher, pepper: options.keys.lookup, identity: service });
  return {
    module: {
      module: IdentityModule,
      controllers: [IdentityController, StaffController, AccountController],
      providers: [
        { provide: IdentityService, useValue: service },
        { provide: StaffService, useValue: staff },
        { provide: AccountService, useValue: account },
      ],
    },
    authenticator: new TokenAuthenticator(
      tokens,
      options.web && {
        tokens: new WebTokens(options.web.keys, options.web.issuer, new Set(options.web.clients)),
        pool: options.pool,
        cipher,
      },
    ),
    service,
    staff,
    account,
  };
}
