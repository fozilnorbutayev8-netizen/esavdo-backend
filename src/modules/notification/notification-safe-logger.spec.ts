import { Logger } from '@nestjs/common';
import {
  NOTIFICATION_LOG_EVENTS,
  NotificationSafeLogger,
} from './notification-safe-logger.js';

describe('NotificationSafeLogger', () => {
  let logSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    logSpy = vi.spyOn(Logger.prototype, 'log').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('writes only a fixed event code and scope', () => {
    const logger = new NotificationSafeLogger();
    logger.record(NOTIFICATION_LOG_EVENTS.TEMPLATE_RENDERED);

    expect(logSpy).toHaveBeenCalledOnce();
    expect(logSpy.mock.calls[0]?.[0]).toBe(
      JSON.stringify({
        scope: 'notification',
        event: NOTIFICATION_LOG_EVENTS.TEMPLATE_RENDERED,
      }),
    );
  });

  it('replaces an invalid runtime event with a generic code', () => {
    const logger = new NotificationSafeLogger();
    logger.record('private@example.test' as never);

    expect(logSpy.mock.calls[0]?.[0]).toBe(
      JSON.stringify({ scope: 'notification', event: 'event.rejected' }),
    );
    expect(logSpy.mock.calls[0]?.[0]).not.toContain('private@example.test');
  });
});
