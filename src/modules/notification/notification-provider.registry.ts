import { Inject, Injectable } from '@nestjs/common';
import {
  NOTIFICATION_CHANNEL_PROVIDERS,
  NotificationProviderNotConfiguredError,
} from './notification-provider.js';
import type {
  NotificationChannel,
  NotificationChannelProvider,
  NotificationProviderKey,
} from './notification-provider.js';

@Injectable()
export class NotificationProviderRegistry {
  private readonly providers = new Map<
    NotificationChannel,
    Map<NotificationProviderKey, NotificationChannelProvider>
  >();

  constructor(
    @Inject(NOTIFICATION_CHANNEL_PROVIDERS)
    adapters: readonly NotificationChannelProvider[],
  ) {
    for (const adapter of adapters) {
      if (!adapter.providerKey.trim()) {
        throw new Error('Notification provider key must not be empty');
      }

      const channelProviders = this.providers.get(adapter.channel) ?? new Map();
      if (channelProviders.has(adapter.providerKey)) {
        throw new Error('Duplicate Notification channel provider registration');
      }

      channelProviders.set(adapter.providerKey, adapter);
      this.providers.set(adapter.channel, channelProviders);
    }
  }

  resolve(
    channel: NotificationChannel,
    providerKey: NotificationProviderKey,
  ): NotificationChannelProvider {
    const provider = this.providers.get(channel)?.get(providerKey);
    if (!provider) throw new NotificationProviderNotConfiguredError();
    return provider;
  }
}
