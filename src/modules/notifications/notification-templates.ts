export type NotificationLocale = 'uz' | 'ru' | 'en';
export type NotificationTemplate =
  | 'order_paid_buyer' | 'order_paid_seller' | 'seller_accepted' | 'seller_cancelled'
  | 'shipment_delivered' | 'order_completed' | 'return_requested_buyer' | 'return_requested_seller'
  | 'refund_succeeded' | 'payout_succeeded' | 'payout_failed' | 'payout_cancelled';

const templates: Record<NotificationTemplate,Record<NotificationLocale,string>> = {
  order_paid_buyer: { uz: '{order} buyurtmangiz uchun to‘lov qabul qilindi.', ru: 'Оплата заказа {order} принята.', en: 'Payment for order {order} was received.' },
  order_paid_seller: { uz: '{order} buyurtmangiz uchun to‘lov qabul qilindi.', ru: 'Получена оплата заказа {order}.', en: 'Payment was received for order {order}.' },
  seller_accepted: { uz: '{order} buyurtmangiz tasdiqlandi.', ru: 'Заказ {order} подтверждён.', en: 'Order {order} was accepted.' },
  seller_cancelled: { uz: '{order} buyurtmangiz bekor qilindi.', ru: 'Заказ {order} отменён.', en: 'Order {order} was cancelled.' },
  shipment_delivered: { uz: '{order} buyurtmangizning jo‘natmasi yetkazildi.', ru: 'Отправление заказа {order} доставлено.', en: 'A shipment for order {order} was delivered.' },
  order_completed: { uz: '{order} buyurtmangiz yakunlandi.', ru: 'Заказ {order} завершён.', en: 'Order {order} was completed.' },
  return_requested_buyer: { uz: '{order} uchun qaytarish so‘rovingiz olindi.', ru: 'Запрос возврата по заказу {order} получен.', en: 'Your return request for order {order} was received.' },
  return_requested_seller: { uz: '{order} uchun qaytarish so‘rovi kelib tushdi.', ru: 'Получен запрос возврата по заказу {order}.', en: 'A return was requested for order {order}.' },
  refund_succeeded: { uz: '{order} uchun pulni qaytarish amalga oshirildi.', ru: 'Возврат средств по заказу {order} выполнен.', en: 'The refund for order {order} was completed.' },
  payout_succeeded: { uz: '{amount} UZS to‘lovingiz amalga oshirildi.', ru: 'Выплата {amount} UZS выполнена.', en: 'Your payout of {amount} UZS was completed.' },
  payout_failed: { uz: '{amount} UZS to‘lovingiz amalga oshmadi.', ru: 'Выплата {amount} UZS не выполнена.', en: 'Your payout of {amount} UZS failed.' },
  payout_cancelled: { uz: '{amount} UZS to‘lov so‘rovingiz bekor qilindi.', ru: 'Запрос выплаты {amount} UZS отменён.', en: 'Your payout request for {amount} UZS was cancelled.' },
};

export function renderNotification(key: NotificationTemplate, version: number, locale: NotificationLocale, parameters: Record<string,string>) {
  if (version!==1 || !['uz','ru','en'].includes(locale) || !Object.hasOwn(templates,key)) throw new Error('Unknown notification template');
  return templates[key][locale].replace(/\{(order|amount)\}/g, (_,name: string) => {
    if (typeof parameters[name]!=='string' || !parameters[name]) throw new Error('Notification parameter missing');
    return parameters[name];
  });
}
