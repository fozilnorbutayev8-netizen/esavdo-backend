

import {
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { JwtService } from '@nestjs/jwt';
import { randomUUID } from 'node:crypto';
import { DataSource } from 'typeorm';
import { UsersService } from '../users/users.service.js';
import type { User } from '../users/user.entity.js';
import * as bcrypt from 'bcrypt';
import { DUMMY_BCRYPT_HASH } from './dummy-password-hash.js';
import { AuthSession } from './sessions/auth-session.entity.js';
import { AuthSessionEventType } from './sessions/auth-session-event.entity.js';
import { getDeviceNameFromUserAgent } from './sessions/device-name.js';

@Injectable()
export class AuthService {
  constructor(
    private readonly usersService: UsersService,
    private readonly jwtService: JwtService,
    @InjectDataSource() private readonly dataSource: DataSource,
  ) {}

  async login(
    phone: string,
    password: string,
    userAgent?: string,
  ): Promise<{ access_token: string }> {
    const user =
      await this.usersService.findByPhoneWithPassword(phone);

    const isPasswordValid = await bcrypt.compare(
      password,
      user?.passwordHash || DUMMY_BCRYPT_HASH,
    );

    if (!user || !isPasswordValid || !user.isActive) {
      throw new UnauthorizedException(
        'Telefon raqami yoki parol noto‘g‘ri',
      );
    }

    const sessionId = randomUUID();
    const loginAt = new Date();
    const payload = {
      sub: user.id,
      phone: user.phone,
      sid: sessionId,
    };
    const accessToken = await this.jwtService.signAsync(payload);
    const decodedPayload: unknown = this.jwtService.decode(accessToken);
    const expiration =
      decodedPayload !== null && typeof decodedPayload === 'object'
        ? (decodedPayload as { exp?: unknown }).exp
        : undefined;

    if (typeof expiration !== 'number' || !Number.isFinite(expiration)) {
      throw new Error('Signed access token is missing a valid expiration');
    }

    await this.dataSource.transaction(async (manager) => {
      // Serialize session creation with logout/revoke-all for this user.
      // Keep this lock first, matching AuthSessionsService's lock order.
      await manager.query(
        'SELECT "id" FROM "users" WHERE "id" = $1::uuid FOR UPDATE',
        [user.id],
      );
      const sessionRepository = manager.getRepository(AuthSession);
      const session = sessionRepository.create({
        id: sessionId,
        user: { id: user.id } as User,
        deviceName: getDeviceNameFromUserAgent(userAgent),
        createdAt: loginAt,
        lastSeenAt: loginAt,
        expiresAt: new Date(expiration * 1000),
        revokedAt: null,
      });
      await sessionRepository.save(session);
      await manager.query(
        `INSERT INTO "auth_session_events"
           ("event_type", "actor_user_id", "target_user_id", "session_id",
            "affected_session_count", "outcome", "reason", "occurred_at")
         VALUES ($1, $2::uuid, $3::uuid, $4::uuid, NULL, 'succeeded', NULL, $5)`,
        [AuthSessionEventType.LOGIN, user.id, user.id, sessionId, loginAt],
      );
    });

    return {
      access_token: accessToken,
    };
  }
}
