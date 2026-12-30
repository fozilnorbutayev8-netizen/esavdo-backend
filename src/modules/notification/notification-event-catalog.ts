import type { NotificationTemplateDefinition } from './notification-template.service.js';
import type { NotificationBusinessEventName } from './notification-business-event.contract.js';

export interface NotificationEventTemplateDefinition
  extends NotificationTemplateDefinition {
  readonly eventName: NotificationBusinessEventName;
  readonly eventVersion: number;
}

type NotificationBusinessEventCatalog = Readonly<
  Record<NotificationBusinessEventName, NotificationEventTemplateDefinition>
>;

/**
 * Draft plain-text copy only. Product/Localization/Legal content approval is
 * still required before any delivery path can use these messages.
 */
export const NOTIFICATION_EVENT_CATALOG = {
  ORDER_CREATED: {
    eventName: 'ORDER_CREATED',
    eventVersion: 1,
    key: 'order.created',
    parameters: ['orderReference'],
    translations: {
      uz: 'Buyurtmangiz yaratildi. Buyurtma: {{orderReference}}.',
      ru: 'Ваш заказ создан. Заказ: {{orderReference}}.',
      en: 'Your order has been created. Order: {{orderReference}}.',
    },
  },
  PAYMENT_SUCCEEDED: {
    eventName: 'PAYMENT_SUCCEEDED',
    eventVersion: 1,
    key: 'payment.succeeded',
    parameters: ['orderReference'],
    translations: {
      uz: '{{orderReference}} buyurtmangiz uchun to‘lov muvaffaqiyatli amalga oshdi.',
      ru: 'Оплата заказа {{orderReference}} прошла успешно.',
      en: 'Payment for order {{orderReference}} was successful.',
    },
  },
  SELLER_ORDER_CONFIRMED: {
    eventName: 'SELLER_ORDER_CONFIRMED',
    eventVersion: 1,
    key: 'seller-order.confirmed',
    parameters: ['orderReference'],
    translations: {
      uz: '{{orderReference}} buyurtmangiz sotuvchi tomonidan tasdiqlandi.',
      ru: 'Продавец подтвердил заказ {{orderReference}}.',
      en: 'The seller confirmed order {{orderReference}}.',
    },
  },
  ORDER_CANCELLED: {
    eventName: 'ORDER_CANCELLED',
    eventVersion: 1,
    key: 'order.cancelled',
    parameters: ['orderReference'],
    translations: {
      uz: '{{orderReference}} buyurtmangiz bekor qilindi.',
      ru: 'Заказ {{orderReference}} отменён.',
      en: 'Order {{orderReference}} has been cancelled.',
    },
  },
  SHIPMENT_DISPATCHED: {
    eventName: 'SHIPMENT_DISPATCHED',
    eventVersion: 1,
    key: 'shipment.dispatched',
    parameters: ['orderReference'],
    translations: {
      uz: '{{orderReference}} buyurtmangiz jo‘natildi.',
      ru: 'Заказ {{orderReference}} отправлен.',
      en: 'Order {{orderReference}} has been dispatched.',
    },
  },
  ORDER_DELIVERED: {
    eventName: 'ORDER_DELIVERED',
    eventVersion: 1,
    key: 'order.delivered',
    parameters: ['orderReference'],
    translations: {
      uz: '{{orderReference}} buyurtmangiz yetkazib berildi.',
      ru: 'Заказ {{orderReference}} доставлен.',
      en: 'Order {{orderReference}} has been delivered.',
    },
  },
  REFUND_STARTED: {
    eventName: 'REFUND_STARTED',
    eventVersion: 1,
    key: 'refund.started',
    parameters: ['orderReference'],
    translations: {
      uz: '{{orderReference}} buyurtmangiz bo‘yicha pulni qaytarish jarayoni boshlandi.',
      ru: 'Возврат средств по заказу {{orderReference}} начат.',
      en: 'A refund for order {{orderReference}} has started.',
    },
  },
  REFUND_COMPLETED: {
    eventName: 'REFUND_COMPLETED',
    eventVersion: 1,
    key: 'refund.completed',
    parameters: ['orderReference'],
    translations: {
      uz: '{{orderReference}} buyurtmangiz bo‘yicha pulni qaytarish yakunlandi.',
      ru: 'Возврат средств по заказу {{orderReference}} завершён.',
      en: 'The refund for order {{orderReference}} has been completed.',
    },
  },
  SELLER_NEW_ORDER: {
    eventName: 'SELLER_NEW_ORDER',
    eventVersion: 1,
    key: 'seller-order.new',
    parameters: ['orderReference'],
    translations: {
      uz: 'Sizga {{orderReference}} yangi buyurtma yuborildi.',
      ru: 'Вам поступил новый заказ {{orderReference}}.',
      en: 'You have received a new order: {{orderReference}}.',
    },
  },
} satisfies NotificationBusinessEventCatalog;
