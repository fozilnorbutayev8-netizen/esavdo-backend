import {
  NOTIFICATION_BUSINESS_EVENT_CONTRACTS,
  NOTIFICATION_BUSINESS_EVENT_NAMES,
} from './notification-business-event.contract.js';
import {
  assertNotificationEventTemplateCompatibility,
  NotificationBusinessEventValidationError,
  NotificationBusinessEventValidator,
  NotificationEventCatalogMismatchError,
} from './notification-business-event.validator.js';
import { NOTIFICATION_EVENT_CATALOG } from './notification-event-catalog.js';

describe('NotificationBusinessEventValidator', () => {
  const validator = new NotificationBusinessEventValidator();

  it.each(NOTIFICATION_BUSINESS_EVENT_NAMES)(
    'accepts the versioned %s contract with its allowed parameter',
    (eventName) => {
      const contract = NOTIFICATION_BUSINESS_EVENT_CONTRACTS[eventName];
      const validated = validator.validate({
        eventName,
        version: contract.version,
        parameters: { orderReference: 'opaque reference / 42' },
      });

      expect(validated).toEqual({
        eventName,
        version: 1,
        parameters: { orderReference: 'opaque reference / 42' },
      });
    },
  );

  it.each(NOTIFICATION_BUSINESS_EVENT_NAMES)(
    'rejects missing, null, empty, malformed, and unknown parameters for %s',
    (eventName) => {
      const validEnvelope = {
        eventName,
        version: 1,
        parameters: { orderReference: 'ORDER-42' },
      };

      expect(() =>
        validator.validate({ ...validEnvelope, parameters: {} }),
      ).toThrow(expect.objectContaining({ code: 'missing_parameter' }));
      expect(() =>
        validator.validate({
          ...validEnvelope,
          parameters: { orderReference: null },
        }),
      ).toThrow(expect.objectContaining({ code: 'invalid_parameter' }));
      expect(() =>
        validator.validate({
          ...validEnvelope,
          parameters: { orderReference: '   ' },
        }),
      ).toThrow(expect.objectContaining({ code: 'invalid_parameter' }));
      expect(() =>
        validator.validate({
          ...validEnvelope,
          parameters: { orderReference: 42 },
        }),
      ).toThrow(expect.objectContaining({ code: 'invalid_parameter' }));
      expect(() =>
        validator.validate({
          ...validEnvelope,
          parameters: { orderReference: 'ORDER-42\nprivate-value' },
        }),
      ).toThrow(expect.objectContaining({ code: 'invalid_parameter' }));
      expect(() =>
        validator.validate({
          ...validEnvelope,
          parameters: { orderReference: 'ORDER-42', phone: '+998901234567' },
        }),
      ).toThrow(expect.objectContaining({ code: 'unknown_parameter' }));
    },
  );

  it.each([
    null,
    undefined,
    'ORDER_CREATED',
    [],
    42,
    { eventName: 42, version: 1, parameters: { orderReference: 'ORDER-42' } },
  ])('rejects malformed event envelopes safely', (input) => {
    expect(() => validator.validate(input)).toThrow(
      expect.objectContaining({ code: 'malformed_event' }),
    );
  });

  it('rejects an unknown event without echoing its input', () => {
    const privateInput = 'private@example.test';
    let error: unknown;
    try {
      validator.validate({
        eventName: privateInput,
        version: 1,
        parameters: { orderReference: 'ORDER-42' },
      });
    } catch (caught) {
      error = caught;
    }

    expect(error).toBeInstanceOf(NotificationBusinessEventValidationError);
    expect(error).toMatchObject({
      code: 'unknown_event',
      message: 'Notification business event is invalid',
    });
    expect((error as Error).message).not.toContain(privateInput);
  });

  it.each([2, 0, null, '1'])('rejects unsupported version %s', (version) => {
    expect(() =>
      validator.validate({
        eventName: 'ORDER_CREATED',
        version,
        parameters: { orderReference: 'ORDER-42' },
      }),
    ).toThrow(expect.objectContaining({ code: 'unsupported_version' }));
  });

  it('rejects missing or unknown envelope fields', () => {
    expect(() =>
      validator.validate({
        eventName: 'ORDER_CREATED',
        version: 1,
      }),
    ).toThrow(expect.objectContaining({ code: 'missing_field' }));
    expect(() =>
      validator.validate({
        eventName: 'ORDER_CREATED',
        version: 1,
        parameters: { orderReference: 'ORDER-42' },
        destination: '+998901234567',
      }),
    ).toThrow(expect.objectContaining({ code: 'unknown_field' }));
  });

  it('rejects null, array, and scalar parameter containers', () => {
    for (const parameters of [null, [], 'ORDER-42', 42]) {
      expect(() =>
        validator.validate({ eventName: 'ORDER_CREATED', version: 1, parameters }),
      ).toThrow(expect.objectContaining({ code: 'invalid_parameters' }));
    }
  });

  it('checks contract/template compatibility automatically and explicitly', () => {
    expect(() => assertNotificationEventTemplateCompatibility()).not.toThrow();
    expect(() => validator.validate({
      eventName: 'ORDER_CREATED',
      version: 1,
      parameters: { orderReference: 'ORDER-42' },
    })).not.toThrow();

    const mismatchedVersion = {
      ...NOTIFICATION_EVENT_CATALOG,
      ORDER_CREATED: {
        ...NOTIFICATION_EVENT_CATALOG.ORDER_CREATED,
        eventVersion: 2,
      },
    };
    expect(() =>
      assertNotificationEventTemplateCompatibility(
        NOTIFICATION_BUSINESS_EVENT_CONTRACTS,
        mismatchedVersion,
      ),
    ).toThrow(NotificationEventCatalogMismatchError);

    const mismatchedEventName = {
      ...NOTIFICATION_EVENT_CATALOG,
      ORDER_CREATED: {
        ...NOTIFICATION_EVENT_CATALOG.ORDER_CREATED,
        eventName: 'PAYMENT_SUCCEEDED',
      },
    };
    expect(() =>
      assertNotificationEventTemplateCompatibility(
        NOTIFICATION_BUSINESS_EVENT_CONTRACTS,
        mismatchedEventName,
      ),
    ).toThrow(NotificationEventCatalogMismatchError);

    const mismatchedParameters = {
      ...NOTIFICATION_EVENT_CATALOG,
      ORDER_CREATED: {
        ...NOTIFICATION_EVENT_CATALOG.ORDER_CREATED,
        parameters: ['phone'],
      },
    };
    expect(() =>
      assertNotificationEventTemplateCompatibility(
        NOTIFICATION_BUSINESS_EVENT_CONTRACTS,
        mismatchedParameters,
      ),
    ).toThrow(NotificationEventCatalogMismatchError);
  });

  it('rejects catalog entries missing a required base locale', () => {
    const withoutUz = {
      ...NOTIFICATION_EVENT_CATALOG,
      ORDER_CREATED: {
        ...NOTIFICATION_EVENT_CATALOG.ORDER_CREATED,
        translations: {
          ru: NOTIFICATION_EVENT_CATALOG.ORDER_CREATED.translations.ru,
          en: NOTIFICATION_EVENT_CATALOG.ORDER_CREATED.translations.en,
        },
      },
    };
    expect(() =>
      assertNotificationEventTemplateCompatibility(
        NOTIFICATION_BUSINESS_EVENT_CONTRACTS,
        withoutUz,
      ),
    ).toThrow(NotificationEventCatalogMismatchError);
  });
});
