import { Logger } from '@nestjs/common';
import { NotificationBusinessEventValidator } from './notification-business-event.validator.js';
import { NotificationDispatchService } from './notification-dispatch.service.js';
import type { NotificationDispatchRequest } from './notification-dispatch.service.js';
import type { NotificationChannelProvider } from './notification-provider.js';
import { NotificationProviderRegistry } from './notification-provider.registry.js';
import { NOTIFICATION_LOG_EVENTS, NotificationSafeLogger } from './notification-safe-logger.js';
import { NotificationTemplateService } from './notification-template.service.js';

describe('NotificationDispatchService', () => {
  const event = {
    eventName: 'ORDER_CREATED',
    version: 1,
    parameters: { orderReference: 'ORDER-42' },
  };
  const request: NotificationDispatchRequest = {
    event,
    locale: 'en',
    channel: 'sms',
    providerKey: 'test-provider',
    destination: '+998900000000',
  };

  let send: ReturnType<typeof vi.fn>;
  let logSpy: ReturnType<typeof vi.spyOn>;
  let service: NotificationDispatchService;

  function createService(providers: readonly NotificationChannelProvider[] = []) {
    return new NotificationDispatchService(
      new NotificationBusinessEventValidator(),
      new NotificationTemplateService(),
      new NotificationProviderRegistry(providers),
      new NotificationSafeLogger(),
    );
  }

  function provider(): NotificationChannelProvider {
    return {
      channel: 'sms',
      providerKey: 'test-provider',
      send,
    };
  }

  beforeEach(() => {
    send = vi.fn().mockResolvedValue({ status: 'accepted' });
    logSpy = vi.spyOn(Logger.prototype, 'log').mockImplementation(() => {});
    service = createService([provider()]);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('validates, renders, and calls only the explicitly selected provider', async () => {
    await expect(service.dispatch(request)).resolves.toEqual({ status: 'accepted' });
    expect(send).toHaveBeenCalledOnce();
    expect(send).toHaveBeenCalledWith({
      destination: request.destination,
      plainText: 'Your order has been created. Order: ORDER-42.',
    });
    expect(logSpy).not.toHaveBeenCalled();
  });

  it('returns a typed failure for an invalid business event without calling a provider', async () => {
    await expect(
      service.dispatch({ ...request, event: { eventName: 'UNKNOWN', version: 1, parameters: {} } }),
    ).resolves.toEqual({ status: 'failed', code: 'invalid_event' });
    expect(send).not.toHaveBeenCalled();
    expect(logSpy.mock.calls.map(([message]) => message)).toEqual([
      JSON.stringify({ scope: 'notification', event: NOTIFICATION_LOG_EVENTS.DISPATCH_INVALID_EVENT }),
    ]);
  });

  it('rejects unsupported locales without fallback or provider dispatch', async () => {
    await expect(service.dispatch({ ...request, locale: 'fr' })).resolves.toEqual({
      status: 'failed',
      code: 'unsupported_locale',
    });
    expect(send).not.toHaveBeenCalled();
  });

  it('fails closed when the requested channel/provider pair is absent', async () => {
    service = createService();
    await expect(service.dispatch(request)).resolves.toEqual({
      status: 'failed',
      code: 'provider_not_configured',
    });
    expect(send).not.toHaveBeenCalled();
  });

  it('maps provider rejection and unknown outcomes without returning provider metadata', async () => {
    send.mockResolvedValueOnce({ status: 'rejected', safeCode: 'private-provider-code' });
    await expect(service.dispatch(request)).resolves.toEqual({ status: 'rejected' });

    send.mockResolvedValueOnce({ status: 'unknown', providerReference: 'private-ref' });
    await expect(service.dispatch(request)).resolves.toEqual({ status: 'unknown' });
  });

  it('does not expose exceptions thrown by caller-owned request accessors', async () => {
    const privateAccessorError = 'private destination accessor detail';
    const hostileRequest = Object.defineProperty({ ...request }, 'destination', {
      get() {
        throw new Error(privateAccessorError);
      },
    });

    const result = await service.dispatch(
      hostileRequest as unknown as NotificationDispatchRequest,
    );
    expect(result).toEqual({ status: 'failed', code: 'invalid_request' });
    expect(JSON.stringify(result)).not.toContain(privateAccessorError);
    expect(send).not.toHaveBeenCalled();
  });

  it('maps malformed provider results to a safe failure', async () => {
    const privateResultError = 'private provider result metadata';
    const malformedResult = Object.defineProperty({}, 'status', {
      get() {
        throw new Error(privateResultError);
      },
    });
    send.mockResolvedValueOnce(malformedResult);

    const result = await service.dispatch(request);
    expect(result).toEqual({ status: 'failed', code: 'provider_failure' });
    expect(JSON.stringify(result)).not.toContain(privateResultError);
    expect(JSON.stringify(logSpy.mock.calls)).not.toContain(privateResultError);
  });

  it('preserves an adapter-reported timeout as an unknown outcome', async () => {
    send.mockResolvedValueOnce({ status: 'unknown' });
    await expect(service.dispatch(request)).resolves.toEqual({ status: 'unknown' });
  });

  it('maps thrown provider errors and logs no recipient, content, or provider metadata', async () => {
    const privateError = 'provider secret metadata';
    const privateDestination = '+998901234567';
    send.mockRejectedValueOnce(new Error(privateError));

    await expect(
      service.dispatch({ ...request, destination: privateDestination }),
    ).resolves.toEqual({ status: 'failed', code: 'provider_failure' });

    const emittedLogs = JSON.stringify(logSpy.mock.calls);
    expect(emittedLogs).toContain(NOTIFICATION_LOG_EVENTS.DISPATCH_PROVIDER_FAILURE);
    expect(emittedLogs).not.toContain(privateDestination);
    expect(emittedLogs).not.toContain('Order ORDER-42 has been created.');
    expect(emittedLogs).not.toContain(privateError);
  });
});
