import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { JwtModule, type JwtModuleOptions } from '@nestjs/jwt';
import { TypeOrmModule } from '@nestjs/typeorm';
import { User } from '../users/user.entity.js';
import { AuthSession } from './sessions/auth-session.entity.js';
import { AuthSessionEvent } from './sessions/auth-session-event.entity.js';
import { CurrentUserLoader } from './current-user-loader.service.js';
import { JwtAuthGuard } from './jwt-auth.guard.js';

export function createJwtModuleOptions(secret: string | undefined): JwtModuleOptions {
  if (!secret || Buffer.byteLength(secret, 'utf8') < 32) {
    throw new Error(
      'JWT_SECRET must be configured and contain at least 32 UTF-8 bytes',
    );
  }

  return {
    secret,
    signOptions: { algorithm: 'HS256', expiresIn: '1d' },
    verifyOptions: { algorithms: ['HS256'] },
  };
}

@Module({
  imports: [
    TypeOrmModule.forFeature([User, AuthSession, AuthSessionEvent]),
    JwtModule.registerAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (configService: ConfigService) =>
        createJwtModuleOptions(configService.get<string>('JWT_SECRET')),
    }),
  ],
  providers: [CurrentUserLoader, JwtAuthGuard],
  exports: [JwtModule, JwtAuthGuard],
})
export class SecurityModule {}
