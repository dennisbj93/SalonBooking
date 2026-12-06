import { describe, expect, it } from 'vitest';
import { balances, finalize, kr, money, postCreditNote, postPrepayment, postPrepaymentRefund, postSale, postSettlement, UnbalancedEntryError } from '../src';

describe('ledger', () => {
  it('rejects an unbalanced entry', () => {
    expect(() => finalize({ kind: 'sale', text: 'x', lines: [{ account: 'cash', debit: 100, credit: 0 }] }))
      .toThrow(UnbalancedEntryError);
  });

  it('deposit online → sale paid partly by card and cash → payouts empty the holding accounts', () => {
    const deposit = postPrepayment({ method: 'online_card', amount: kr(300), text: 'Depositum' });
    expect(deposit.lines).toEqual([
      { account: 'online_receivable', debit: 30000, credit: 0 },
      { account: 'customer_prepayments', debit: 0, credit: 30000 },
    ]);

    // Farve og klip 1.295 kr (25 % moms) + 50 kr drikkepenge, 300 kr already paid.
    const sale = postSale({
      lines: [{ gross: kr(1295), vatRateBp: 2500 }], appliedPrepayment: kr(300), tip: kr(50),
      payments: [{ method: 'terminal_card', amount: kr(845) }, { method: 'cash', amount: kr(200) }], text: 'Salg',
    });
    const credit = Object.fromEntries(sale.lines.filter((l) => l.credit).map((l) => [l.account, l.credit]));
    expect(credit).toEqual({ sales_services: 103600, output_vat: 25900, tips_payable: 5000 });

    const payout = postSettlement({ method: 'terminal_card', gross: kr(845), fee: money(803), text: 'Udbetaling' });
    const b = balances([deposit, sale, payout]);
    expect(b.customer_prepayments).toBe(0);
    expect(b.online_receivable).toBe(30000);
    expect(b.terminal_receivable).toBe(0);
    expect(b.cash).toBe(20000);
    expect(b.bank).toBe(84500 - 803);
    expect(Object.values(b).reduce((a, x) => a + x, 0)).toBe(0);
  });

  it('refuses a sale whose payments do not cover what is due', () => {
    expect(() => postSale({
      lines: [{ gross: kr(500), vatRateBp: 2500 }], appliedPrepayment: kr(0), tip: kr(0),
      payments: [{ method: 'cash', amount: kr(400) }], text: 'x',
    })).toThrow(UnbalancedEntryError);
  });

  it('a credit note reverses revenue and VAT and pays back from the holding account', () => {
    const sale = postSale({
      lines: [{ gross: kr(595), vatRateBp: 2500 }, { gross: kr(195), vatRateBp: 2500 }], appliedPrepayment: kr(0), tip: kr(0),
      payments: [{ method: 'terminal_card', amount: kr(790) }], text: 'Salg',
    });
    // The customer was unhappy with the hair treatment (195 kr): refunded to the card.
    const credit = postCreditNote({ lines: [{ gross: kr(195), vatRateBp: 2500 }], refunds: [{ method: 'terminal_card', amount: kr(195) }], text: 'Kreditnota' });
    const b = balances([sale, credit]);
    expect(b.terminal_receivable).toBe(59500);
    expect(-b.sales_services).toBe(47600);
    expect(-b.output_vat).toBe(11900);
    expect(() => postCreditNote({ lines: [{ gross: kr(195), vatRateBp: 2500 }], refunds: [{ method: 'cash', amount: kr(100) }], text: 'x' }))
      .toThrow(UnbalancedEntryError);
  });

  it('refunding an unused deposit removes the liability', () => {
    const dep = postPrepayment({ method: 'online_card', amount: kr(300), text: 'Depositum' });
    const back = postPrepaymentRefund({ method: 'online_card', amount: kr(300), text: 'Refusion' });
    const b = balances([dep, back]);
    expect(b.customer_prepayments).toBe(0);
    expect(b.online_receivable).toBe(0);
  });
});
