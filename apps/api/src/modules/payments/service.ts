import {
  ACCOUNTS, balances, money, PAYMENT_METHODS, postPrepayment, postSale, postSettlement, sum as sumMoney,
  type AccountCode, type JournalDraft, type Money, type PaymentMethod,
} from '@lightbook/domain';
import { uuidv7 } from '../../lib/ids';
import type { MemoryStore } from '../../store/memory';
import type { Booking, JournalEntry, Payment, Sale, SaleLine, Settlement, TerminalAttempt } from '../../store/types';
import { chargeTestCard } from './test-provider';

export interface PayCtx {
  store: MemoryStore;
  tenantId: string;
  now: number;
  actor: string;
}

export type PayResult<T> = { ok: true; value: T } | { ok: false; status: 404 | 409 | 422; error: string; detail?: string };

/**
 * Example fees for the demo's simulated payouts (basis points of the gross).
 * Real fees come from the provider's settlement report, never from our own table.
 */
const DEMO_FEE_BP: Partial<Record<PaymentMethod, number>> = {
  terminal_card: 95, online_card: 140, mobilepay: 75, external_card: 110, cash: 0,
};

/**
 * Writes a balanced journal entry. In Postgres this is the same transaction as
 * the payment/sale, and a deferred constraint trigger re-checks debit = credit.
 */
function post(ctx: PayCtx, draft: JournalDraft, source: JournalEntry['source'], bookingId: string | null, at = ctx.now): JournalEntry {
  const number = ctx.store.journal.filter((e) => e.tenantId === ctx.tenantId).length + 1;
  const entry: JournalEntry = { tenantId: ctx.tenantId, id: uuidv7(at), number, at, ...draft, source, bookingId };
  ctx.store.journal.push(entry);
  // The accounting worker exports entries (as a daily voucher) to e-conomic/Dinero/Billy – docs/07.
  enqueue(ctx, 'accounting.journal_entry_posted', { entryId: entry.id, number });
  return entry;
}

function enqueue(ctx: PayCtx, topic: string, payload: unknown) {
  ctx.store.outbox.push({ tenantId: ctx.tenantId, id: uuidv7(ctx.now), topic, payload, createdAt: ctx.now });
}

/** Online prepayment/deposit for a booking: payment + journal (Dr clearing / Cr customer prepayments). */
export function recordOnlinePrepayment(ctx: PayCtx, booking: Booking, at = ctx.now): PayResult<Payment> {
  const result = chargeTestCard(booking.prepaymentRequired, booking.id);
  if (result.status !== 'authorised') return { ok: false, status: 422, error: 'payment_refused' };
  const payment: Payment = {
    tenantId: ctx.tenantId, id: uuidv7(at), method: 'online_card', amount: result.amount, status: 'captured',
    bookingId: booking.id, saleId: null, providerRef: result.reference, settlementId: null, at,
  };
  ctx.store.payments.push(payment);
  post(ctx, postPrepayment({ method: 'online_card', amount: payment.amount, text: `Forudbetaling online, booking ${short(booking.id)}` }),
    { type: 'payment', id: payment.id }, booking.id, at);
  return { ok: true, value: payment };
}

export interface CheckoutInput {
  payments: Array<{ method: PaymentMethod; amount: Money }>;
  tip: Money;
  /** Required when a payment uses an integrated terminal method. */
  terminalId?: string | undefined;
}

export type CheckoutOutcome =
  | { kind: 'completed'; sale: Sale }
  | { kind: 'awaiting_terminal'; attempt: TerminalAttempt };

interface CheckoutPlan {
  lines: SaleLine[]; total: Money; applied: Money; change: number;
  kept: Array<{ method: PaymentMethod; amount: Money }>;
}

/** Validates a checkout and works out change. Writes nothing. */
function planCheckout(ctx: PayCtx, booking: Booking, input: { payments: CheckoutInput['payments']; tip: Money }): PayResult<CheckoutPlan> {
  if (!['booked', 'arrived'].includes(booking.status)) return { ok: false, status: 409, error: 'booking_not_payable', detail: booking.status };
  if (ctx.store.sales.some((s) => s.tenantId === ctx.tenantId && s.bookingId === booking.id)) {
    return { ok: false, status: 409, error: 'already_paid' };
  }
  if (input.payments.some((p) => PAYMENT_METHODS[p.method].channel === 'online')) {
    return { ok: false, status: 422, error: 'online_not_at_checkout' };
  }
  const services = ctx.store.servicesOf(ctx.tenantId);
  const lines = booking.serviceIds.map((id) => {
    const s = services.find((x) => x.id === id)!;
    return { serviceId: id, name: s.name, gross: s.price, vatRateBp: s.vatRateBp };
  });
  const total = sumMoney(lines.map((l) => l.gross));
  const applied = booking.prepaymentPaid;
  const due = total.amount - applied.amount + input.tip.amount;
  const offered = input.payments.reduce((a, p) => a + p.amount.amount, 0);
  const cash = input.payments.filter((p) => p.method === 'cash').reduce((a, p) => a + p.amount.amount, 0);
  const change = offered - due;
  if (change < 0) return { ok: false, status: 422, error: 'insufficient_payment', detail: `Mangler ${due - offered} øre` };
  if (change > cash) return { ok: false, status: 422, error: 'overpayment_not_cash' };
  // Change comes out of the cash lines, so only cash actually kept is booked.
  let changeLeft = change;
  const kept = input.payments.map((p) => {
    if (p.method !== 'cash' || changeLeft === 0) return p;
    const take = Math.min(changeLeft, p.amount.amount);
    changeLeft -= take;
    return { ...p, amount: money(p.amount.amount - take) };
  }).filter((p) => p.amount.amount > 0);
  return { ok: true, value: { lines, total, applied, change, kept } };
}

/** Sale + payments + journal entry + booking status, as one atomic unit. */
function commitSale(
  ctx: PayCtx, booking: Booking, plan: CheckoutPlan, tip: Money, refs: Partial<Record<number, string>>, at: number,
): Sale {
  const number = ctx.store.sales.filter((s) => s.tenantId === ctx.tenantId).length + 1;
  const sale: Sale = {
    tenantId: ctx.tenantId, id: uuidv7(at), number, bookingId: booking.id, customerId: booking.customerId,
    lines: plan.lines, total: plan.total, tip, appliedPrepayment: plan.applied, change: money(plan.change), at, actor: ctx.actor,
  };
  const draft = postSale({ lines: plan.lines, appliedPrepayment: plan.applied, tip, payments: plan.kept, text: `Salg nr. ${number}` });
  ctx.store.sales.push(sale);
  // The deposit taken online is now consumed by this sale.
  for (const p of ctx.store.payments) {
    if (p.tenantId === ctx.tenantId && p.bookingId === booking.id && p.saleId === null) p.saleId = sale.id;
  }
  plan.kept.forEach((p, i) => {
    ctx.store.payments.push({
      tenantId: ctx.tenantId, id: uuidv7(at), method: p.method, amount: p.amount, status: 'captured',
      bookingId: booking.id, saleId: sale.id, providerRef: refs[i] ?? null,
      // Bank transfers land directly in the bank account: nothing to settle.
      settlementId: PAYMENT_METHODS[p.method].account === 'bank' ? 'direct' : null, at,
    });
  });
  post(ctx, draft, { type: 'sale', id: sale.id }, booking.id, at);
  ctx.store.commitBooking({ ...booking, status: 'completed', version: booking.version + 1 }, ctx.now);
  enqueue(ctx, 'receipts.send', { saleId: sale.id });
  enqueue(ctx, 'payroll.commission_earned', { saleId: sale.id, staffId: booking.staffId });
  return sale;
}

const isLive = (a: TerminalAttempt) => a.status === 'sent_to_terminal' || a.status === 'unknown';

/**
 * Checkout of a booking. Manual methods (cash, external terminal, bank
 * transfer) are registered by staff and complete at once. An integrated method
 * (card/NFC terminal, MobilePay) is pushed to the terminal: nothing is booked
 * until the terminal reports the result (`handleTerminalResult`). Cash may
 * exceed what is due; the excess is change and never booked.
 */
export function checkoutBooking(ctx: PayCtx, booking: Booking, input: CheckoutInput, at = ctx.now): PayResult<CheckoutOutcome> {
  const plan = planCheckout(ctx, booking, input);
  if (!plan.ok) return plan;
  const integrated = plan.value.kept.filter((p) => PAYMENT_METHODS[p.method].channel === 'terminal');
  if (integrated.length === 0) return { ok: true, value: { kind: 'completed', sale: commitSale(ctx, booking, plan.value, input.tip, {}, at) } };
  if (integrated.length > 1) return { ok: false, status: 422, error: 'one_terminal_payment_per_checkout' };

  const terminal = ctx.store.terminals.find((t) => t.tenantId === ctx.tenantId && t.id === input.terminalId);
  if (!terminal) return { ok: false, status: 422, error: 'terminal_required' };
  const live = ctx.store.terminalAttempts.filter((a) => a.tenantId === ctx.tenantId && isLive(a));
  // One active transaction per physical terminal (production: PaymentTerminal Durable Object)
  // and per booking (production: partial unique index).
  if (live.some((a) => a.bookingId === booking.id)) return { ok: false, status: 409, error: 'payment_in_progress' };
  if (live.some((a) => a.terminalId === terminal.id)) return { ok: false, status: 409, error: 'terminal_busy' };

  const pay = integrated[0]!;
  const attempt: TerminalAttempt = {
    tenantId: ctx.tenantId, id: uuidv7(at), terminalId: terminal.id, bookingId: booking.id, method: pay.method, amount: pay.amount,
    status: 'sent_to_terminal', reference: null, createdAt: at, completedAt: null, saleId: null,
    pending: { payments: input.payments, tip: input.tip },
  };
  ctx.store.terminalAttempts.push(attempt);
  // Production: provider.startTerminalPayment() → Adyen Terminal API / Nexi Connect@Cloud / MobilePay ePayment.
  enqueue(ctx, 'payments.terminal_request_sent', { attemptId: attempt.id, terminalId: terminal.id });
  return { ok: true, value: { kind: 'awaiting_terminal', attempt } };
}

/**
 * The terminal's answer (production: provider webhook, verified and
 * de-duplicated via inbox_events, or a status request after a timeout).
 * Compare-and-set on the status, so a repeated or late event is a no-op.
 */
export function handleTerminalResult(
  ctx: PayCtx, attemptId: string, result: { outcome: 'authorised' | 'declined'; reference?: string }, at = ctx.now,
): PayResult<TerminalAttempt> {
  const attempt = ctx.store.terminalAttempts.find((a) => a.tenantId === ctx.tenantId && a.id === attemptId);
  if (!attempt) return { ok: false, status: 404, error: 'attempt_not_found' };
  if (!isLive(attempt)) return { ok: true, value: attempt };
  if (result.outcome === 'declined') {
    Object.assign(attempt, { status: 'declined', completedAt: at });
    return { ok: true, value: attempt };
  }
  const booking = ctx.store.booking(ctx.tenantId, attempt.bookingId);
  const plan = booking && planCheckout(ctx, booking, attempt.pending);
  if (!booking || !plan || !plan.ok) {
    // Money was taken but the sale can no longer be completed: flag for manual handling/refund.
    Object.assign(attempt, { status: 'authorised', completedAt: at, reference: result.reference ?? null });
    enqueue(ctx, 'payments.orphan_terminal_payment', { attemptId });
    return { ok: true, value: attempt };
  }
  const idx = plan.value.kept.findIndex((p) => PAYMENT_METHODS[p.method].channel === 'terminal');
  const ref = result.reference ?? `trm_${attempt.id.slice(-12)}`;
  const sale = commitSale(ctx, booking, plan.value, attempt.pending.tip, { [idx]: ref }, at);
  Object.assign(attempt, { status: 'authorised', completedAt: at, reference: ref, saleId: sale.id });
  return { ok: true, value: attempt };
}

export function cancelTerminalAttempt(ctx: PayCtx, attemptId: string): PayResult<TerminalAttempt> {
  const attempt = ctx.store.terminalAttempts.find((a) => a.tenantId === ctx.tenantId && a.id === attemptId);
  if (!attempt) return { ok: false, status: 404, error: 'attempt_not_found' };
  // Production: provider.cancelTerminalPayment(); if the terminal already took the money, its result wins.
  if (attempt.status === 'sent_to_terminal') Object.assign(attempt, { status: 'cancelled', completedAt: ctx.now });
  return { ok: true, value: attempt };
}

export function terminalsWithState(ctx: PayCtx) {
  return ctx.store.terminals.filter((t) => t.tenantId === ctx.tenantId).map((t) => {
    const a = ctx.store.terminalAttempts.find((x) => x.tenantId === ctx.tenantId && x.terminalId === t.id && isLive(x));
    return { id: t.id, name: t.name, provider: t.provider, current: a ? toAttemptDto(ctx, a) : null };
  });
}

export function attempt(ctx: PayCtx, id: string) {
  return ctx.store.terminalAttempts.find((a) => a.tenantId === ctx.tenantId && a.id === id) ?? null;
}

export function toAttemptDto(ctx: PayCtx, a: TerminalAttempt) {
  const b = ctx.store.booking(ctx.tenantId, a.bookingId);
  const customer = b ? ctx.store.customer(ctx.tenantId, b.customerId)?.name ?? null : null;
  return {
    id: a.id, terminalId: a.terminalId, bookingId: a.bookingId, method: a.method, methodName: PAYMENT_METHODS[a.method].name,
    amount: a.amount, status: a.status, reference: a.reference, saleId: a.saleId, customer,
    createdAt: new Date(a.createdAt).toISOString(),
  };
}

/**
 * Payout from a provider, or cash taken to the bank: everything not yet settled
 * for that method moves from its holding account to Bank, minus the fee.
 * Production: driven by the provider's settlement report (nightly workflow).
 */
export function settle(ctx: PayCtx, method: PaymentMethod, at = ctx.now): PayResult<Settlement> {
  if (PAYMENT_METHODS[method].account === 'bank') return { ok: false, status: 422, error: 'nothing_to_settle' };
  const open = ctx.store.payments.filter(
    (p) => p.tenantId === ctx.tenantId && p.method === method && p.settlementId === null && p.at <= at,
  );
  if (!open.length) return { ok: false, status: 422, error: 'nothing_to_settle' };
  const gross = sumMoney(open.map((p) => p.amount));
  const fee = money(Math.round((gross.amount * (DEMO_FEE_BP[method] ?? 0)) / 10_000));
  const s: Settlement = { tenantId: ctx.tenantId, id: uuidv7(at), method, gross, fee, paymentIds: open.map((p) => p.id), at };
  const text = method === 'cash' ? 'Kontanter indsat i bank' : `Udbetaling fra ${PAYMENT_METHODS[method].name}`;
  ctx.store.settlements.push(s);
  for (const p of open) p.settlementId = s.id;
  post(ctx, postSettlement({ method, gross, fee, text }), { type: 'settlement', id: s.id }, null, at);
  return { ok: true, value: s };
}

const short = (id: string) => id.slice(-6);

/** Everything the "Kasse og bogføring" page shows for one day. */
export function dayReport(ctx: PayCtx, from: number, to: number) {
  const mine = <T extends { tenantId: string; at: number }>(xs: T[]) => xs.filter((x) => x.tenantId === ctx.tenantId);
  const inDay = <T extends { at: number }>(x: T) => x.at >= from && x.at < to;
  const entries = mine(ctx.store.journal);
  const payments = mine(ctx.store.payments);
  const byMethod = (Object.keys(PAYMENT_METHODS) as PaymentMethod[]).map((method) => {
    const day = payments.filter((p) => p.method === method && inDay(p));
    return {
      method, name: PAYMENT_METHODS[method].name, channel: PAYMENT_METHODS[method].channel,
      account: PAYMENT_METHODS[method].account,
      count: day.length,
      amount: money(day.reduce((a, p) => a + p.amount.amount, 0)),
      unsettled: money(payments.filter((p) => p.method === method && p.settlementId === null && p.at < to)
        .reduce((a, p) => a + p.amount.amount, 0)),
    };
  });
  const sales = mine(ctx.store.sales).filter(inDay);
  const bal = balances(entries.filter((e) => e.at < to));
  return {
    sales: sales.map((x) => toSaleDto(ctx, x)),
    totals: {
      sales: money(sales.reduce((a, s) => a + s.total.amount, 0)),
      tips: money(sales.reduce((a, s) => a + s.tip.amount, 0)),
      vat: money(entries.filter(inDay).flatMap((e) => e.lines).filter((l) => l.account === 'output_vat')
        .reduce((a, l) => a + l.credit - l.debit, 0)),
    },
    byMethod,
    accounts: (Object.keys(ACCOUNTS) as AccountCode[]).map((code) => ({
      code, name: ACCOUNTS[code].name, kind: ACCOUNTS[code].kind, holding: ACCOUNTS[code].holding,
      balance: money(ACCOUNTS[code].kind === 'asset' || ACCOUNTS[code].kind === 'expense' ? bal[code] : -bal[code]),
    })),
    journal: entries.filter(inDay).sort((a, b) => b.number - a.number).map((e) => ({
      id: e.id, number: e.number, at: new Date(e.at).toISOString(), kind: e.kind, text: e.text, bookingId: e.bookingId,
      lines: e.lines.map((l) => ({ account: l.account, accountName: ACCOUNTS[l.account].name, debit: money(l.debit), credit: money(l.credit) })),
    })),
  };
}

export function toSaleDto(ctx: PayCtx, s: Sale) {
  return {
    id: s.id, number: s.number, at: new Date(s.at).toISOString(), bookingId: s.bookingId,
    customer: s.customerId ? ctx.store.customer(ctx.tenantId, s.customerId)?.name ?? null : null,
    total: s.total, tip: s.tip, appliedPrepayment: s.appliedPrepayment, change: s.change,
    lines: s.lines.map((l) => ({ name: l.name, gross: l.gross })),
    payments: ctx.store.payments.filter((p) => p.tenantId === ctx.tenantId && p.saleId === s.id)
      .map((p) => ({ method: p.method, amount: p.amount, at: new Date(p.at).toISOString() })),
  };
}
