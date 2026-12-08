import { generateKeyPairSync, sign, type JsonWebKey } from 'node:crypto';

// An RSA key like Keycloak's, and tokens signed with it, for tests.
export function signingKey(kid: string) {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', {
    modulusLength: 2048,
  });
  const jwk = {
    ...(publicKey.export({ format: 'jwk' }) as JsonWebKey),
    kid,
    use: 'sig',
  };
  const token = (
    claims: Record<string, unknown>,
    header: Record<string, unknown> = {},
  ) => {
    const head = Buffer.from(
      JSON.stringify({ alg: 'RS256', typ: 'JWT', kid, ...header }),
    ).toString('base64url');
    const body = Buffer.from(JSON.stringify(claims)).toString('base64url');
    const signature = sign(
      'RSA-SHA256',
      Buffer.from(`${head}.${body}`),
      privateKey,
    ).toString('base64url');
    return `${head}.${body}.${signature}`;
  };
  return { jwk, token };
}
