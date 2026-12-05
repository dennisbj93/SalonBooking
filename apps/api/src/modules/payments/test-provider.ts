import type { Money } from '@lightbook/domain';

/**
 * DRAFT ONLY: stand-in for the PaymentProvider interface (docs/07, ADR-0005).
 * Always approves. Production uses a real provider (e.g. Adyen/Stripe online):
 * the client pays on the provider's page, the result arrives as a webhook into
 * `inbox_events`, and only then is the booking confirmed.
 */
export interface OnlinePaymentResult {
  status: 'authorised' | 'refused';
  reference: string;
  amount: Money;
}

export function chargeTestCard(amount: Money, idempotencyKey: string): OnlinePaymentResult {
  return { status: 'authorised', reference: `test_${idempotencyKey.slice(0, 12)}`, amount };
}
