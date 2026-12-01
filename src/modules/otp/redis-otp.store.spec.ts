import { RedisOtpStore } from './redis-otp.store.js';
import type { RedisConnection } from './redis-connection.js';

describe('RedisOtpStore', () => {
  const evalMock = vi.fn();
  const delMock = vi.fn();
  let store: RedisOtpStore;

  beforeEach(() => {
    vi.clearAllMocks();
    const connection = {
      client: {
        eval: evalMock,
        del: delMock,
      },
    } as unknown as RedisConnection;
    store = new RedisOtpStore(
      connection,
      'test-only-hmac-secret-with-sufficient-entropy',
    );
  });

  it('uses atomic Redis commands with TTL and an opaque phone key', async () => {
    evalMock.mockResolvedValue(1);

    await expect(store.issue('+998901234567', 'a'.repeat(64), 300, 60)).resolves.toBe(
      true,
    );

    const [script, options] = evalMock.mock.calls[0] as [
      string,
      { keys: string[]; arguments: string[] },
    ];
    expect(script).toContain("'EX'");
    expect(options.keys[0]).toMatch(/^esavdo:otp:[a-f0-9]{64}$/);
    expect(options.keys[0]).not.toContain('+998');
    expect(options.arguments).toEqual(['a'.repeat(64), '60', '300']);
  });

  it('maps Redis verification outcomes to domain results', async () => {
    evalMock
      .mockResolvedValueOnce(1)
      .mockResolvedValueOnce(-1)
      .mockResolvedValueOnce(-2)
      .mockResolvedValueOnce(2);

    await expect(store.verify('+998901234567', 'b'.repeat(64), 5)).resolves.toEqual({
      status: 'accepted',
    });
    await expect(store.verify('+998901234567', 'b'.repeat(64), 5)).resolves.toEqual({
      status: 'missing',
    });
    await expect(store.verify('+998901234567', 'b'.repeat(64), 5)).resolves.toEqual({
      status: 'locked',
    });
    await expect(store.verify('+998901234567', 'b'.repeat(64), 5)).resolves.toEqual({
      status: 'invalid',
      attemptsRemaining: 3,
    });
  });

  it('deletes the OTP and cooldown keys when delivery fails', async () => {
    delMock.mockResolvedValue(1);

    await store.clear('+998901234567');

    const [keys] = delMock.mock.calls[0] as [string[]];
    expect(keys).toHaveLength(2);
    expect(keys[0]).toMatch(/^esavdo:otp:[a-f0-9]{64}$/);
    expect(keys[1]).toMatch(/^esavdo:otp-cooldown:[a-f0-9]{64}$/);
  });
});
