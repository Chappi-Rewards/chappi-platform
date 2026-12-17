import { randomInt } from 'node:crypto';
import {
  SIGN_IN_CODE_DIGITS,
  SIGN_IN_CODE_MAX_ATTEMPTS,
  SIGN_IN_CODE_RESEND_SECONDS,
  SIGN_IN_CODE_TTL_SECONDS,
  SIGN_IN_CODES_PER_DEVICE_PER_HOUR,
  SIGN_IN_CODES_PER_PHONE_PER_HOUR,
} from '../../../../../packages/config/params.js';

// The Redis calls the code store needs; ioredis provides them.
export interface CodeRedis {
  eval(script: string, numberOfKeys: number, ...args: (string | number)[]): Promise<unknown>;
}

export type IssueResult = { code: string } | { retryAfter: number };
export type CheckResult = 'ok' | 'wrong' | 'none';

const HOUR = 3600;

// Refuses while the resend gap or either hourly limit is reached; otherwise counts the request
// and stores the code's hash with no attempts used. Returns 0 or the seconds to wait.
const issueScript = `
local gap = redis.call('TTL', KEYS[1])
if gap > 0 then return gap end
for i = 2, 3 do
  local used = tonumber(redis.call('GET', KEYS[i]) or '0')
  if used >= tonumber(ARGV[i + 1]) then
    local wait = redis.call('TTL', KEYS[i])
    if wait < 1 then wait = 1 end
    return wait
  end
end
for i = 2, 3 do
  if redis.call('INCR', KEYS[i]) == 1 then redis.call('EXPIRE', KEYS[i], ARGV[5]) end
end
redis.call('SET', KEYS[1], '1', 'EX', ARGV[2])
redis.call('DEL', KEYS[4])
redis.call('HSET', KEYS[4], 'code', ARGV[1], 'attempts', 0)
redis.call('EXPIRE', KEYS[4], ARGV[6])
return 0
`;

// Uses one attempt. The code is removed once it matches or the attempts run out.
const checkScript = `
if redis.call('EXISTS', KEYS[1]) == 0 then return 0 end
local attempts = redis.call('HINCRBY', KEYS[1], 'attempts', 1)
if redis.call('HGET', KEYS[1], 'code') == ARGV[1] then
  redis.call('DEL', KEYS[1])
  return 1
end
if attempts >= tonumber(ARGV[2]) then redis.call('DEL', KEYS[1]) end
return 2
`;

// Codes live only in Redis, as a keyed hash, for SIGN_IN_CODE_TTL_SECONDS.
export class SignInCodes {
  constructor(
    private readonly redis: CodeRedis,
    private readonly hash: (value: string) => string,
    // Staging only: listed test phones always get the same code, since no SMS is sent there.
    private readonly testerCode?: (phoneKey: string) => string | undefined,
  ) {}

  async issue(phoneKey: string, deviceKey: string): Promise<IssueResult> {
    const code = this.testerCode?.(phoneKey) ?? String(randomInt(0, 10 ** SIGN_IN_CODE_DIGITS)).padStart(SIGN_IN_CODE_DIGITS, '0');
    const wait = await this.redis.eval(
      issueScript,
      4,
      `identity:code-gap:${phoneKey}`,
      `identity:codes-phone:${phoneKey}`,
      `identity:codes-device:${deviceKey}`,
      `identity:code:${phoneKey}`,
      this.hash(code),
      SIGN_IN_CODE_RESEND_SECONDS,
      SIGN_IN_CODES_PER_PHONE_PER_HOUR,
      SIGN_IN_CODES_PER_DEVICE_PER_HOUR,
      HOUR,
      SIGN_IN_CODE_TTL_SECONDS,
    );
    if (typeof wait !== 'number') throw new Error('Invalid Redis response for a sign-in code');
    return wait > 0 ? { retryAfter: wait } : { code };
  }

  // Forgets a code that could not be sent, so the person can ask again at once.
  async release(phoneKey: string): Promise<void> {
    await this.redis.eval(
      "redis.call('DEL', KEYS[1], KEYS[2]) return 0",
      2,
      `identity:code-gap:${phoneKey}`,
      `identity:code:${phoneKey}`,
    );
  }

  async check(phoneKey: string, code: string): Promise<CheckResult> {
    const result = await this.redis.eval(
      checkScript,
      1,
      `identity:code:${phoneKey}`,
      this.hash(code),
      SIGN_IN_CODE_MAX_ATTEMPTS,
    );
    if (result === 1) return 'ok';
    if (result === 2) return 'wrong';
    if (result === 0) return 'none';
    throw new Error('Invalid Redis response for a sign-in check');
  }
}
