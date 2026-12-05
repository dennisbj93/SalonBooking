import { describe, expect, it } from 'vitest';
import { kr, prepaymentFor, prepaymentForBooking } from '../src';

describe('prepayment', () => {
  it('handles none, fixed deposit, percentage deposit and full payment', () => {
    expect(prepaymentFor(kr(595), { mode: 'none' }).amount).toBe(0);
    expect(prepaymentFor(kr(1495), { mode: 'deposit', amount: kr(300) }).amount).toBe(30_000);
    expect(prepaymentFor(kr(1495), { mode: 'deposit', percentBp: 2500 }).amount).toBe(37_400); // 373,75 → 374 kr
    expect(prepaymentFor(kr(200), { mode: 'deposit', amount: kr(300) }).amount).toBe(20_000); // never above price
    expect(prepaymentFor(kr(1895), { mode: 'full' }).amount).toBe(189_500);
  });
  it('sums the rules of every service in a combined booking', () => {
    const total = prepaymentForBooking([
      { price: kr(895), rule: { mode: 'deposit', amount: kr(200) } },
      { price: kr(595), rule: { mode: 'none' } },
    ]);
    expect(total.amount).toBe(20_000);
  });
});
