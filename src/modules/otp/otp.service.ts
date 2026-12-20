import {
  BadRequestException,
  Inject,
  Injectable,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import { createHmac, randomInt } from 'node:crypto';
import { OTP_HASH_SECRET, OTP_STORE } from './otp-store.js';
import type { OtpStore, OtpVerificationResult } from './otp-store.js';
import { SMS_PROVIDER } from './sms-provider.js';
import type { SmsProvider } from './sms-provider.js';

export const OTP_CODE_GENERATOR = Symbol('OTP_CODE_GENERATOR');
export const OTP_TTL_SECONDS = 5 * 60;
export const OTP_RESEND_COOLDOWN_SECONDS = 60;
export const OTP_MAX_ATTEMPTS = 5;

@Injectable()
export class OtpService {
  constructor(
    @Inject(OTP_STORE) private readonly otpStore: OtpStore,
    @Inject(SMS_PROVIDER) private readonly smsProvider: SmsProvider,
    @Inject(OTP_HASH_SECRET) private readonly hashSecret: string,
    @Optional()
    @Inject(OTP_CODE_GENERATOR)
    private readonly codeGenerator: (
      min: number,
      max: number,
    ) => number = randomInt,
  ) {}

  async generateOtp(phone: string): Promise<void> {
    const code = this.codeGenerator(100000, 1000000).toString();
    const codeHash = this.hashCode(phone, code);
    let issued: boolean;
    try {
      issued = await this.otpStore.issue(
        phone,
        codeHash,
        OTP_TTL_SECONDS,
        OTP_RESEND_COOLDOWN_SECONDS,
      );
    } catch {
      throw new ServiceUnavailableException('OTP xizmati vaqtincha mavjud emas');
    }

    if (!issued) {
      throw new BadRequestException(
        'Yangi OTP kodini 60 soniyadan keyin so‘rashingiz mumkin',
      );
    }

    try {
      await this.smsProvider.sendOtp(phone, code);
    } catch {
      try {
        await this.otpStore.clear(phone);
      } catch {
        // Preserve the generic SMS delivery error if Redis cleanup also fails.
      }
      throw new ServiceUnavailableException(
        'OTP yetkazib berish xizmati hozircha mavjud emas',
      );
    }
  }

  async verifyOtp(phone: string, code: string): Promise<boolean> {
    let result: OtpVerificationResult;
    try {
      result = await this.otpStore.verify(
        phone,
        this.hashCode(phone, code),
        OTP_MAX_ATTEMPTS,
      );
    } catch {
      throw new ServiceUnavailableException('OTP xizmati vaqtincha mavjud emas');
    }

    if (result.status === 'accepted') return true;
    if (result.status === 'missing') {
      throw new BadRequestException(
        'OTP kodi topilmadi yoki muddati tugagan',
      );
    }
    if (result.status === 'locked') {
      throw new BadRequestException(
        'Urinishlar soni tugadi. Yangi OTP kodi so‘rang',
      );
    }

    throw new BadRequestException(
      `OTP kodi noto‘g‘ri. Qolgan urinishlar: ${result.attemptsRemaining}`,
    );
  }

  private hashCode(phone: string, code: string): string {
    return createHmac('sha256', this.hashSecret)
      .update(`${phone}:${code}`)
      .digest('hex');
  }
}
