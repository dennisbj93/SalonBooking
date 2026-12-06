import { money, sum, type Money } from '../money';

/**
 * Per-service rule for what the client pays when booking online:
 * - none: pay in the salon,
 * - deposit: a fixed amount or a percentage of the price (deducted at checkout),
 * - full: the whole price up front.
 */
export type PrepaymentRule =
  | { mode: 'none' }
  | { mode: 'deposit'; amount?: Money; percentBp?: number }
  | { mode: 'full' };

export function prepaymentFor(price: Money, rule: PrepaymentRule): Money {
  switch (rule.mode) {
    case 'none':
      return money(0, price.currency);
    case 'full':
      return price;
    case 'deposit': {
      if (rule.amount) return money(Math.min(rule.amount.amount, price.amount), price.currency);
      const bp = rule.percentBp ?? 0;
      // Round to whole kroner, never above the price.
      const raw = Math.round((price.amount * bp) / 10_000 / 100) * 100;
      return money(Math.min(raw, price.amount), price.currency);
    }
  }
}

/** Total up-front payment for a combined booking: the sum of each service's requirement. */
export function prepaymentForBooking(items: ReadonlyArray<{ price: Money; rule: PrepaymentRule }>): Money {
  const currency = items[0]?.price.currency ?? 'DKK';
  return sum(items.map((i) => prepaymentFor(i.price, i.rule)), currency);
}
