import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { User } from '../users/user.entity.js';

const LOAD_ACTIVE_SESSION_USER_QUERY = `
  WITH "eligible_session" AS MATERIALIZED (
    SELECT
      auth_session."id" AS "sid",
      auth_user."id" AS "sub",
      auth_user."phone" AS "phone"
    FROM "auth_sessions" AS auth_session
    INNER JOIN "users" AS auth_user
      ON auth_user."id" = auth_session."user_id"
    WHERE auth_session."id" = $1::uuid
      AND auth_session."user_id" = $2::uuid
      AND auth_session."revoked_at" IS NULL
      AND auth_session."expires_at" > CURRENT_TIMESTAMP
      AND auth_user."isActive" = TRUE
  ),
  "last_seen_update" AS (
    UPDATE "auth_sessions" AS auth_session
    SET "last_seen_at" = CURRENT_TIMESTAMP
    FROM "eligible_session"
    WHERE auth_session."id" = "eligible_session"."sid"
      AND auth_session."revoked_at" IS NULL
      AND auth_session."expires_at" > CURRENT_TIMESTAMP
      AND auth_session."last_seen_at" <= CURRENT_TIMESTAMP - INTERVAL '5 minutes'
    RETURNING auth_session."id" AS "session_id"
  )
  SELECT
    "eligible_session"."sub",
    "eligible_session"."phone",
    "eligible_session"."sid",
    ("last_seen_update"."session_id" IS NOT NULL) AS "last_seen_updated"
  FROM "eligible_session"
  LEFT JOIN "last_seen_update"
    ON "last_seen_update"."session_id" = "eligible_session"."sid"
`;

interface SessionUserRow {
  sub: string;
  phone: string;
  sid: string;
}

export interface AuthenticatedPrincipal {
  sub: string;
  phone: string;
  sid: string;
}

@Injectable()
export class CurrentUserLoader {
  constructor(
    @InjectRepository(User)
    private readonly usersRepository: Repository<User>,
  ) {}

  async loadActiveSessionUser(
    userId: string,
    sessionId: string,
  ): Promise<AuthenticatedPrincipal | null> {
    const rows = (await this.usersRepository.query(
      LOAD_ACTIVE_SESSION_USER_QUERY,
      [sessionId, userId],
    )) as SessionUserRow[];
    const row = rows[0];

    if (!row) return null;

    return {
      sub: row.sub,
      phone: row.phone,
      sid: row.sid,
    };
  }
}
