import { createHash } from 'node:crypto';

export type CheckoutCartLine = { id: string; variant_id: string; quantity: number };

/** Shared by quote creation and checkout. Includes unselected lines as well. */
export function checkoutCartFingerprint(lines: readonly CheckoutCartLine[]): string {
  const canonical = [...lines].sort((a, b) => a.id.localeCompare(b.id))
    .map((line) => [line.id.toLowerCase(), line.variant_id.toLowerCase(), line.quantity]);
  return createHash('sha256').update(JSON.stringify(['cart-v1', canonical])).digest('hex');
}
