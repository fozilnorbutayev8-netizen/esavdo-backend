import { RedisConnection } from '../../otp/redis-connection.js';
import { RedisLoginRateLimitStore } from './redis-login-rate-limit.store.js';

describe('RedisLoginRateLimitStore', () => {
  it('uses an HMAC key without placing the raw phone number in Redis keys', async () => {
    const evalMock = vi.fn().mockResolvedValue([1, 900]);
    const redis = {
      client: { eval: evalMock },
    } as unknown as RedisConnection;
    const store = new RedisLoginRateLimitStore(redis, 'k'.repeat(32));
    const phone = '+998901234567';

    await store.consume({ phone }, { limit: 10, windowSeconds: 900 });

    const [script, options] = evalMock.mock.calls[0] as [
      string,
      { keys: string[]; arguments: string[] },
    ];
    expect(script).toContain("redis.call('INCR'");
    expect(script).toContain("redis.call('TTL'");
    expect(script).toContain("redis.call('EXPIRE'");
    expect(options.keys[0]).toMatch(/^esavdo:login-rate:phone:[a-f0-9]{64}$/);
    expect(options.keys[0]).not.toContain(phone);
    expect(options.arguments).toEqual(['900']);
  });

  it('keeps the first fixed-window TTL while atomically incrementing each attempt', async () => {
    const evalMock = vi.fn()
      .mockResolvedValueOnce([1, 900])
      .mockResolvedValueOnce([2, 899]);
    const redis = {
      client: { eval: evalMock },
    } as unknown as RedisConnection;
    const store = new RedisLoginRateLimitStore(redis, 'k'.repeat(32));
    const identity = { phone: '+998901234567' };
    const policy = { limit: 10, windowSeconds: 900 };

    await expect(store.consume(identity, policy)).resolves.toEqual({
      allowed: true,
      retryAfterSeconds: 0,
    });
    await expect(store.consume(identity, policy)).resolves.toEqual({
      allowed: true,
      retryAfterSeconds: 0,
    });

    expect(evalMock).toHaveBeenCalledTimes(2);
    expect(evalMock.mock.calls[0]?.[0]).toContain("if ttl < 0 then");
    expect(evalMock.mock.calls[1]?.[0]).toContain("if ttl < 0 then");
  });

  it('allows attempt 10, blocks attempt 11, and returns the remaining TTL', async () => {
    const evalMock = vi.fn()
      .mockResolvedValueOnce([10, 900])
      .mockResolvedValueOnce([11, 437]);
    const redis = {
      client: { eval: evalMock },
    } as unknown as RedisConnection;
    const store = new RedisLoginRateLimitStore(redis, 'k'.repeat(32));
    const identity = { phone: '+998901234567' };
    const policy = { limit: 10, windowSeconds: 900 };

    await expect(store.consume(identity, policy)).resolves.toEqual({
      allowed: true,
      retryAfterSeconds: 0,
    });
    await expect(store.consume(identity, policy)).resolves.toEqual({
      allowed: false,
      retryAfterSeconds: 437,
    });
    expect(evalMock).toHaveBeenCalledTimes(2);
  });
});
