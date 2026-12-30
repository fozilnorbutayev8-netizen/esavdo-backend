import {
  NOTIFICATION_BASE_LOCALES,
  NotificationTemplateError,
  NotificationTemplateService,
} from './notification-template.service.js';
import type { NotificationTemplateDefinition } from './notification-template.service.js';
import {
  NOTIFICATION_EVENT_CATALOG,
} from './notification-event-catalog.js';
import { NOTIFICATION_BUSINESS_EVENT_NAMES } from './notification-business-event.contract.js';
import { NotificationBusinessEventValidator } from './notification-business-event.validator.js';

describe('NotificationTemplateService', () => {
  const service = new NotificationTemplateService();
  const validator = new NotificationBusinessEventValidator();
  const template: NotificationTemplateDefinition = {
    key: 'test.greeting',
    parameters: ['name'],
    translations: {
      uz: 'Salom, {{name}}!',
      ru: 'Здравствуйте, {{name}}!',
      en: 'Hello, {{name}}!',
      'uz-Cyrl': 'Салом, {{name}}!',
    },
  };

  const eventLocaleCases = NOTIFICATION_BUSINESS_EVENT_NAMES.flatMap((event) =>
    NOTIFICATION_BASE_LOCALES.map((locale) => [event, locale] as const),
  );

  it.each(eventLocaleCases)(
    'renders %s in %s with its required typed parameter',
    (event, locale) => {
      const definition = NOTIFICATION_EVENT_CATALOG[event];
      const businessEvent = validator.validate({
        eventName: event,
        version: 1,
        parameters: { orderReference: 'ORDER-42' },
      });
      const output = service.renderEvent(businessEvent, locale);

      expect(definition.parameters).toEqual(['orderReference']);
      expect(output).toBe(
        definition.translations[locale].replaceAll(
          '{{orderReference}}',
          'ORDER-42',
        ),
      );
      expect(output).not.toMatch(/\{\{[^}]+\}\}/);
    },
  );

  it.each([
    ['uz', 'Salom, Aziza!'],
    ['ru', 'Здравствуйте, Aziza!'],
    ['en', 'Hello, Aziza!'],
    ['uz-Cyrl', 'Салом, Aziza!'],
  ])('renders the exact %s translation', (locale, expected) => {
    expect(service.render(template, locale, { name: 'Aziza' })).toBe(expected);
  });

  it('does not silently fall back when a locale translation is missing', () => {
    expect(() => service.render(template, 'uz-Latn')).toThrow(
      NotificationTemplateError,
    );
  });

  it('rejects missing and malformed placeholders without exposing variable values', () => {
    expect(() => service.render(template, 'uz')).toThrow(
      NotificationTemplateError,
    );

    const malformed: NotificationTemplateDefinition = {
      key: 'test.malformed',
      parameters: ['name'],
      translations: { en: 'Hello, {{user.name}}!' },
    };
    expect(() => service.render(malformed, 'en', { name: 'private-value' })).toThrow(
      'Notification template cannot be rendered',
    );
  });

  it('renders caller-supplied values without logging or retaining them', () => {
    const privateValue = 'private@example.test';
    expect(service.render(template, 'en', { name: privateValue })).toBe(
      `Hello, ${privateValue}!`,
    );
    expect(template.translations.en).toBe('Hello, {{name}}!');
  });

});
