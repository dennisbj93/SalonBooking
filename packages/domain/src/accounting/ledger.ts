import { money, vatFromGross, type Money } from '../money';

/**
 * Internal double-entry bookkeeping (docs/07, ADR-0006).
 *
 * Every economic event becomes a balanced journal entry in the same transaction
 * as the event itself. Export to e-conomic/Dinero/Billy is a projection of these
 * entries through the salon's account mapping – never a separate calculation.
 *
 * Holding accounts ("beholdningskonti") are where money sits between the moment a
 * customer pays and the moment it reaches the salon's bank account: the till
 * (cash), and one clearing account per payment provider. A settlement/payout
 * empties a holding account into Bank (minus fees).
 */
export type AccountKind = 'asset' | 'liability' | 'revenue' | 'expense';

export const ACCOUNTS = {
  cash: { name: 'Kasse (kontanter)', kind: 'asset', holding: true },
  terminal_receivable: { name: 'Tilgodehavende kortindløser (terminal)', kind: 'asset', holding: true },
  online_receivable: { name: 'Tilgodehavende onlinebetalinger', kind: 'asset', holding: true },
  mobilepay_receivable: { name: 'Tilgodehavende MobilePay', kind: 'asset', holding: true },
  external_card_receivable: { name: 'Tilgodehavende ekstern terminal', kind: 'asset', holding: true },
  bank: { name: 'Bank', kind: 'asset', holding: false },
  customer_prepayments: { name: 'Forudbetalinger fra kunder', kind: 'liability', holding: false },
  output_vat: { name: 'Udgående moms', kind: 'liability', holding: false },
  tips_payable: { name: 'Drikkepenge til medarbejdere', kind: 'liability', holding: false },
  sales_services: { name: 'Salg af ydelser', kind: 'revenue', holding: false },
  payment_fees: { name: 'Gebyrer betalingsløsninger', kind: 'expense', holding: false },
  cash_difference: { name: 'Kassedifference', kind: 'expense', holding: false },
} as const satisfies Record<string, { name: string; kind: AccountKind; holding: boolean }>;

export type AccountCode = keyof typeof ACCOUNTS;

/**
 * How the customer paid. `channel` tells how the payment reached us:
 * online (web checkout), terminal (integrated card terminal in the salon,
 * result from the provider), app (a payment request to the customer's phone,
 * approved in the MobilePay app) or manual (registered by staff: cash, an
 * external non-integrated terminal, bank transfer).
 */
export const PAYMENT_METHODS = {
  online_card: { name: 'Onlinebetaling', channel: 'online', account: 'online_receivable' },
  terminal_card: { name: 'Kort (terminal)', channel: 'terminal', account: 'terminal_receivable' },
  mobilepay: { name: 'MobilePay', channel: 'app', account: 'mobilepay_receivable' },
  cash: { name: 'Kontant', channel: 'manual', account: 'cash' },
  external_card: { name: 'Kort (ekstern terminal)', channel: 'manual', account: 'external_card_receivable' },
  bank_transfer: { name: 'Bankoverførsel', channel: 'manual', account: 'bank' },
} as const satisfies Record<string, { name: string; channel: 'online' | 'terminal' | 'app' | 'manual'; account: AccountCode }>;

export type PaymentMethod = keyof typeof PAYMENT_METHODS;

/** Taken in the salon through a provider (terminal or app): nothing is booked until the provider confirms. */
export const isIntegrated = (m: PaymentMethod) => PAYMENT_METHODS[m].channel === 'terminal' || PAYMENT_METHODS[m].channel === 'app';

/** Danish mobile number as +45XXXXXXXX, or null if it is not 8 digits (optionally with +45/0045). */
export function normalizeDanishPhone(input: string): string | null {
  const digits = input.replace(/[\s-]/g, '').replace(/^(\+45|0045)/, '');
  return /^[2-9]\d{7}$/.test(digits) ? `+45${digits}` : null;
}

export interface JournalLine {
  account: AccountCode;
  /** Minor units, exactly one of debit/credit is > 0. */
  debit: number;
  credit: number;
  vatRateBp?: number;
}

export interface JournalDraft {
  kind: 'prepayment' | 'sale' | 'credit_note' | 'refund' | 'settlement';
  text: string;
  lines: JournalLine[];
}

export class UnbalancedEntryError extends Error {
  constructor(readonly debit: number, readonly credit: number) {
    super(`Journal entry does not balance: debit ${debit} ≠ credit ${credit}`);
  }
}

const dr = (account: AccountCode, amount: number, vatRateBp?: number): JournalLine =>
  ({ account, debit: amount, credit: 0, ...(vatRateBp !== undefined ? { vatRateBp } : {}) });
const cr = (account: AccountCode, amount: number, vatRateBp?: number): JournalLine =>
  ({ account, debit: 0, credit: amount, ...(vatRateBp !== undefined ? { vatRateBp } : {}) });

/** Drops zero lines, merges lines on the same account/side and checks debit = credit. */
export function finalize(draft: JournalDraft): JournalDraft {
  const merged = new Map<string, JournalLine>();
  for (const l of draft.lines) {
    if (!Number.isSafeInteger(l.debit) || !Number.isSafeInteger(l.credit) || l.debit < 0 || l.credit < 0) {
      throw new RangeError('Journal amounts must be non-negative integers');
    }
    if (l.debit === 0 && l.credit === 0) continue;
    const key = `${l.account}|${l.debit > 0 ? 'd' : 'c'}|${l.vatRateBp ?? ''}`;
    const prev = merged.get(key);
    if (prev) merged.set(key, { ...prev, debit: prev.debit + l.debit, credit: prev.credit + l.credit });
    else merged.set(key, { ...l });
  }
  const lines = [...merged.values()];
  const debit = lines.reduce((a, l) => a + l.debit, 0);
  const credit = lines.reduce((a, l) => a + l.credit, 0);
  if (debit !== credit || debit === 0) throw new UnbalancedEntryError(debit, credit);
  return { ...draft, lines };
}

/** Online deposit/prepayment: money is in the provider's clearing account, and we owe the service. */
export function postPrepayment(input: { method: PaymentMethod; amount: Money; text: string }): JournalDraft {
  const a = input.amount.amount;
  return finalize({
    kind: 'prepayment', text: input.text,
    lines: [dr(PAYMENT_METHODS[input.method].account, a), cr('customer_prepayments', a)],
  });
}

export interface SaleLineInput { gross: Money; vatRateBp: number }
export interface SalePaymentInput { method: PaymentMethod; amount: Money }

/**
 * A completed sale. Revenue and VAT are recognised now; a prepayment taken
 * earlier is moved from the liability into the sale; every payment debits the
 * holding account of its method; tips are owed to staff (not revenue).
 * Payments (excluding change) must equal total − prepayment + tip.
 */
export function postSale(input: {
  lines: readonly SaleLineInput[]; appliedPrepayment: Money; payments: readonly SalePaymentInput[]; tip: Money; text: string;
}): JournalDraft {
  const lines: JournalLine[] = [];
  const total = input.lines.reduce((a, l) => a + l.gross.amount, 0);
  const paid = input.payments.reduce((a, p) => a + p.amount.amount, 0);
  const due = total - input.appliedPrepayment.amount + input.tip.amount;
  if (paid !== due) throw new UnbalancedEntryError(paid + input.appliedPrepayment.amount, total + input.tip.amount);
  lines.push(dr('customer_prepayments', input.appliedPrepayment.amount));
  for (const p of input.payments) lines.push(dr(PAYMENT_METHODS[p.method].account, p.amount.amount));
  // Group by VAT rate so the VAT is computed on the total per rate (matches the receipt).
  const byRate = new Map<number, number>();
  for (const l of input.lines) byRate.set(l.vatRateBp, (byRate.get(l.vatRateBp) ?? 0) + l.gross.amount);
  for (const [rate, gross] of byRate) {
    const vat = vatFromGross(money(gross), rate).amount;
    lines.push(cr('sales_services', gross - vat, rate), cr('output_vat', vat, rate));
  }
  lines.push(cr('tips_payable', input.tip.amount));
  return finalize({ kind: 'sale', text: input.text, lines });
}

/**
 * Credit note: the mirror image of (part of) a sale. Revenue and VAT are
 * reversed per VAT rate, and each refund credits the holding account the money
 * leaves from (card/MobilePay back via the provider, cash from the till).
 * Refunds must equal the credited amount.
 */
export function postCreditNote(input: {
  lines: readonly SaleLineInput[]; refunds: readonly SalePaymentInput[]; text: string;
}): JournalDraft {
  const total = input.lines.reduce((a, l) => a + l.gross.amount, 0);
  const refunded = input.refunds.reduce((a, r) => a + r.amount.amount, 0);
  if (total !== refunded) throw new UnbalancedEntryError(total, refunded);
  const lines: JournalLine[] = [];
  const byRate = new Map<number, number>();
  for (const l of input.lines) byRate.set(l.vatRateBp, (byRate.get(l.vatRateBp) ?? 0) + l.gross.amount);
  for (const [rate, gross] of byRate) {
    const vat = vatFromGross(money(gross), rate).amount;
    lines.push(dr('sales_services', gross - vat, rate), dr('output_vat', vat, rate));
  }
  for (const r of input.refunds) lines.push(cr(PAYMENT_METHODS[r.method].account, r.amount.amount));
  return finalize({ kind: 'credit_note', text: input.text, lines });
}

/** A deposit for a booking that never became a sale is paid back to the customer. */
export function postPrepaymentRefund(input: { method: PaymentMethod; amount: Money; text: string }): JournalDraft {
  const a = input.amount.amount;
  return finalize({
    kind: 'refund', text: input.text,
    lines: [dr('customer_prepayments', a), cr(PAYMENT_METHODS[input.method].account, a)],
  });
}

/**
 * Payout from a provider (or cash deposited in the bank): empties the holding
 * account into Bank; the difference is the provider's fee.
 */
export function postSettlement(input: { method: PaymentMethod; gross: Money; fee: Money; text: string }): JournalDraft {
  const account = PAYMENT_METHODS[input.method].account;
  if (account === 'bank') throw new Error('Bank transfers need no settlement');
  return finalize({
    kind: 'settlement', text: input.text,
    lines: [dr('bank', input.gross.amount - input.fee.amount), dr('payment_fees', input.fee.amount), cr(account, input.gross.amount)],
  });
}

/** Balance per account (debit − credit, i.e. positive for assets/expenses). */
export function balances(entries: readonly { lines: readonly JournalLine[] }[]): Record<AccountCode, number> {
  const out = Object.fromEntries(Object.keys(ACCOUNTS).map((k) => [k, 0])) as Record<AccountCode, number>;
  for (const e of entries) for (const l of e.lines) out[l.account] += l.debit - l.credit;
  return out;
}
