import { describe, expect, it } from 'vitest';
import { add, formatMoney, kr, money, sum, vatFromGross } from '../src';

describe('Money', () => {
  it('rejects non-integer amounts', () => {
    expect(() => money(10.5)).toThrow();
  });
  it('adds and sums in øre', () => {
    expect(add(kr(100), money(50)).amount).toBe(10_050);
    expect(sum([kr(1), kr(2), kr(3)]).amount).toBe(600);
  });
  it('extracts 25 % VAT from a VAT-inclusive price', () => {
    expect(vatFromGross(kr(595), 2500).amount).toBe(11_900);
    expect(vatFromGross(money(999), 2500).amount).toBe(200); // 199.8 → 200 (half away from zero)
  });
  it('formats as Danish kroner', () => {
    expect(formatMoney(kr(1495)).replace(/\s/g, ' ')).toBe('1.495 kr.');
  });
});
