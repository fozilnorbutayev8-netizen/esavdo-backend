import { Injectable } from '@nestjs/common';
import {
  NOTIFICATION_BUSINESS_EVENT_CONTRACTS,
  NOTIFICATION_BUSINESS_EVENT_NAMES,
} from './notification-business-event.contract.js';
import type {
  NotificationBusinessEvent,
  NotificationBusinessEventContractDefinition,
  NotificationBusinessEventName,
} from './notification-business-event.contract.js';
import { NOTIFICATION_BASE_LOCALES } from './notification-template.service.js';
import { NOTIFICATION_EVENT_CATALOG } from './notification-event-catalog.js';
import type { NotificationEventTemplateDefinition } from './notification-event-catalog.js';

export type NotificationBusinessEventValidationCode =
  | 'malformed_event'
  | 'unknown_event'
  | 'unsupported_version'
  | 'unknown_field'
  | 'missing_field'
  | 'invalid_parameters'
  | 'unknown_parameter'
  | 'missing_parameter'
  | 'invalid_parameter';

export class NotificationBusinessEventValidationError extends Error {
  constructor(readonly code: NotificationBusinessEventValidationCode) {
    super('Notification business event is invalid');
    this.name = NotificationBusinessEventValidationError.name;
  }
}

export class NotificationEventCatalogMismatchError extends Error {
  constructor() {
    super('Notification event and template catalogs are inconsistent');
    this.name = NotificationEventCatalogMismatchError.name;
  }
}

type ContractMap = Readonly<
  Record<string, NotificationBusinessEventContractDefinition>
>;
type TemplateMap = Readonly<
  Record<string, NotificationEventTemplateDefinition>
>;

export function assertNotificationEventTemplateCompatibility(
  contracts: ContractMap = NOTIFICATION_BUSINESS_EVENT_CONTRACTS,
  templates: TemplateMap = NOTIFICATION_EVENT_CATALOG,
): void {
  const contractNames = Reflect.ownKeys(contracts);
  const templateNames = Reflect.ownKeys(templates);
  if (
    contractNames.some((name) => typeof name !== 'string') ||
    templateNames.some((name) => typeof name !== 'string') ||
    contractNames.length !== NOTIFICATION_BUSINESS_EVENT_NAMES.length ||
    templateNames.length !== contractNames.length
  ) {
    throw new NotificationEventCatalogMismatchError();
  }

  const templateKeys = new Set<string>();
  for (const eventName of NOTIFICATION_BUSINESS_EVENT_NAMES) {
    if (!Object.hasOwn(contracts, eventName) || !Object.hasOwn(templates, eventName)) {
      throw new NotificationEventCatalogMismatchError();
    }

    const contract = contracts[eventName];
    const template = templates[eventName];
    if (
      !contract ||
      !template ||
      contract.eventName !== eventName ||
      template.eventName !== eventName ||
      template.eventVersion !== contract.version ||
      !sameOrderedValues(contract.parameterNames, template.parameters) ||
      !template.key ||
      templateKeys.has(template.key) ||
      !template.translations ||
      typeof template.translations !== 'object'
    ) {
      throw new NotificationEventCatalogMismatchError();
    }

    templateKeys.add(template.key);
    for (const locale of NOTIFICATION_BASE_LOCALES) {
      if (
        !Object.hasOwn(template.translations, locale) ||
        typeof template.translations[locale] !== 'string' ||
        !template.translations[locale].trim()
      ) {
        throw new NotificationEventCatalogMismatchError();
      }
    }
  }
}

@Injectable()
export class NotificationBusinessEventValidator {
  constructor() {
    // Fail at application startup if code contracts and message templates drift.
    assertNotificationEventTemplateCompatibility();
  }

  validate(input: unknown): NotificationBusinessEvent {
    if (!isPlainRecord(input)) {
      throw new NotificationBusinessEventValidationError('malformed_event');
    }

    const allowedEnvelopeFields = new Set(['eventName', 'version', 'parameters']);
    if (Reflect.ownKeys(input).some((key) => typeof key !== 'string' || !allowedEnvelopeFields.has(key))) {
      throw new NotificationBusinessEventValidationError('unknown_field');
    }

    for (const field of allowedEnvelopeFields) {
      if (!Object.hasOwn(input, field)) {
        throw new NotificationBusinessEventValidationError('missing_field');
      }
    }

    const eventName = input.eventName;
    if (typeof eventName !== 'string') {
      throw new NotificationBusinessEventValidationError('malformed_event');
    }
    if (!Object.hasOwn(NOTIFICATION_BUSINESS_EVENT_CONTRACTS, eventName)) {
      throw new NotificationBusinessEventValidationError('unknown_event');
    }

    const contract = NOTIFICATION_BUSINESS_EVENT_CONTRACTS[
      eventName as NotificationBusinessEventName
    ];
    if (input.version !== contract.version) {
      throw new NotificationBusinessEventValidationError('unsupported_version');
    }
    if (!isPlainRecord(input.parameters)) {
      throw new NotificationBusinessEventValidationError('invalid_parameters');
    }

    const parameters = input.parameters;
    const allowedParameters = new Set<string>(contract.parameterNames);
    if (
      Reflect.ownKeys(parameters).some(
        (key) => typeof key !== 'string' || !allowedParameters.has(key),
      )
    ) {
      throw new NotificationBusinessEventValidationError('unknown_parameter');
    }

    for (const name of contract.parameterNames) {
      if (!Object.hasOwn(parameters, name)) {
        throw new NotificationBusinessEventValidationError('missing_parameter');
      }
      if (!isOpaqueReference(parameters[name])) {
        throw new NotificationBusinessEventValidationError('invalid_parameter');
      }
    }

    const validatedEvent = {
      eventName: contract.eventName,
      version: contract.version,
      parameters: Object.fromEntries(
        contract.parameterNames.map((name) => [name, parameters[name]]),
      ),
    };
    // The runtime contract map has already validated this event's exact keys.
    return validatedEvent as unknown as NotificationBusinessEvent;
  }
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function isOpaqueReference(value: unknown): value is string {
  if (typeof value !== 'string' || !value.trim()) return false;
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code <= 0x1f || code === 0x7f) return false;
  }
  return true;
}

function sameOrderedValues(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((value, index) => value === right[index]);
}
