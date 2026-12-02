import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { OtpModule } from '../../otp/otp.module.js';
import { LOGIN_RATE_LIMIT_SECRET, LOGIN_RATE_LIMIT_STORE } from './login-rate-limit.store.js';
import { LoginRateLimiter } from './login-rate-limiter.service.js';
import { RedisLoginRateLimitStore } from './redis-login-rate-limit.store.js';

export function validateLoginRateLimitSecret(
  secret: string | undefined,
  jwtSecret: string | undefined,
): string {
  if (
    !secret ||
    Buffer.byteLength(secret, 'utf8') < 32 ||
    secret === jwtSecret
  ) {
    throw new Error(
      'LOGIN_RATE_LIMIT_SECRET must be distinct from JWT_SECRET and contain at least 32 UTF-8 bytes',
    );
  }

  return secret;
}

@Module({
  imports: [ConfigModule, OtpModule],
  providers: [
    {
      provide: LOGIN_RATE_LIMIT_SECRET,
      inject: [ConfigService],
      useFactory: (config: ConfigService) =>
        validateLoginRateLimitSecret(
          config.get<string>('LOGIN_RATE_LIMIT_SECRET'),
          config.get<string>('JWT_SECRET'),
        ),
    },
    {
      provide: LOGIN_RATE_LIMIT_STORE,
      useClass: RedisLoginRateLimitStore,
    },
    LoginRateLimiter,
  ],
  exports: [LoginRateLimiter],
})
export class LoginRateLimitModule {}
