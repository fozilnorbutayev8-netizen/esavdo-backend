import { Injectable } from '@nestjs/common';
import type { SmsProvider } from './sms-provider.js';

/** Safe no-op adapter for local development and tests. */
@Injectable()
export class MockSmsProvider implements SmsProvider {
  async sendOtp(_phone: string, _code: string): Promise<void> {
    // Deliberately does not send or log OTP data.
  }
}
