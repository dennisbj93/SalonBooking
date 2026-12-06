import type { Money } from '@lightbook/domain';

/**
 * DRAFT ONLY: stand-ins for the PaymentProvider interface (docs/07, ADR-0005).
 * They always approve. In production:
 * - online: the customer pays on the provider's page; the result arrives as a
 *   webhook into `inbox_events`, and only then is the booking confirmed;
 * - terminal: the sale is pushed to the physical terminal via the provider's
 *   cloud API (Adyen Terminal API / Nexi Connect@Cloud / Vipps MobilePay
 *   ePayment), guarded by a PaymentTerminal Durable Object; a timeout leads to
 *   status `unknown` and a status request, never an automatic retry.
 */
export interface ProviderResult {
  status: 'authorised' | 'refused';
  reference: string;
  amount: Money;
}

export function chargeTestCard(amount: Money, idempotencyKey: string): ProviderResult {
  return { status: 'authorised', reference: `test_${idempotencyKey.slice(0, 12)}`, amount };
}

/** Refund referencing the original payment (production: provider refund API + REFUND webhook). */
export function refundTest(method: string, amount: Money, originalRef: string): ProviderResult {
  return { status: 'authorised', reference: `rf_${method.slice(0, 3)}_${originalRef.slice(-10)}`, amount };
}
