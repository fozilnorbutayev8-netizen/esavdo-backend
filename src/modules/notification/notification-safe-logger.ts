import { Injectable, Logger } from '@nestjs/common';

export const NOTIFICATION_LOG_EVENTS = {
  TEMPLATE_RENDERED: 'template.rendered',
  PROVIDER_NOT_CONFIGURED: 'provider.not_configured',
  DISPATCH_INVALID_EVENT: 'dispatch.invalid_event',
  DISPATCH_UNSUPPORTED_LOCALE: 'dispatch.unsupported_locale',
  DISPATCH_PROVIDER_FAILURE: 'dispatch.provider_failure',
  DISPATCH_PROVIDER_REJECTED: 'dispatch.provider_rejected',
  DISPATCH_PROVIDER_UNKNOWN: 'dispatch.provider_unknown',
} as const;

export type NotificationLogEvent =
  (typeof NOTIFICATION_LOG_EVENTS)[keyof typeof NOTIFICATION_LOG_EVENTS];

const ALLOWED_EVENTS = new Set<string>(Object.values(NOTIFICATION_LOG_EVENTS));
const UNKNOWN_EVENT = 'event.rejected';

/**
 * Logs fixed event codes only. It intentionally accepts no metadata, recipient,
 * destination, payload, template variables, or provider error object.
 */
@Injectable()
export class NotificationSafeLogger {
  private readonly logger = new Logger(NotificationSafeLogger.name);

  record(event: NotificationLogEvent): void {
    const safeEvent = ALLOWED_EVENTS.has(event) ? event : UNKNOWN_EVENT;
    this.logger.log(JSON.stringify({ scope: 'notification', event: safeEvent }));
  }
}
