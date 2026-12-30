import { Test } from '@nestjs/testing';
import { NotificationProviderRegistry } from './notification-provider.registry.js';
import {
  NOTIFICATION_CHANNEL_PROVIDERS,
  NotificationProviderNotConfiguredError,
} from './notification-provider.js';
import type { NotificationChannelProvider } from './notification-provider.js';
import { NotificationModule } from './notification.module.js';

describe('NotificationProviderRegistry', () => {
  const sendMock = vi.fn().mockResolvedValue({ status: 'accepted' });
  const smsProvider: NotificationChannelProvider = {
    channel: 'sms',
    providerKey: 'test-sms',
    send: sendMock,
  };

  it('resolves only the exact channel and provider key', () => {
    const registry = new NotificationProviderRegistry([smsProvider]);

    expect(registry.resolve('sms', 'test-sms')).toBe(smsProvider);
    expect(() => registry.resolve('email', 'test-sms')).toThrow(
      NotificationProviderNotConfiguredError,
    );
    expect(() => registry.resolve('sms', 'other')).toThrow(
      NotificationProviderNotConfiguredError,
    );
    expect(sendMock).not.toHaveBeenCalled();
  });

  it('rejects duplicate provider registrations for one channel/key pair', () => {
    expect(() => new NotificationProviderRegistry([smsProvider, smsProvider])).toThrow(
      'Duplicate Notification channel provider registration',
    );
  });

  it('boots with no adapters and fails closed until one is deliberately registered', async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [NotificationModule],
    }).compile();

    expect(moduleRef.get(NOTIFICATION_CHANNEL_PROVIDERS)).toEqual([]);
    expect(() => moduleRef.get(NotificationProviderRegistry).resolve('sms', 'any')).toThrow(
      NotificationProviderNotConfiguredError,
    );
    await moduleRef.close();
  });

  it('does not accept an empty provider key', () => {
    expect(
      () =>
        new NotificationProviderRegistry([
          { ...smsProvider, providerKey: '  ' },
        ]),
    ).toThrow('Notification provider key must not be empty');
  });
});
