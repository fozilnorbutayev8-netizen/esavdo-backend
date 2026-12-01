import type { SmsProvider } from './sms-provider.js';
import { DevelopmentSmsProvider } from './development-sms.provider.js';
import { MockSmsProvider } from './mock-sms.provider.js';

export function createSmsProvider(
  environment: string | undefined,
  configuredProvider: string | undefined,
): SmsProvider {
  const provider =
    configuredProvider?.toLowerCase() ??
    (environment === 'development' ? 'development' : 'mock');

  if (provider === 'development') {
    return new DevelopmentSmsProvider(environment);
  }
  if (provider === 'mock') {
    if (environment === 'production') {
      throw new Error(
        'Production muhitida mock SMS provider ishlatilmaydi; haqiqiy SMS provider sozlang',
      );
    }
    return new MockSmsProvider();
  }

  throw new Error(
    `SMS_PROVIDER "${provider}" hali ulanmagan; hozircha "mock" yoki development muhitidagi "development" ni tanlang`,
  );
}
