import {
  ACCOUNTS, balances, isIntegrated, money, normalizeDanishPhone, vatFromGross, PAYMENT_METHODS, postCreditNote, postPrepayment, postPrepaymentRefund, postSale, postSettlement, sum as sumMoney,
  type AccountCode, type JournalDraft, type Money, type PaymentMethod,
} from '@lightbook/domain';
import { uuidv7 } from '../../lib/ids';
import type { MemoryStore } from '../../store/memory';
import type { Booking, JournalEntry, Payment, Sale, SaleLine, Settlement, TerminalAttempt } from '../../store/types';
import { chargeTestCard, refundTest } from './test-provider';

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
function post(
  ctx: PayCtx, draft: JournalDraft, source: JournalEntry['source'], bookingId: string | null, locationId: string, at = ctx.now,
): JournalEntry {
  const number = ctx.store.journal.filter((e) => e.tenantId === ctx.tenantId).length + 1;
  // One number series per company (bookkeeping law); the location is a department dimension on each entry.
  const entry: JournalEntry = { tenantId: ctx.tenantId, id: uuidv7(at), number, at, ...draft, source, bookingId, locationId };
  ctx.store.journal.push(entry);
  // The accounting worker exports entries (as a daily voucher) to e-conomic/Dinero/Billy – docs/07.
  enqueue(ctx, 'accounting.journal_entry_posted', { entryId: entry.id, number });
  return entry;
}

function enqueue(ctx: PayCtx, topic: string, payload: unknown) {
  ctx.store.outbox.push({ tenantId: ctx.tenantId, id: uuidv7(ctx.now), topic, payload, createdAt: ctx.now });
}

/** Online prepayment/deposit for a booking: payment + journal (Dr clearing / Cr customer prepayments). */
export function recordOnlinePrepayment(ctx: PayCtx, booking: Booking, at = ctx.now, amount = booking.prepaymentRequired): PayResult<Payment> {
  const result = chargeTestCard(amount, booking.id);
  if (result.status !== 'authorised') return { ok: false, status: 422, error: 'payment_refused' };
  const payment: Payment = {
    tenantId: ctx.tenantId, id: uuidv7(at), kind: 'payment', refundOf: null, method: 'online_card', amount: result.amount, status: 'captured',
    locationId: booking.locationId, bookingId: booking.id, saleId: null, providerRef: result.reference, settlementId: null, at,
  };
  ctx.store.payments.push(payment);
  post(ctx, postPrepayment({ method: 'online_card', amount: payment.amount, text: `Forudbetaling online, booking ${short(booking.id)}` }),
    { type: 'payment', id: payment.id }, booking.id, booking.locationId, at);
  return { ok: true, value: payment };
}

export interface CheckoutInput {
  payments: Array<{ method: PaymentMethod; amount: Money }>;
  /** Required when a payment uses the card terminal. */
  terminalId?: string | undefined;
  /** Required for MobilePay: the customer's mobile number the request is sent to. */
  phone?: string | undefined;
}

export type CheckoutOutcome =
  | { kind: 'completed'; sale: Sale }
  | { kind: 'awaiting_terminal'; attempt: TerminalAttempt };

interface CheckoutPlan {
  lines: SaleLine[]; total: Money; applied: Money; change: number;
  kept: Array<{ method: PaymentMethod; amount: Money }>;
}

/** Validates a checkout and works out change. Writes nothing. */
function planCheckout(ctx: PayCtx, booking: Booking, input: { payments: CheckoutInput['payments'] }): PayResult<CheckoutPlan> {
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
  const due = total.amount - applied.amount;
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
  ctx: PayCtx, booking: Booking, plan: CheckoutPlan, refs: Partial<Record<number, string>>, at: number,
): Sale {
  const number = ctx.store.sales.filter((s) => s.tenantId === ctx.tenantId).length + 1;
  const sale: Sale = {
    tenantId: ctx.tenantId, id: uuidv7(at), number, locationId: booking.locationId, bookingId: booking.id, customerId: booking.customerId,
    lines: plan.lines, total: plan.total, appliedPrepayment: plan.applied, change: money(plan.change), at, actor: ctx.actor,
    kind: 'sale', creditOf: null, creditsLines: [],
  };
  const draft = postSale({ lines: plan.lines, appliedPrepayment: plan.applied, payments: plan.kept, text: `Salg nr. ${number}` });
  ctx.store.sales.push(sale);
  // The deposit taken online is now consumed by this sale.
  for (const p of openDeposits(ctx, booking.id)) p.saleId = sale.id;
  plan.kept.forEach((p, i) => {
    ctx.store.payments.push({
      tenantId: ctx.tenantId, id: uuidv7(at), kind: 'payment', refundOf: null, method: p.method, amount: p.amount, status: 'captured',
      locationId: booking.locationId, bookingId: booking.id, saleId: sale.id, providerRef: refs[i] ?? null,
      // Bank transfers land directly in the bank account: nothing to settle.
      settlementId: PAYMENT_METHODS[p.method].account === 'bank' ? 'direct' : null, at,
    });
  });
  post(ctx, draft, { type: 'sale', id: sale.id }, booking.id, booking.locationId, at);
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
  const integrated = plan.value.kept.filter((p) => isIntegrated(p.method));
  if (integrated.length === 0) return { ok: true, value: { kind: 'completed', sale: commitSale(ctx, booking, plan.value, {}, at) } };
  if (integrated.length > 1) return { ok: false, status: 422, error: 'one_terminal_payment_per_checkout' };
  const pay = integrated[0]!;
  const viaApp = PAYMENT_METHODS[pay.method].channel === 'app';

  // Only a terminal at the booking's own location can take the payment.
  const terminal = viaApp ? null : ctx.store.terminals.find(
    (t) => t.tenantId === ctx.tenantId && t.id === input.terminalId && t.locationId === booking.locationId,
  );
  if (!viaApp && !terminal) return { ok: false, status: 422, error: 'terminal_required' };
  const phone = viaApp ? normalizeDanishPhone(input.phone ?? '') : null;
  if (viaApp && !phone) return { ok: false, status: 422, error: 'phone_required' };
  const live = ctx.store.terminalAttempts.filter((a) => a.tenantId === ctx.tenantId && isLive(a));
  // One active transaction per physical terminal (production: PaymentTerminal Durable Object)
  // and per booking (production: partial unique index).
  if (live.some((a) => a.bookingId === booking.id)) return { ok: false, status: 409, error: 'payment_in_progress' };
  if (terminal && live.some((a) => a.terminalId === terminal.id)) return { ok: false, status: 409, error: 'terminal_busy' };

  const attempt: TerminalAttempt = {
    tenantId: ctx.tenantId, id: uuidv7(at), terminalId: terminal?.id ?? null, phone, bookingId: booking.id, method: pay.method, amount: pay.amount,
    status: 'sent_to_terminal', reference: null, createdAt: at, completedAt: null, saleId: null,
    pending: { payments: input.payments },
  };
  ctx.store.terminalAttempts.push(attempt);
  // Production: provider.startTerminalPayment() → Adyen Terminal API / Nexi Connect@Cloud,
  // or Vipps MobilePay ePayment with the customer's phone number (push to the app).
  enqueue(ctx, viaApp ? 'payments.app_request_sent' : 'payments.terminal_request_sent', { attemptId: attempt.id });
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
  const idx = plan.value.kept.findIndex((p) => isIntegrated(p.method));
  const ref = result.reference ?? `${attempt.phone ? 'mp' : 'trm'}_${attempt.id.slice(-12)}`;
  const sale = commitSale(ctx, booking, plan.value, { [idx]: ref }, at);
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

/** Live MobilePay requests waiting for the customer to approve in the app. */
export function liveAppRequests(ctx: PayCtx, locationId: string | null = null) {
  return ctx.store.terminalAttempts
    .filter((a) => a.tenantId === ctx.tenantId && a.phone && isLive(a))
    .filter((a) => !locationId || ctx.store.booking(ctx.tenantId, a.bookingId)?.locationId === locationId)
    .map((a) => toAttemptDto(ctx, a));
}

/** Terminals at a location (null = all), each with its live transaction. */
export function terminalsWithState(ctx: PayCtx, locationId: string | null = null) {
  return ctx.store.terminals.filter((t) => t.tenantId === ctx.tenantId && (!locationId || t.locationId === locationId)).map((t) => {
    const a = ctx.store.terminalAttempts.find((x) => x.tenantId === ctx.tenantId && x.terminalId === t.id && isLive(x));
    return { id: t.id, locationId: t.locationId, name: t.name, provider: t.provider, current: a ? toAttemptDto(ctx, a) : null };
  });
}

export function attempt(ctx: PayCtx, id: string) {
  return ctx.store.terminalAttempts.find((a) => a.tenantId === ctx.tenantId && a.id === id) ?? null;
}

export function toAttemptDto(ctx: PayCtx, a: TerminalAttempt) {
  const b = ctx.store.booking(ctx.tenantId, a.bookingId);
  const customer = b ? ctx.store.customer(ctx.tenantId, b.customerId)?.name ?? null : null;
  return {
    id: a.id, terminalId: a.terminalId, phone: a.phone, bookingId: a.bookingId, method: a.method, methodName: PAYMENT_METHODS[a.method].name,
    amount: a.amount, status: a.status, reference: a.reference, saleId: a.saleId, customer,
    createdAt: new Date(a.createdAt).toISOString(),
  };
}

/**
 * Payout from a provider, or cash taken to the bank: everything not yet settled
 * for that method moves from its holding account to Bank, minus the fee.
 * Production: driven by the provider's settlement report (nightly workflow).
 */
export function settle(ctx: PayCtx, method: PaymentMethod, locationId: string, at = ctx.now): PayResult<Settlement> {
  if (PAYMENT_METHODS[method].account === 'bank') return { ok: false, status: 422, error: 'nothing_to_settle' };
  // Per location: each shop has its own till, and providers pay out per store (Adyen store / merchant id).
  const open = ctx.store.payments.filter(
    (p) => p.tenantId === ctx.tenantId && p.locationId === locationId && p.method === method && p.settlementId === null && p.at <= at,
  );
  const gross = money(open.reduce((a, p) => a + signed(p), 0));
  if (!open.length || gross.amount <= 0) return { ok: false, status: 422, error: 'nothing_to_settle' };
  const fee = money(Math.round((gross.amount * (DEMO_FEE_BP[method] ?? 0)) / 10_000));
  const s: Settlement = { tenantId: ctx.tenantId, id: uuidv7(at), locationId, method, gross, fee, paymentIds: open.map((p) => p.id), at };
  const text = method === 'cash' ? 'Kontanter indsat i bank' : `Udbetaling fra ${PAYMENT_METHODS[method].name}`;
  ctx.store.settlements.push(s);
  for (const p of open) p.settlementId = s.id;
  post(ctx, postSettlement({ method, gross, fee, text }), { type: 'settlement', id: s.id }, null, locationId, at);
  return { ok: true, value: s };
}

const short = (id: string) => id.slice(-6);
/** Payments add to a holding account, refunds take from it. */
export const signed = (p: Payment) => (p.kind === 'refund' ? -p.amount.amount : p.amount.amount);
const mineOf = <T extends { tenantId: string }>(ctx: PayCtx, xs: T[]) => xs.filter((x) => x.tenantId === ctx.tenantId);

/** What is left to refund per method on a sale (incl. the online deposit it consumed). */
function refundable(ctx: PayCtx, sale: Sale): Map<PaymentMethod, number> {
  const out = new Map<PaymentMethod, number>();
  const credits = mineOf(ctx, ctx.store.sales).filter((x) => x.creditOf === sale.id).map((x) => x.id);
  for (const p of mineOf(ctx, ctx.store.payments)) {
    if (p.saleId === sale.id && p.kind === 'payment') out.set(p.method, (out.get(p.method) ?? 0) + p.amount.amount);
    if (p.kind === 'refund' && p.saleId && credits.includes(p.saleId)) out.set(p.method, (out.get(p.method) ?? 0) - p.amount.amount);
  }
  return out;
}

/** Positions of the original sale's lines that are already credited. */
export function creditedLines(ctx: PayCtx, sale: Sale): number[] {
  return mineOf(ctx, ctx.store.sales).filter((x) => x.creditOf === sale.id).flatMap((x) => x.creditsLines);
}

/**
 * Credits (part of) a sale: a credit note with its own receipt number that
 * refers to the original, refunds, and a journal entry reversing revenue/VAT.
 * By default the money goes back the way it came (card to card, MobilePay to
 * MobilePay, cash from the till); staff may choose cash instead. Integrated
 * methods are refunded through the provider with a reference to the original
 * payment (production: result confirmed by the provider's REFUND webhook).
 */
export function creditSale(
  ctx: PayCtx, saleId: string, input: { lines: number[]; refunds?: Array<{ method: PaymentMethod; amount: Money }> | undefined }, at = ctx.now,
): PayResult<Sale> {
  const sale = mineOf(ctx, ctx.store.sales).find((x) => x.id === saleId);
  if (!sale || sale.kind !== 'sale') return { ok: false, status: 404, error: 'sale_not_found' };
  const already = creditedLines(ctx, sale);
  const positions = [...new Set(input.lines)].sort((a, b) => a - b);
  if (!positions.length || positions.some((i) => i < 0 || i >= sale.lines.length)) return { ok: false, status: 422, error: 'invalid_lines' };
  if (positions.some((i) => already.includes(i))) return { ok: false, status: 409, error: 'already_credited' };
  const lines = positions.map((i) => sale.lines[i]!);
  const amount = lines.reduce((a, l) => a + l.gross.amount, 0);

  const left = refundable(ctx, sale);
  let refunds = input.refunds?.filter((r) => r.amount.amount > 0);
  if (!refunds) {
    // Back the way it came: integrated methods first (largest), then the rest.
    refunds = [];
    let rest = amount;
    const order = [...left.entries()].filter(([, v]) => v > 0)
      .sort((a, b) => Number(PAYMENT_METHODS[b[0]].channel !== 'manual') - Number(PAYMENT_METHODS[a[0]].channel !== 'manual') || b[1] - a[1]);
    for (const [method, available] of order) {
      if (rest === 0) break;
      const take = Math.min(rest, available);
      refunds.push({ method, amount: money(take) });
      rest -= take;
    }
    if (rest > 0) refunds.push({ method: 'cash', amount: money(rest) });
  }
  if (refunds.reduce((a, r) => a + r.amount.amount, 0) !== amount) return { ok: false, status: 422, error: 'refund_mismatch' };
  for (const r of refunds) {
    // Cash can always be paid out of the till; other methods only up to what was paid with them.
    if (r.method !== 'cash' && r.amount.amount > (left.get(r.method) ?? 0)) {
      return { ok: false, status: 422, error: 'refund_exceeds_payment', detail: r.method };
    }
  }
  const refs: Array<string | null> = [];
  for (const r of refunds) {
    if (PAYMENT_METHODS[r.method].channel === 'manual') { refs.push(null); continue; }
    const original = mineOf(ctx, ctx.store.payments).find((p) => p.saleId === sale.id && p.method === r.method && p.kind === 'payment');
    const res = refundTest(r.method, r.amount, original?.providerRef ?? sale.id);
    if (res.status !== 'authorised') return { ok: false, status: 422, error: 'refund_refused', detail: r.method };
    refs.push(res.reference);
  }

  const number = mineOf(ctx, ctx.store.sales).length + 1;
  const credit: Sale = {
    tenantId: ctx.tenantId, id: uuidv7(at), number, locationId: sale.locationId, bookingId: sale.bookingId, customerId: sale.customerId,
    lines, total: money(amount), appliedPrepayment: money(0), change: money(0), at, actor: ctx.actor,
    kind: 'credit_note', creditOf: sale.id, creditsLines: positions,
  };
  const draft = postCreditNote({ lines, refunds, text: `Kreditnota nr. ${number} til salg nr. ${sale.number}` });
  ctx.store.sales.push(credit);
  refunds.forEach((r, i) => {
    const original = mineOf(ctx, ctx.store.payments).find((p) => p.saleId === sale.id && p.method === r.method && p.kind === 'payment');
    ctx.store.payments.push({
      tenantId: ctx.tenantId, id: uuidv7(at), kind: 'refund', refundOf: original?.id ?? null, method: r.method, amount: r.amount,
      status: 'captured', locationId: sale.locationId, bookingId: sale.bookingId, saleId: credit.id, providerRef: refs[i] ?? null,
      settlementId: PAYMENT_METHODS[r.method].account === 'bank' ? 'direct' : null, at,
    });
  });
  post(ctx, draft, { type: 'sale', id: credit.id }, sale.bookingId, sale.locationId, at);
  enqueue(ctx, 'receipts.send', { saleId: credit.id });
  enqueue(ctx, 'payroll.commission_reversed', { saleId: sale.id, creditNoteId: credit.id });
  return { ok: true, value: credit };
}

/**
 * The customer did not show up. A paid deposit is either kept as a no-show fee
 * (it becomes a sale: liability → revenue + VAT) or refunded.
 */
export function markNoShow(ctx: PayCtx, booking: Booking, input: { keepDeposit: boolean }, at = ctx.now): PayResult<Sale | null> {
  if (!['booked', 'arrived'].includes(booking.status)) return { ok: false, status: 409, error: 'booking_not_open', detail: booking.status };
  const deposits = openDeposits(ctx, booking.id);
  const deposit = deposits.reduce((a, p) => a + p.amount.amount, 0);
  let fee: Sale | null = null;
  if (deposit > 0 && input.keepDeposit) {
    const number = mineOf(ctx, ctx.store.sales).length + 1;
    const lines = [{ serviceId: null, name: 'Udeblivelsesgebyr (depositum)', gross: money(deposit), vatRateBp: 2500 }];
    fee = {
      tenantId: ctx.tenantId, id: uuidv7(at), number, locationId: booking.locationId, bookingId: booking.id, customerId: booking.customerId,
      lines, total: money(deposit), appliedPrepayment: money(deposit), change: money(0), at, actor: ctx.actor,
      kind: 'sale', creditOf: null, creditsLines: [],
    };
    ctx.store.sales.push(fee);
    for (const p of deposits) p.saleId = fee.id;
    post(ctx, postSale({ lines, appliedPrepayment: money(deposit), payments: [], text: `Salg nr. ${number}: udeblivelsesgebyr` }),
      { type: 'sale', id: fee.id }, booking.id, booking.locationId, at);
  } else if (deposit > 0) {
    const r = refundDeposits(ctx, booking, at);
    if (!r.ok) return r;
  }
  ctx.store.commitBooking({ ...booking, status: 'no_show', version: booking.version + 1 }, ctx.now);
  return { ok: true, value: fee };
}

/** Deposits paid for a booking that are neither used by a sale nor refunded. */
export function openDeposits(ctx: PayCtx, bookingId: string): Payment[] {
  const all = mineOf(ctx, ctx.store.payments);
  return all.filter((p) => p.bookingId === bookingId && p.kind === 'payment' && p.saleId === null && !all.some((r) => r.refundOf === p.id));
}

/** Pays back every open deposit on a booking to where it came from (cancellation, no-show without fee). */
export function refundDeposits(ctx: PayCtx, booking: Booking, at = ctx.now): PayResult<number> {
  let total = 0;
  {
    for (const p of openDeposits(ctx, booking.id)) {
      const res = refundTest(p.method, p.amount, p.providerRef ?? p.id);
      if (res.status !== 'authorised') return { ok: false, status: 422, error: 'refund_refused', detail: p.method };
      const refund: Payment = {
        tenantId: ctx.tenantId, id: uuidv7(at), kind: 'refund', refundOf: p.id, method: p.method, amount: p.amount, status: 'captured',
        locationId: booking.locationId, bookingId: booking.id, saleId: null, providerRef: res.reference, settlementId: null, at,
      };
      ctx.store.payments.push(refund);
      post(ctx, postPrepaymentRefund({ method: p.method, amount: p.amount, text: `Depositum refunderet, booking ${short(booking.id)}` }),
        { type: 'payment', id: refund.id }, booking.id, booking.locationId, at);
      total += p.amount.amount;
    }
  }
  return { ok: true, value: total };
}

/** Everything the "Kasse og bogføring" page shows for one day. */
export function dayReport(ctx: PayCtx, from: number, to: number, locationId: string | null = null) {
  const mine = <T extends { tenantId: string; at: number; locationId: string }>(xs: T[]) =>
    xs.filter((x) => x.tenantId === ctx.tenantId && (!locationId || x.locationId === locationId));
  const inDay = <T extends { at: number }>(x: T) => x.at >= from && x.at < to;
  const entries = mine(ctx.store.journal);
  const payments = mine(ctx.store.payments);
  const byMethod = (Object.keys(PAYMENT_METHODS) as PaymentMethod[]).map((method) => {
    const day = payments.filter((p) => p.method === method && inDay(p));
    return {
      method, name: PAYMENT_METHODS[method].name, channel: PAYMENT_METHODS[method].channel,
      account: PAYMENT_METHODS[method].account,
      count: day.filter((p) => p.kind === 'payment').length,
      amount: money(day.reduce((a, p) => a + signed(p), 0)),
      unsettled: money(payments.filter((p) => p.method === method && p.settlementId === null && p.at < to)
        .reduce((a, p) => a + signed(p), 0)),
    };
  });
  const sales = mine(ctx.store.sales).filter(inDay);
  const bal = balances(entries.filter((e) => e.at < to));
  return {
    locationId,
    sales: sales.map((x) => toSaleDto(ctx, x)),
    totals: {
      sales: money(sales.reduce((a, s) => a + (s.kind === 'credit_note' ? -s.total.amount : s.total.amount), 0)),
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
    id: s.id, number: s.number, at: new Date(s.at).toISOString(), locationId: s.locationId, bookingId: s.bookingId, kind: s.kind,
    creditOfNumber: s.creditOf ? ctx.store.sales.find((x) => x.id === s.creditOf)?.number ?? null : null,
    creditedLines: s.kind === 'sale' ? creditedLines(ctx, s) : [],
    customer: s.customerId ? ctx.store.customer(ctx.tenantId, s.customerId)?.name ?? null : null,
    total: s.total, appliedPrepayment: s.appliedPrepayment, change: s.change,
    lines: s.lines.map((l) => ({ name: l.name, gross: l.gross })),
    payments: ctx.store.payments.filter((p) => p.tenantId === ctx.tenantId && p.saleId === s.id)
      .map((p) => ({ method: p.method, kind: p.kind, amount: p.amount, at: new Date(p.at).toISOString() })),
  };
}

// ---------- Fakturaer (invoices and credit notes) ----------

function vatOf(lines: readonly SaleLine[]) {
  const byRate = new Map<number, number>();
  for (const l of lines) byRate.set(l.vatRateBp, (byRate.get(l.vatRateBp) ?? 0) + l.gross.amount);
  return [...byRate].map(([rateBp, gross]) => {
    const vat = vatFromGross(money(gross), rateBp).amount;
    return { rateBp, net: money(gross - vat), vat: money(vat) };
  });
}

function invoiceRow(ctx: PayCtx, s: Sale) {
  const booking = s.bookingId ? ctx.store.booking(ctx.tenantId, s.bookingId) : null;
  const staff = booking ? ctx.store.staffOf(ctx.tenantId).find((x) => x.id === booking.staffId)?.displayName ?? null : null;
  const credited = s.kind === 'sale' ? creditedLines(ctx, s) : [];
  const methods = [...new Set(mineOf(ctx, ctx.store.payments).filter((p) => p.saleId === s.id).map((p) => p.method))];
  return {
    id: s.id, number: s.number, kind: s.kind, at: new Date(s.at).toISOString(),
    locationId: s.locationId, location: ctx.store.location(ctx.tenantId, s.locationId)?.shortName ?? '',
    customer: s.customerId ? ctx.store.customer(ctx.tenantId, s.customerId)?.name ?? null : null,
    staff, total: s.total, vat: money(vatOf(s.lines).reduce((a, r) => a + r.vat.amount, 0)), methods,
    status: s.kind === 'credit_note' ? 'credit_note' as const
      : credited.length === 0 ? 'paid' as const : credited.length === s.lines.length ? 'credited' as const : 'partly_credited' as const,
    creditOfNumber: s.creditOf ? ctx.store.sales.find((x) => x.id === s.creditOf)?.number ?? null : null,
  };
}

export function listInvoices(
  ctx: PayCtx, q: { from: number; to: number; text?: string | undefined; kind: 'all' | 'sale' | 'credit_note'; locationId?: string | undefined },
) {
  const needle = q.text?.trim().toLowerCase();
  return mineOf(ctx, ctx.store.sales)
    .filter((s) => !q.locationId || s.locationId === q.locationId)
    .filter((s) => s.at >= q.from && s.at < q.to && (q.kind === 'all' || s.kind === q.kind))
    .map((s) => invoiceRow(ctx, s))
    .filter((r) => !needle || String(r.number) === needle.replace('#', '') || (r.customer ?? '').toLowerCase().includes(needle))
    .sort((a, b) => b.number - a.number);
}

export function invoice(ctx: PayCtx, id: string) {
  const s = mineOf(ctx, ctx.store.sales).find((x) => x.id === id);
  if (!s) return null;
  const tenant = ctx.store.tenant(ctx.tenantId)!;
  // The invoice shows the address of the location where the sale happened.
  const location = ctx.store.location(ctx.tenantId, s.locationId);
  const credited = s.kind === 'sale' ? creditedLines(ctx, s) : [];
  const customer = s.customerId ? ctx.store.customer(ctx.tenantId, s.customerId) : null;
  return {
    ...invoiceRow(ctx, s),
    seller: { name: location && location.name !== tenant.name ? `${tenant.name} · ${location.shortName}` : tenant.name, address: location?.address ?? '', cvr: tenant.cvr, email: tenant.email },
    customerPhone: customer?.phone ?? null,
    bookingId: s.bookingId,
    lines: s.lines.map((l, i) => {
      const vat = vatFromGross(l.gross, l.vatRateBp).amount;
      return { position: i, name: l.name, gross: l.gross, net: money(l.gross.amount - vat), vat: money(vat), vatRateBp: l.vatRateBp, credited: credited.includes(i) };
    }),
    vatByRate: vatOf(s.lines),
    appliedPrepayment: s.appliedPrepayment, change: s.change,
    payments: mineOf(ctx, ctx.store.payments).filter((p) => p.saleId === s.id).map((p) => ({
      method: p.method, methodName: PAYMENT_METHODS[p.method].name, kind: p.kind, amount: p.amount,
      at: new Date(p.at).toISOString(), reference: p.providerRef,
    })),
    creditNotes: mineOf(ctx, ctx.store.sales).filter((x) => x.creditOf === s.id)
      .map((x) => ({ id: x.id, number: x.number, total: x.total, at: new Date(x.at).toISOString() })),
    creditOfId: s.creditOf,
  };
}
