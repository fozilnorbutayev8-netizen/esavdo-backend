import { ServiceUnavailableException } from '@nestjs/common';
import { LoginRateLimiter } from './login-rate-limiter.service.js';
import type { LoginRateLimitStore } from './login-rate-limit.store.js';

describe('LoginRateLimiter', () => {
  it('uses the phone policy of 10 attempts per 15 minutes', async () => {
    const consume = vi.fn().mockResolvedValue({
      allowed: true,
      retryAfterSeconds: 0,
    });
    const limiter = new LoginRateLimiter({ consume } as unknown as LoginRateLimitStore);

    await expect(limiter.consumePhone('+998901234567')).resolves.toEqual({
      allowed: true,
      retryAfterSeconds: 0,
    });
    expect(consume).toHaveBeenCalledWith(
      { phone: '+998901234567' },
      { limit: 10, windowSeconds: 900 },
    );
  });

  it('fails closed with 503 when the store is unavailable', async () => {
    const consume = vi.fn().mockRejectedValue(new Error('Redis unavailable'));
    const limiter = new LoginRateLimiter({ consume } as unknown as LoginRateLimitStore);

    await expect(limiter.consumePhone('+998901234567')).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
  });
});
