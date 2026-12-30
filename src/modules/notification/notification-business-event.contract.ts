export const NOTIFICATION_BUSINESS_EVENT_NAMES = [
  'ORDER_CREATED',
  'PAYMENT_SUCCEEDED',
  'SELLER_ORDER_CONFIRMED',
  'ORDER_CANCELLED',
  'SHIPMENT_DISPATCHED',
  'ORDER_DELIVERED',
  'REFUND_STARTED',
  'REFUND_COMPLETED',
  'SELLER_NEW_ORDER',
] as const;

export type NotificationBusinessEventName =
  (typeof NOTIFICATION_BUSINESS_EVENT_NAMES)[number];

export interface NotificationBusinessEventContractDefinition {
  readonly eventName: NotificationBusinessEventName;
  readonly version: number;
  readonly parameterNames: readonly string[];
}

export const NOTIFICATION_BUSINESS_EVENT_CONTRACTS = {
  ORDER_CREATED: {
    eventName: 'ORDER_CREATED',
    version: 1,
    parameterNames: ['orderReference'],
  },
  PAYMENT_SUCCEEDED: {
    eventName: 'PAYMENT_SUCCEEDED',
    version: 1,
    parameterNames: ['orderReference'],
  },
  SELLER_ORDER_CONFIRMED: {
    eventName: 'SELLER_ORDER_CONFIRMED',
    version: 1,
    parameterNames: ['orderReference'],
  },
  ORDER_CANCELLED: {
    eventName: 'ORDER_CANCELLED',
    version: 1,
    parameterNames: ['orderReference'],
  },
  SHIPMENT_DISPATCHED: {
    eventName: 'SHIPMENT_DISPATCHED',
    version: 1,
    parameterNames: ['orderReference'],
  },
  ORDER_DELIVERED: {
    eventName: 'ORDER_DELIVERED',
    version: 1,
    parameterNames: ['orderReference'],
  },
  REFUND_STARTED: {
    eventName: 'REFUND_STARTED',
    version: 1,
    parameterNames: ['orderReference'],
  },
  REFUND_COMPLETED: {
    eventName: 'REFUND_COMPLETED',
    version: 1,
    parameterNames: ['orderReference'],
  },
  SELLER_NEW_ORDER: {
    eventName: 'SELLER_NEW_ORDER',
    version: 1,
    parameterNames: ['orderReference'],
  },
} as const satisfies Readonly<
  Record<NotificationBusinessEventName, NotificationBusinessEventContractDefinition>
>;

export interface OrderReferenceTemplateParameters {
  /** Opaque, caller-supplied reference; no source or format is defined here. */
  readonly orderReference: string;
}

export interface OrderCreatedNotificationEvent {
  readonly eventName: 'ORDER_CREATED';
  readonly version: 1;
  readonly parameters: OrderReferenceTemplateParameters;
}

export interface PaymentSucceededNotificationEvent {
  readonly eventName: 'PAYMENT_SUCCEEDED';
  readonly version: 1;
  readonly parameters: OrderReferenceTemplateParameters;
}

export interface SellerOrderConfirmedNotificationEvent {
  readonly eventName: 'SELLER_ORDER_CONFIRMED';
  readonly version: 1;
  readonly parameters: OrderReferenceTemplateParameters;
}

export interface OrderCancelledNotificationEvent {
  readonly eventName: 'ORDER_CANCELLED';
  readonly version: 1;
  readonly parameters: OrderReferenceTemplateParameters;
}

export interface ShipmentDispatchedNotificationEvent {
  readonly eventName: 'SHIPMENT_DISPATCHED';
  readonly version: 1;
  readonly parameters: OrderReferenceTemplateParameters;
}

export interface OrderDeliveredNotificationEvent {
  readonly eventName: 'ORDER_DELIVERED';
  readonly version: 1;
  readonly parameters: OrderReferenceTemplateParameters;
}

export interface RefundStartedNotificationEvent {
  readonly eventName: 'REFUND_STARTED';
  readonly version: 1;
  readonly parameters: OrderReferenceTemplateParameters;
}

export interface RefundCompletedNotificationEvent {
  readonly eventName: 'REFUND_COMPLETED';
  readonly version: 1;
  readonly parameters: OrderReferenceTemplateParameters;
}

export interface SellerNewOrderNotificationEvent {
  readonly eventName: 'SELLER_NEW_ORDER';
  readonly version: 1;
  readonly parameters: OrderReferenceTemplateParameters;
}

export type NotificationBusinessEvent =
  | OrderCreatedNotificationEvent
  | PaymentSucceededNotificationEvent
  | SellerOrderConfirmedNotificationEvent
  | OrderCancelledNotificationEvent
  | ShipmentDispatchedNotificationEvent
  | OrderDeliveredNotificationEvent
  | RefundStartedNotificationEvent
  | RefundCompletedNotificationEvent
  | SellerNewOrderNotificationEvent;

export interface NotificationBusinessEventParametersByName {
  readonly ORDER_CREATED: OrderReferenceTemplateParameters;
  readonly PAYMENT_SUCCEEDED: OrderReferenceTemplateParameters;
  readonly SELLER_ORDER_CONFIRMED: OrderReferenceTemplateParameters;
  readonly ORDER_CANCELLED: OrderReferenceTemplateParameters;
  readonly SHIPMENT_DISPATCHED: OrderReferenceTemplateParameters;
  readonly ORDER_DELIVERED: OrderReferenceTemplateParameters;
  readonly REFUND_STARTED: OrderReferenceTemplateParameters;
  readonly REFUND_COMPLETED: OrderReferenceTemplateParameters;
  readonly SELLER_NEW_ORDER: OrderReferenceTemplateParameters;
}

/**
 * Future transaction-aware boundary for an Outbox implementation. This port
 * has no implementation or Nest binding until persistence is separately added.
 */
export interface NotificationBusinessEventOutboxPort<TransactionManager> {
  enqueue(
    manager: TransactionManager,
    event: NotificationBusinessEvent,
  ): Promise<void>;
}

export const NOTIFICATION_BUSINESS_EVENT_OUTBOX_PORT = Symbol(
  'NOTIFICATION_BUSINESS_EVENT_OUTBOX_PORT',
);
