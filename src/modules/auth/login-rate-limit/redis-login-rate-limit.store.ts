import { createHmac } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { RedisConnection } from '../../otp/redis-connection.js';
import { LOGIN_RATE_LIMIT_SECRET } from './login-rate-limit.store.js';
import type {
  LoginRateLimitDecision,
  LoginRateLimitIdentity,
  LoginRateLimitPolicy,
  LoginRateLimitStore,
} from './login-rate-limit.store.js';

const CONSUME_SCRIPT = `
local count = redis.call('INCR', KEYS[1])
local ttl = redis.call('TTL', KEYS[1])
if ttl < 0 then
  redis.call('EXPIRE', KEYS[1], ARGV[1])
  ttl = tonumber(ARGV[1])
end
return { count, ttl }
`;

@Injectable()
export class RedisLoginRateLimitStore implements LoginRateLimitStore {
  constructor(
    private readonly redis: RedisConnection,
    @Inject(LOGIN_RATE_LIMIT_SECRET) private readonly secret: string,
  ) {}

  async consume(
    identity: LoginRateLimitIdentity,
    policy: LoginRateLimitPolicy,
  ): Promise<LoginRateLimitDecision> {
    const scope = identity.ip === undefined ? 'phone' : 'ip-phone';
    const identifier =
      identity.ip === undefined
        ? identity.phone
        : `${identity.ip}\u0000${identity.phone}`;
    const digest = createHmac('sha256', this.secret)
      .update(`${scope}\u0000${identifier}`)
      .digest('hex');
    const key = `esavdo:login-rate:${scope}:${digest}`;
    const reply = await this.redis.client.eval(CONSUME_SCRIPT, {
      keys: [key],
      arguments: [String(policy.windowSeconds)],
    });

    if (!Array.isArray(reply) || reply.length !== 2) {
      throw new Error('Unexpected login rate limit response from Redis');
    }

    const count = Number(reply[0]);
    const ttl = Number(reply[1]);
    if (!Number.isFinite(count) || !Number.isFinite(ttl)) {
      throw new Error('Invalid login rate limit response from Redis');
    }

    const allowed = count <= policy.limit;
    return {
      allowed,
      retryAfterSeconds: allowed ? 0 : Math.max(1, ttl),
    };
  }
}
