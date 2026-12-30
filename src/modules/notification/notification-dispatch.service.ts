import { Injectable } from '@nestjs/common';
import { NotificationBusinessEventValidator } from './notification-business-event.validator.js';
import type { NotificationBusinessEvent } from './notification-business-event.contract.js';
import {
  NOTIFICATION_CHANNELS,
  NotificationProviderNotConfiguredError,
} from './notification-provider.js';
import type {
  NotificationChannel,
  NotificationProviderKey,
  NotificationProviderResult,
} from './notification-provider.js';
import { NotificationProviderRegistry } from './notification-provider.registry.js';
import {
  NOTIFICATION_LOG_EVENTS,
  NotificationSafeLogger,
} from './notification-safe-logger.js';
import {
  NotificationTemplateError,
  NotificationTemplateService,
} from './notification-template.service.js';
import type { NotificationLocale } from './notification-template.service.js';

/**
 * The destination is supplied by the caller and is used only for this call.
 * This service neither resolves nor stores recipient contact information.
 */
export interface NotificationDispatchRequest {
  readonly event: unknown;
  readonly locale: NotificationLocale;
  readonly channel: NotificationChannel;
  readonly providerKey: NotificationProviderKey;
  readonly destination: string;
}

export type NotificationDispatchFailureCode =
  | 'invalid_request'
  | 'invalid_event'
  | 'unsupported_locale'
  | 'invalid_template'
  | 'provider_not_configured'
  | 'provider_failure';

export type NotificationDispatchResult =
  | { readonly status: 'accepted' }
  | { readonly status: 'rejected' }
  | { readonly status: 'unknown' }
  | {
      readonly status: 'failed';
      readonly code: NotificationDispatchFailureCode;
    };

const ALLOWED_CHANNELS = new Set<string>(NOTIFICATION_CHANNELS);

@Injectable()
export class NotificationDispatchService {
  constructor(
    private readonly eventValidator: NotificationBusinessEventValidator,
    private readonly templateService: NotificationTemplateService,
    private readonly providerRegistry: NotificationProviderRegistry,
    private readonly safeLogger: NotificationSafeLogger,
  ) {}

  async dispatch(
    request: NotificationDispatchRequest,
  ): Promise<NotificationDispatchResult> {
    let safeRequest: NotificationDispatchRequest | undefined;
    try {
      safeRequest = snapshotRequest(request);
    } catch {
      safeRequest = undefined;
    }
    if (!safeRequest) {
      return { status: 'failed', code: 'invalid_request' };
    }

    let event: NotificationBusinessEvent;
    try {
      event = this.eventValidator.validate(safeRequest.event);
    } catch {
      // Discard validation details; event values can contain sensitive data.
      this.safeLogger.record(NOTIFICATION_LOG_EVENTS.DISPATCH_INVALID_EVENT);
      return { status: 'failed', code: 'invalid_event' };
    }

    let plainText: string;
    try {
      plainText = this.templateService.renderEvent(event, safeRequest.locale);
    } catch (error) {
      if (error instanceof NotificationTemplateError) {
        if (error.code === 'unsupported_locale') {
          this.safeLogger.record(
            NOTIFICATION_LOG_EVENTS.DISPATCH_UNSUPPORTED_LOCALE,
          );
          return { status: 'failed', code: 'unsupported_locale' };
        }
        return { status: 'failed', code: 'invalid_template' };
      }
      return { status: 'failed', code: 'invalid_template' };
    }

    let provider: ReturnType<NotificationProviderRegistry['resolve']>;
    try {
      provider = this.providerRegistry.resolve(
        safeRequest.channel,
        safeRequest.providerKey,
      );
    } catch (error) {
      if (error instanceof NotificationProviderNotConfiguredError) {
        this.safeLogger.record(NOTIFICATION_LOG_EVENTS.PROVIDER_NOT_CONFIGURED);
        return { status: 'failed', code: 'provider_not_configured' };
      }
      return { status: 'failed', code: 'provider_failure' };
    }

    let providerResult: NotificationProviderResult;
    try {
      providerResult = await provider.send({
        destination: safeRequest.destination,
        plainText,
      });
    } catch {
      this.safeLogger.record(NOTIFICATION_LOG_EVENTS.DISPATCH_PROVIDER_FAILURE);
      return { status: 'failed', code: 'provider_failure' };
    }

    try {
      switch (providerResult?.status) {
        case 'accepted':
          return { status: 'accepted' };
        case 'rejected':
          this.safeLogger.record(
            NOTIFICATION_LOG_EVENTS.DISPATCH_PROVIDER_REJECTED,
          );
          return { status: 'rejected' };
        case 'unknown':
          this.safeLogger.record(
            NOTIFICATION_LOG_EVENTS.DISPATCH_PROVIDER_UNKNOWN,
          );
          return { status: 'unknown' };
        default:
          this.safeLogger.record(
            NOTIFICATION_LOG_EVENTS.DISPATCH_PROVIDER_FAILURE,
          );
          return { status: 'failed', code: 'provider_failure' };
      }
    } catch {
      // A malformed or hostile provider result must not escape this boundary.
      this.safeLogger.record(NOTIFICATION_LOG_EVENTS.DISPATCH_PROVIDER_FAILURE);
      return { status: 'failed', code: 'provider_failure' };
    }
  }
}

function snapshotRequest(value: unknown): NotificationDispatchRequest | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const request = value as Record<string, unknown>;
  if (!Object.hasOwn(request, 'event')) return undefined;

  // Read caller-owned properties exactly once. Accessors/proxies can throw;
  // dispatch catches that boundary and returns a payload-free typed failure.
  const snapshot = {
    event: request.event,
    locale: request.locale,
    channel: request.channel,
    providerKey: request.providerKey,
    destination: request.destination,
  };
  if (
    typeof snapshot.destination !== 'string' ||
    snapshot.destination.trim().length === 0 ||
    typeof snapshot.locale !== 'string' ||
    typeof snapshot.channel !== 'string' ||
    !ALLOWED_CHANNELS.has(snapshot.channel) ||
    typeof snapshot.providerKey !== 'string' ||
    snapshot.providerKey.trim().length === 0
  ) {
    return undefined;
  }
  return snapshot as NotificationDispatchRequest;
}
