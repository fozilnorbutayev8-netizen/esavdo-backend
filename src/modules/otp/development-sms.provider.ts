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
    this.logger.log(`[development only] OTP for ${phone}: ${code}`);
  }
}
