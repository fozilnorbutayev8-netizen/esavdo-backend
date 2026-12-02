
import { Module } from '@nestjs/common';
import { AuthController } from './auth.controller.js';
import { AuthService } from './auth.service.js';
import { UsersModule } from '../users/users.module.js';
import { RolesModule } from '../roles/roles.module.js';
import { SecurityModule } from './security.module.js';
import { LoginRateLimitModule } from './login-rate-limit/login-rate-limit.module.js';

@Module({
  imports: [UsersModule, RolesModule, SecurityModule, LoginRateLimitModule],
  controllers: [AuthController],
  providers: [AuthService],
  exports: [AuthService],
})
export class AuthModule {}
