/**
 * Money is always an integer amount in minor units (øre for DKK).
 * The database stores `bigint`; in TypeScript we use `number`, which is exact
 * for integers up to 2^53 (≈ 90 trillion kroner) – far beyond any salon amount.
 * Never construct Money from a decimal number.
 */
export type Currency = 'DKK' | 'SEK' | 'NOK' | 'EUR';

export interface Money {
  readonly amount: number;
  readonly currency: Currency;
}

export function money(amount: number, currency: Currency = 'DKK'): Money {
  if (!Number.isSafeInteger(amount)) {
    throw new RangeError(`Money amount must be an integer in minor units, got ${amount}`);
  }
  return { amount, currency };
}

/** Convenience for literals: `kr(595)` → 59500 øre. Only accepts whole kroner. */
export function kr(kroner: number): Money {
  return money(kroner * 100, 'DKK');
}

function assertSameCurrency(a: Money, b: Money): void {
  if (a.currency !== b.currency) {
    throw new Error(`Currency mismatch: ${a.currency} vs ${b.currency}`);
  }
}

export function add(a: Money, b: Money): Money {
  assertSameCurrency(a, b);
  return money(a.amount + b.amount, a.currency);
}

export function subtract(a: Money, b: Money): Money {
  assertSameCurrency(a, b);
  return money(a.amount - b.amount, a.currency);
}

export function multiply(a: Money, quantity: number): Money {
  if (!Number.isInteger(quantity)) throw new RangeError('Quantity must be an integer');
  return money(a.amount * quantity, a.currency);
}

export function sum(items: readonly Money[], currency: Currency = 'DKK'): Money {
  return items.reduce((acc, m) => add(acc, m), money(0, currency));
}

/** Round half away from zero on an integer numerator/denominator, without floats. */
function divRound(numerator: number, denominator: number): number {
  const sign = Math.sign(numerator) * Math.sign(denominator);
  const n = Math.abs(numerator);
  const d = Math.abs(denominator);
  const q = Math.floor(n / d);
  const r = n - q * d;
  return sign * (r * 2 >= d ? q + 1 : q);
}

/**
 * VAT contained in a VAT-inclusive (B2C) amount.
 * Rate is given in basis points: 25 % = 2500.
 * Example: 595,00 kr incl. 25 % VAT → 119,00 kr VAT.
 */
export function vatFromGross(gross: Money, rateBasisPoints: number): Money {
  if (!Number.isInteger(rateBasisPoints) || rateBasisPoints < 0) {
    throw new RangeError('VAT rate must be a non-negative integer in basis points');
  }
  return money(divRound(gross.amount * rateBasisPoints, 10_000 + rateBasisPoints), gross.currency);
}

export function formatMoney(m: Money, locale = 'da-DK'): string {
  const whole = m.amount % 100 === 0;
  return new Intl.NumberFormat(locale, {
    style: 'currency',
    currency: m.currency,
    minimumFractionDigits: whole ? 0 : 2,
    maximumFractionDigits: 2,
  }).format(m.amount / 100);
}
