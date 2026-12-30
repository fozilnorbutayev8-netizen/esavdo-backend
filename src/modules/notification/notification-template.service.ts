import { Injectable } from '@nestjs/common';
import { NOTIFICATION_EVENT_CATALOG } from './notification-event-catalog.js';
import type { NotificationBusinessEvent } from './notification-business-event.contract.js';

export const NOTIFICATION_BASE_LOCALES = ['uz', 'ru', 'en'] as const;

export type NotificationLocale = string;
export type NotificationTemplateVariables = Readonly<object>;

export interface NotificationTemplateDefinition {
  readonly key: string;
  readonly parameters: readonly string[];
  readonly translations: Readonly<Record<string, string>>;
}

const TEMPLATE_KEY_PATTERN = /^[a-z0-9]+(?:[._-][a-z0-9]+)*$/;
const LOCALE_PATTERN = /^[a-zA-Z]{2,3}(?:-[a-zA-Z0-9]{2,8})*$/;
const PLACEHOLDER_PATTERN = /\{\{\s*([A-Za-z][A-Za-z0-9_]*)\s*\}\}/g;

export class NotificationTemplateError extends Error {
  constructor(readonly code: 'unsupported_locale' | 'invalid_template') {
    super('Notification template cannot be rendered');
    this.name = NotificationTemplateError.name;
  }
}

/**
 * Renders exact-locale, plain-text templates without a fallback locale.
 * Callers supply a catalog entry; this service does not persist or log content.
 */
@Injectable()
export class NotificationTemplateService {
  renderEvent(
    event: NotificationBusinessEvent,
    locale: NotificationLocale,
  ): string {
    if (!event || typeof event !== 'object') {
      throw new NotificationTemplateError('invalid_template');
    }
    const template = NOTIFICATION_EVENT_CATALOG[event.eventName];
    if (!template || event.version !== template.eventVersion) {
      throw new NotificationTemplateError('invalid_template');
    }
    return this.render(template, locale, event.parameters);
  }

  render(
    template: NotificationTemplateDefinition,
    locale: NotificationLocale,
    variables: NotificationTemplateVariables = {},
  ): string {
    if (
      !template ||
      typeof template !== 'object' ||
      !Array.isArray(template.parameters) ||
      !TEMPLATE_KEY_PATTERN.test(template.key) ||
      !template.translations ||
      typeof template.translations !== 'object'
    ) {
      throw new NotificationTemplateError('invalid_template');
    }

    if (
      typeof locale !== 'string' ||
      !LOCALE_PATTERN.test(locale) ||
      !Object.hasOwn(template.translations, locale)
    ) {
      throw new NotificationTemplateError('unsupported_locale');
    }

    if (
      variables === null ||
      typeof variables !== 'object' ||
      Array.isArray(variables)
    ) {
      throw new NotificationTemplateError('invalid_template');
    }

    const expectedParameters = new Set(template.parameters);
    const suppliedParameters = Object.keys(variables);
    if (
      expectedParameters.size !== template.parameters.length ||
      suppliedParameters.length !== expectedParameters.size ||
      suppliedParameters.some((name) => !expectedParameters.has(name))
    ) {
      throw new NotificationTemplateError('invalid_template');
    }

    const source = template.translations[locale];
    if (typeof source !== 'string') {
      throw new NotificationTemplateError('invalid_template');
    }

    const usedParameters = new Set<string>();
    const rendered = source.replace(
      PLACEHOLDER_PATTERN,
      (_match, name: string) => {
        if (
          !expectedParameters.has(name) ||
          !Object.hasOwn(variables, name)
        ) {
          throw new NotificationTemplateError('invalid_template');
        }
        const value = (variables as Readonly<Record<string, unknown>>)[name];
        if (
          typeof value !== 'string' ||
          !value.trim() ||
          hasControlCharacters(value)
        ) {
          throw new NotificationTemplateError('invalid_template');
        }
        usedParameters.add(name);
        return value;
      },
    );

    if (
      /\{\{[^}]*\}\}/.test(rendered) ||
      usedParameters.size !== expectedParameters.size
    ) {
      throw new NotificationTemplateError('invalid_template');
    }

    return rendered;
  }
}

function hasControlCharacters(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}
