import { Module } from '@nestjs/common';
import { NotificationProviderRegistry } from './notification-provider.registry.js';
import { NOTIFICATION_CHANNEL_PROVIDERS } from './notification-provider.js';
import { NotificationBusinessEventValidator } from './notification-business-event.validator.js';
import { NotificationSafeLogger } from './notification-safe-logger.js';
import { NotificationTemplateService } from './notification-template.service.js';
import { NotificationDispatchService } from './notification-dispatch.service.js';

@Module({
  providers: [
    { provide: NOTIFICATION_CHANNEL_PROVIDERS, useValue: Object.freeze([]) },
    NotificationProviderRegistry,
    NotificationBusinessEventValidator,
    NotificationSafeLogger,
    NotificationTemplateService,
    NotificationDispatchService,
  ],
  exports: [
    NotificationProviderRegistry,
    NotificationBusinessEventValidator,
    NotificationSafeLogger,
    NotificationTemplateService,
    NotificationDispatchService,
  ],
})
export class NotificationModule {}
