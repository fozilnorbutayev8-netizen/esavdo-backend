import { describe, expect, it } from 'vitest';
import { renderNotification } from './notification-templates.js';
import type { NotificationLocale, NotificationTemplate } from './notification-templates.js';

describe('notification templates', () => {
  const keys: NotificationTemplate[]=['order_paid_buyer','order_paid_seller','seller_accepted','seller_cancelled',
    'shipment_delivered','order_completed','return_requested_buyer','return_requested_seller','refund_succeeded',
    'payout_succeeded','payout_failed','payout_cancelled'];
  for (const locale of ['uz','ru','en'] as NotificationLocale[]) {
    it('renders every version-one template in ' + locale, () => {
      for (const key of keys) {
        const text=renderNotification(key,1,locale,{ order: 'P-123', amount: '150' });
        expect(text).toContain(key.startsWith('payout_') ? '150' : 'P-123');
        expect(text).not.toMatch(/\{(?:order|amount)\}/);
      }
    });
  }
  it('rejects unknown versions and missing parameters', () => {
    expect(() => renderNotification('seller_accepted',2,'en',{ order: 'P-123' })).toThrow();
    expect(() => renderNotification('seller_accepted',1,'en',{})).toThrow();
  });
});
