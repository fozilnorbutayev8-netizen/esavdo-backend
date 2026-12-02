

import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { OtpController } from './otp.controller.js';
import { OtpService } from './otp.service.js';
import { UsersModule } from '../users/users.module.js';
import { OTP_HASH_SECRET, OTP_STORE } from './otp-store.js';
import { SMS_PROVIDER } from './sms-provider.js';
import { createSmsProvider } from './sms-provider.factory.js';
import { RedisConnection } from './redis-connection.js';
import { RedisOtpStore } from './redis-otp.store.js';

@Module({
  imports: [ConfigModule, UsersModule],
  controllers: [OtpController],
  providers: [
    RedisConnection,
    RedisOtpStore,
    {
      provide: OTP_STORE,
      useExisting: RedisOtpStore,
    },
    {
      provide: OTP_HASH_SECRET,
      inject: [ConfigService],
      useFactory: (config: ConfigService) => {
        const secret =
          config.get<string>('OTP_HASH_SECRET') ??
          config.get<string>('JWT_SECRET');
        if (!secret) {
          throw new Error(
            'OTP_HASH_SECRET yoki JWT_SECRET muhit sozlamasida bo‘lishi kerak',
          );
        }
        return secret;
      },
    },
    {
      provide: SMS_PROVIDER,
      inject: [ConfigService],
      useFactory: (config: ConfigService) => {
        return createSmsProvider(
          config.get<string>('NODE_ENV') ?? process.env.NODE_ENV,
          config.get<string>('SMS_PROVIDER'),
        );
      },
    },
    OtpService,
  ],
  exports: [OtpService, RedisConnection],
})
export class OtpModule {}
