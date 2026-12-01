import { Inject, Injectable } from '@nestjs/common';
import { createHmac } from 'node:crypto';
import { RedisConnection } from './redis-connection.js';
import { OTP_HASH_SECRET } from './otp-store.js';
import type {
  OtpStore,
  OtpVerificationResult,
} from './otp-store.js';

const ISSUE_SCRIPT = `
if redis.call('EXISTS', KEYS[2]) == 1 then
  return 0
end
redis.call('SET', KEYS[2], '1', 'EX', ARGV[2])
redis.call('SET', KEYS[1], cjson.encode({ codeHash = ARGV[1], attempts = 0 }), 'EX', ARGV[3])
return 1
`;

const VERIFY_SCRIPT = `
local raw = redis.call('GET', KEYS[1])
if not raw then
  return -1
end
local otp = cjson.decode(raw)
if otp.codeHash == ARGV[1] then
  redis.call('DEL', KEYS[1])
  return 1
end
otp.attempts = otp.attempts + 1
if otp.attempts >= tonumber(ARGV[2]) then
  redis.call('DEL', KEYS[1])
  return -2
end
redis.call('SET', KEYS[1], cjson.encode(otp), 'KEEPTTL')
return otp.attempts
`;

@Injectable()
export class RedisOtpStore implements OtpStore {
  constructor(
    private readonly redis: RedisConnection,
    @Inject(OTP_HASH_SECRET) private readonly hashSecret: string,
  ) {}

  async issue(
    phone: string,
    codeHash: string,
    ttlSeconds: number,
    cooldownSeconds: number,
  ): Promise<boolean> {
    const keys = this.keysFor(phone);
    const result = await this.redis.client.eval(ISSUE_SCRIPT, {
      keys: [keys.otp, keys.cooldown],
      arguments: [codeHash, String(cooldownSeconds), String(ttlSeconds)],
    });
    return Number(result) === 1;
  }

  async verify(
    phone: string,
    codeHash: string,
    maxAttempts: number,
  ): Promise<OtpVerificationResult> {
    const { otp } = this.keysFor(phone);
    const result = Number(
      await this.redis.client.eval(VERIFY_SCRIPT, {
        keys: [otp],
        arguments: [codeHash, String(maxAttempts)],
      }),
    );

    if (result === 1) return { status: 'accepted' };
    if (result === -1) return { status: 'missing' };
    if (result === -2) return { status: 'locked' };
    return {
      status: 'invalid',
      attemptsRemaining: maxAttempts - result,
    };
  }

  async clear(phone: string): Promise<void> {
    const { otp, cooldown } = this.keysFor(phone);
    await this.redis.client.del([otp, cooldown]);
  }

  private keysFor(phone: string): { otp: string; cooldown: string } {
    const phoneKey = createHmac('sha256', this.hashSecret)
      .update(phone)
      .digest('hex');
    return {
      otp: `esavdo:otp:${phoneKey}`,
      cooldown: `esavdo:otp-cooldown:${phoneKey}`,
    };
  }
}
