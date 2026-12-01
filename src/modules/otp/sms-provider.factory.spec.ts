import { Logger } from '@nestjs/common';
import { DevelopmentSmsProvider } from './development-sms.provider.js';
import { MockSmsProvider } from './mock-sms.provider.js';
import { createSmsProvider } from './sms-provider.factory.js';

describe('SMS provider selection', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('selects the development provider by default only in development', async () => {
    const logSpy = vi.spyOn(Logger.prototype, 'log').mockImplementation(() => {});
    const provider = createSmsProvider('development', undefined);

    expect(provider).toBeInstanceOf(DevelopmentSmsProvider);
    await provider.sendOtp('+998901234567', '123456');
    expect(logSpy).toHaveBeenCalledWith(
      '[development only] OTP for +998901234567: 123456',
    );
  });

  it('defaults to a silent mock when the environment is unspecified', async () => {
    const logSpy = vi.spyOn(Logger.prototype, 'log').mockImplementation(() => {});

    const unspecifiedProvider = createSmsProvider(undefined, undefined);

    expect(unspecifiedProvider).toBeInstanceOf(MockSmsProvider);
    await unspecifiedProvider.sendOtp('+998901234567', '123456');
    expect(logSpy).not.toHaveBeenCalled();
  });

  it('refuses to use the silent mock in production', () => {
    expect(() => createSmsProvider('production', undefined)).toThrow(
      'Production muhitida mock SMS provider ishlatilmaydi',
    );
    expect(() => createSmsProvider('production', 'mock')).toThrow(
      'Production muhitida mock SMS provider ishlatilmaydi',
    );
  });

  it('refuses to create a development provider outside development', () => {
    expect(() => createSmsProvider('production', 'development')).toThrow(
      'faqat NODE_ENV=development',
    );
    expect(() => new DevelopmentSmsProvider('production')).toThrow(
      'faqat NODE_ENV=development',
    );
  });

  it('keeps SMS_PROVIDER as an explicit override', () => {
    expect(createSmsProvider('development', 'mock')).toBeInstanceOf(
      MockSmsProvider,
    );
    expect(createSmsProvider('development', 'development')).toBeInstanceOf(
      DevelopmentSmsProvider,
    );
  });
});
