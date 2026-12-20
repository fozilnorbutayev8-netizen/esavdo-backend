import { Injectable, Logger } from '@nestjs/common';
import type { SmsProvider } from './sms-provider.js';

@Injectable()
export class DevelopmentSmsProvider implements SmsProvider {
  private readonly logger = new Logger(DevelopmentSmsProvider.name);

  constructor(environment: string | undefined) {
    if (environment !== 'development') {
      throw new Error(
        'DevelopmentSmsProvider faqat NODE_ENV=development muhitida ishlaydi',
      );
    }
  }

  async sendOtp(phone: string, code: string): Promise<void> {
    this.logger.log(`[development only] OTP for ${this.maskPhone(phone)}: ${code}`);
  }

  private maskPhone(phone: string): string {
    const digitsToMask = Math.max(1, (phone.match(/\d/g)?.length ?? 0) - 2);
    let maskedDigits = 0;
    return phone.replace(/\d/g, (digit) => {
      if (maskedDigits < digitsToMask) {
        maskedDigits += 1;
        return '*';
      }
      return digit;
    });
  }
}
