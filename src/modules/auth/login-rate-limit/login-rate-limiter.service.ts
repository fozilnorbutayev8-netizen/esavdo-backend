import { Inject, Injectable, ServiceUnavailableException } from '@nestjs/common';
import { LOGIN_RATE_LIMIT_STORE } from './login-rate-limit.store.js';
import type {
  LoginRateLimitDecision,
  LoginRateLimitStore,
} from './login-rate-limit.store.js';

const PHONE_LOGIN_LIMIT = 10;
const PHONE_LOGIN_WINDOW_SECONDS = 15 * 60;

@Injectable()
export class LoginRateLimiter {
  constructor(
    @Inject(LOGIN_RATE_LIMIT_STORE)
    private readonly store: LoginRateLimitStore,
  ) {}

  async consumePhone(phone: string): Promise<LoginRateLimitDecision> {
    try {
      return await this.store.consume(
        { phone },
        {
          limit: PHONE_LOGIN_LIMIT,
          windowSeconds: PHONE_LOGIN_WINDOW_SECONDS,
        },
      );
    } catch {
      throw new ServiceUnavailableException(
        'Kirish xavfsizligini tekshirish xizmati vaqtincha mavjud emas',
      );
    }
  }
}
