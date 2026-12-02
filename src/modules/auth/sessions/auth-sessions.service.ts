import {
  HttpException,
  HttpStatus,
  Injectable,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager } from 'typeorm';
import {
  AuthSessionEventReason,
  AuthSessionEventType,
} from './auth-session-event.entity.js';

export interface AuthSessionView {
  id: string;
  device_name: string;
  created_at: Date;
  last_seen_at: Date;
  expires_at: Date;
  is_current: boolean;
}

interface SessionRow {
  id: string;
  device_name: string;
  created_at: Date;
  last_seen_at: Date;
  expires_at: Date;
}

function getReturnedRows<T>(result: unknown): T[] {
  if (!Array.isArray(result)) {
    throw new Error('Unexpected PostgreSQL UPDATE RETURNING result');
  }
  if (
    result.length === 2 &&
    Array.isArray(result[0]) &&
    typeof result[1] === 'number'
  ) {
    return result[0] as T[];
  }
  return result as T[];
}

@Injectable()
export class AuthSessionsService {
  constructor(@InjectDataSource() private readonly dataSource: DataSource) {}

  async listActive(userId: string, currentSessionId: string): Promise<AuthSessionView[]> {
    try {
      const rows = (await this.dataSource.query(
        `SELECT "id", "device_name", "created_at", "last_seen_at", "expires_at"
         FROM "auth_sessions"
         WHERE "user_id" = $1::uuid
           AND "revoked_at" IS NULL
           AND "expires_at" > CURRENT_TIMESTAMP
         ORDER BY "created_at" DESC, "id" DESC`,
        [userId],
      )) as SessionRow[];

      return rows.map((row) => ({
        id: row.id,
        device_name: row.device_name,
        created_at: row.created_at,
        last_seen_at: row.last_seen_at,
        expires_at: row.expires_at,
        is_current: row.id === currentSessionId,
      }));
    } catch {
      throw this.databaseUnavailable();
    }
  }

  async logoutCurrent(userId: string, sessionId: string): Promise<void> {
    try {
      await this.dataSource.transaction(async (manager) => {
        await this.lockUser(manager, userId);
        await this.lockSession(manager, userId, sessionId);
        const result = getReturnedRows<{ id: string }>(await manager.query(
          `UPDATE "auth_sessions"
           SET "revoked_at" = clock_timestamp()
           WHERE "id" = $1::uuid
             AND "user_id" = $2::uuid
             AND "revoked_at" IS NULL
             AND "expires_at" > clock_timestamp()
           RETURNING "id"`,
          [sessionId, userId],
        ));

        await this.insertEvent(manager, {
          eventType: AuthSessionEventType.LOGOUT,
          actorUserId: userId,
          targetUserId: userId,
          sessionId,
          affectedSessionCount: result.length,
          reason: AuthSessionEventReason.USER_LOGOUT,
        });
      });
    } catch {
      throw this.databaseUnavailable();
    }
  }

  async revokeOne(userId: string, sessionId: string): Promise<void> {
    try {
      await this.dataSource.transaction(async (manager) => {
        await this.lockUser(manager, userId);
        const lockedSession = (await manager.query(
          `SELECT "id" FROM "auth_sessions"
           WHERE "id" = $1::uuid
             AND "user_id" = $2::uuid
             AND "revoked_at" IS NULL
           FOR UPDATE`,
          [sessionId, userId],
        )) as Array<{ id: string }>;
        if (lockedSession.length === 0) return;

        const result = getReturnedRows<{ id: string }>(await manager.query(
          `UPDATE "auth_sessions"
           SET "revoked_at" = clock_timestamp()
           WHERE "id" = $1::uuid
             AND "user_id" = $2::uuid
             AND "revoked_at" IS NULL
             AND "expires_at" > clock_timestamp()
           RETURNING "id"`,
          [sessionId, userId],
        ));

        if (result.length === 0) return;

        await this.insertEvent(manager, {
          eventType: AuthSessionEventType.SESSION_REVOKED,
          actorUserId: userId,
          targetUserId: userId,
          sessionId,
          affectedSessionCount: 1,
          reason: AuthSessionEventReason.USER_REQUESTED,
        });
      });
    } catch {
      throw this.databaseUnavailable();
    }
  }

  async logoutAll(userId: string): Promise<void> {
    try {
      await this.dataSource.transaction(async (manager) => {
        await this.lockUser(manager, userId);
        await manager.query(
          `WITH "locked_sessions" AS MATERIALIZED (
             SELECT "id" FROM "auth_sessions"
             WHERE "user_id" = $1::uuid
               AND "revoked_at" IS NULL
             ORDER BY "id"
             FOR UPDATE
           )
           SELECT count(*)::integer AS "locked_count" FROM "locked_sessions"`,
          [userId],
        );
        const rows = (await manager.query(
          `WITH "revoked_sessions" AS (
             UPDATE "auth_sessions" AS session
             SET "revoked_at" = clock_timestamp()
             WHERE session."user_id" = $1::uuid
               AND session."revoked_at" IS NULL
               AND session."expires_at" > clock_timestamp()
             RETURNING session."id"
           )
           SELECT count(*)::integer AS "affected_count" FROM "revoked_sessions"`,
          [userId],
        )) as Array<{ affected_count: number }>;
        const affectedSessionCount = rows[0]?.affected_count;
        if (typeof affectedSessionCount !== 'number') {
          throw new Error('Unexpected logout-all affected session count');
        }

        await this.insertEvent(manager, {
          eventType: AuthSessionEventType.LOGOUT_ALL,
          actorUserId: userId,
          targetUserId: userId,
          sessionId: null,
          affectedSessionCount,
          reason: AuthSessionEventReason.USER_LOGOUT_ALL,
        });
      });
    } catch {
      throw this.databaseUnavailable();
    }
  }

  private async lockUser(manager: EntityManager, userId: string): Promise<void> {
    await manager.query(
      'SELECT "id" FROM "users" WHERE "id" = $1::uuid FOR UPDATE',
      [userId],
    );
  }

  private async lockSession(
    manager: EntityManager,
    userId: string,
    sessionId: string,
  ): Promise<void> {
    await manager.query(
      `SELECT "id" FROM "auth_sessions"
       WHERE "id" = $1::uuid
         AND "user_id" = $2::uuid
         AND "revoked_at" IS NULL
       FOR UPDATE`,
      [sessionId, userId],
    );
  }

  private async insertEvent(
    manager: EntityManager,
    event: {
      eventType: AuthSessionEventType;
      actorUserId: string;
      targetUserId: string;
      sessionId: string | null;
      affectedSessionCount: number;
      reason: AuthSessionEventReason;
    },
  ): Promise<void> {
    await manager.query(
      `INSERT INTO "auth_session_events"
         ("event_type", "actor_user_id", "target_user_id", "session_id",
          "affected_session_count", "outcome", "reason")
       VALUES ($1, $2::uuid, $3::uuid, $4::uuid, $5, 'succeeded', $6)`,
      [
        event.eventType,
        event.actorUserId,
        event.targetUserId,
        event.sessionId,
        event.affectedSessionCount,
        event.reason,
      ],
    );
  }

  private databaseUnavailable(): HttpException {
    return new HttpException(
      'Sessiya xizmati vaqtincha mavjud emas',
      HttpStatus.INTERNAL_SERVER_ERROR,
    );
  }
}
