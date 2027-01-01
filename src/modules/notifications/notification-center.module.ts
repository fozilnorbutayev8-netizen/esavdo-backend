import { Module } from '@nestjs/common';
import { OutboxModule } from '../outbox/outbox.module.js';
import { CenterOnlyNotificationPreferences, NotificationCenterService, NotificationPreferences, NotificationProviders,
  UnconfiguredNotificationProviders } from './notification-center.service.js';

@Module({
  imports: [OutboxModule],
  providers: [NotificationCenterService, { provide: NotificationPreferences, useClass: CenterOnlyNotificationPreferences },
    { provide: NotificationProviders, useClass: UnconfiguredNotificationProviders }],
  exports: [NotificationCenterService],
})
export class NotificationCenterModule {}
