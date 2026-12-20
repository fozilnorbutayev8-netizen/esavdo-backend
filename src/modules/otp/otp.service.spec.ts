import { BadRequestException, ServiceUnavailableException } from '@nestjs/common';
import { OtpService, OTP_MAX_ATTEMPTS, OTP_RESEND_COOLDOWN_SECONDS, OTP_TTL_SECONDS } from './otp.service.js';
import type { OtpStore, OtpVerificationResult } from './otp-store.js';
import type { SmsProvider } from './sms-provider.js';

class MemoryOtpStore implements OtpStore {
  readonly values = new Map<
    string,
    { codeHash: string; expiresAt: number; attempts: number }
  >();
  private readonly cooldowns = new Map<string, number>();

  async issue(
    phone: string,
    codeHash: string,
    ttlSeconds: number,
    cooldownSeconds: number,
  ): Promise<boolean> {
    const now = Date.now();
    if ((this.cooldowns.get(phone) ?? 0) > now) return false;
    this.cooldowns.set(phone, now + cooldownSeconds * 1000);
    this.values.set(phone, {
      codeHash,
      expiresAt: now + ttlSeconds * 1000,
      attempts: 0,
    });
    return true;
  }

  async verify(
    phone: string,
    codeHash: string,
    maxAttempts: number,
  ): Promise<OtpVerificationResult> {
    const value = this.values.get(phone);
    if (!value || value.expiresAt <= Date.now()) {
      this.values.delete(phone);
      return { status: 'missing' };
    }
    if (value.codeHash === codeHash) {
      this.values.delete(phone);
      return { status: 'accepted' };
    }
    value.attempts += 1;
    if (value.attempts >= maxAttempts) {
      this.values.delete(phone);
      return { status: 'locked' };
    }
    return {
      status: 'invalid',
      attemptsRemaining: maxAttempts - value.attempts,
    };
  }

  async clear(phone: string): Promise<void> {
    this.values.delete(phone);
    this.cooldowns.delete(phone);
  }
}

describe('OtpService', () => {
  const phone = '+998901234567';
  const code = 123456;
  let store: MemoryOtpStore;
  let smsProvider: SmsProvider & { sendOtp: ReturnType<typeof vi.fn> };
  let service: OtpService;

  beforeEach(() => {
    store = new MemoryOtpStore();
    smsProvider = { sendOtp: vi.fn().mockResolvedValue(undefined) };
    service = new OtpService(
      store,
      smsProvider,
      'test-only-hmac-secret-with-sufficient-entropy',
      () => code,
    );
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('stores only a keyed hash with Redis TTL settings and sends through the adapter', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});

    await service.generateOtp(phone);

    const stored = store.values.get(phone);
    expect(stored).toBeDefined();
    if (!stored) throw new Error('OTP store did not retain the test hash');
    expect(stored.codeHash).toMatch(/^[a-f0-9]{64}$/);
    expect(stored.codeHash).not.toBe(String(code));
    expect(stored.expiresAt - Date.now()).toBe(OTP_TTL_SECONDS * 1000);
    expect(smsProvider.sendOtp).toHaveBeenCalledWith(phone, String(code));
    expect(logSpy).not.toHaveBeenCalled();
  });

  it('accepts a valid code once and rejects a second use', async () => {
    await service.generateOtp(phone);

    await expect(service.verifyOtp(phone, String(code))).resolves.toBe(true);
    await expect(service.verifyOtp(phone, String(code))).rejects.toThrow(
      'OTP kodi topilmadi yoki muddati tugagan',
    );
  });

  it('expires a code after its TTL', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
    await service.generateOtp(phone);
    vi.advanceTimersByTime(OTP_TTL_SECONDS * 1000);

    await expect(service.verifyOtp(phone, String(code))).rejects.toThrow(
      'OTP kodi topilmadi yoki muddati tugagan',
    );
  });

  it('locks after the maximum number of invalid attempts', async () => {
    await service.generateOtp(phone);

    for (let attempt = 1; attempt < OTP_MAX_ATTEMPTS; attempt++) {
      await expect(service.verifyOtp(phone, '000000')).rejects.toThrow(
        BadRequestException,
      );
    }
    await expect(service.verifyOtp(phone, '000000')).rejects.toThrow(
      'Urinishlar soni tugadi. Yangi OTP kodi so‘rang',
    );
    await expect(service.verifyOtp(phone, String(code))).rejects.toThrow(
      'OTP kodi topilmadi yoki muddati tugagan',
    );
  });

  it('enforces the resend cooldown', async () => {
    await service.generateOtp(phone);

    await expect(service.generateOtp(phone)).rejects.toThrow(
      'Yangi OTP kodini 60 soniyadan keyin so‘rashingiz mumkin',
    );

    vi.useFakeTimers();
    vi.setSystemTime(Date.now() + OTP_RESEND_COOLDOWN_SECONDS * 1000);
    await expect(service.generateOtp(phone)).resolves.toBeUndefined();
  });

  it('returns a generic service error when OTP storage is unavailable during issue', async () => {
    vi.spyOn(store, 'issue').mockRejectedValue(new Error('Redis connection detail'));

    const error = await service.generateOtp(phone).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(ServiceUnavailableException);
    expect((error as Error).message).not.toContain('Redis connection detail');
    expect(smsProvider.sendOtp).not.toHaveBeenCalled();
  });

  it('returns a generic service error when OTP storage is unavailable during verification', async () => {
    vi.spyOn(store, 'verify').mockRejectedValue(new Error('Redis connection detail'));

    const error = await service.verifyOtp(phone, String(code)).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(ServiceUnavailableException);
    expect((error as Error).message).not.toContain('Redis connection detail');
  });

  it('clears the code and cooldown so SMS delivery can be retried immediately', async () => {
    smsProvider.sendOtp
      .mockRejectedValueOnce(new Error('provider secret detail'))
      .mockResolvedValueOnce(undefined);

    await expect(service.generateOtp(phone)).rejects.toThrow(
      ServiceUnavailableException,
    );
    expect(store.values.has(phone)).toBe(false);
    await expect(service.generateOtp(phone)).resolves.toBeUndefined();
    expect(smsProvider.sendOtp).toHaveBeenCalledTimes(2);
    await expect(service.verifyOtp(phone, String(code))).resolves.toBe(true);
  });
});
