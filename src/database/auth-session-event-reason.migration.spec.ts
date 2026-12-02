import type { QueryRunner } from 'typeorm';
import { ConstrainAuthSessionEventReasons1796210000000 } from './migrations/1796210000000-ConstrainAuthSessionEventReasons.js';

describe('ConstrainAuthSessionEventReasons migration', () => {
  it('constrains future event reasons without rewriting existing audit history', async () => {
    const query = vi.fn().mockResolvedValue(undefined);
    await new ConstrainAuthSessionEventReasons1796210000000().up({
      query,
    } as unknown as QueryRunner);

    expect(String(query.mock.calls[0]?.[0])).toContain('NOT VALID');
    expect(String(query.mock.calls[0]?.[0])).toContain(
      "'user_logout', 'user_requested', 'user_logout_all'",
    );
    expect(String(query.mock.calls[0]?.[0])).not.toMatch(/UPDATE|DELETE|TRUNCATE/i);
  });

  it('removes only the constraint it creates', async () => {
    const query = vi.fn().mockResolvedValue(undefined);
    await new ConstrainAuthSessionEventReasons1796210000000().down({
      query,
    } as unknown as QueryRunner);

    expect(query).toHaveBeenCalledWith(
      'ALTER TABLE "auth_session_events" DROP CONSTRAINT "CHK_auth_session_events_reason"',
    );
  });
});
