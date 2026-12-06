import { zValidator } from '@hono/zod-validator';
import { CheckoutRequest, CreditRequest, InvoiceQuery, isoDate, LocationFilter, NoShowRequest, SettleRequest, TerminalEventRequest } from '@lightbook/contracts';
import { addDays, money, startOfLocalDay } from '@lightbook/domain';
import { Hono } from 'hono';
import { z } from 'zod';
import type { AppEnv } from '../../env';
import { idempotency } from '../../middleware/idempotency';
import { primaryLocation, resolveLocation } from '../booking/service';
import * as pay from './service';

/** Kasse (checkout), terminals and bookkeeping. Tenant always comes from the session. */
export const paymentRoutes = new Hono<AppEnv>();

const ctxOf = (c: { get: <K extends 'store' | 'session'>(k: K) => AppEnv['Variables'][K] }): pay.PayCtx => {
  const session = c.get('session');
  return { store: c.get('store'), tenantId: session.tenantId, now: Date.now(), actor: `user:${session.userId}` };
};
const tenantScope = idempotency((c) => c.get('session').tenantId);
const fail = (r: { status: 404 | 409 | 422; error: string; detail?: string }) => [{ error: r.error, detail: r.detail }, r.status] as const;

paymentRoutes.post('/bookings/:id/checkout', tenantScope, zValidator('json', CheckoutRequest), (c) => {
  const ctx = ctxOf(c);
  const booking = ctx.store.booking(ctx.tenantId, c.req.param('id'));
  if (!booking) return c.json({ error: 'booking_not_found' }, 404);
  const body = c.req.valid('json');
  const res = pay.checkoutBooking(ctx, booking, {
    payments: body.payments.map((p) => ({ method: p.method, amount: money(p.amount) })),
    terminalId: body.terminalId, phone: body.phone,
  });
  if (!res.ok) return c.json(...fail(res));
  return res.value.kind === 'completed'
    ? c.json({ kind: 'completed', sale: pay.toSaleDto(ctx, res.value.sale) }, 201)
    : c.json({ kind: 'awaiting_terminal', attempt: pay.toAttemptDto(ctx, res.value.attempt) }, 202);
});

/** Optional ?locationId= filter; validated against the session's tenant. Returns undefined when unknown. */
function locationFilter(ctx: pay.PayCtx, id: string | undefined): string | null | undefined {
  if (!id) return null;
  return resolveLocation(ctx, id)?.id;
}

paymentRoutes.get('/terminals', zValidator('query', LocationFilter), (c) => {
  const ctx = ctxOf(c);
  const loc = locationFilter(ctx, c.req.valid('query').locationId);
  if (loc === undefined) return c.json({ error: 'location_not_found' }, 404);
  return c.json({ terminals: pay.terminalsWithState(ctx, loc), appRequests: pay.liveAppRequests(ctx, loc) });
});

paymentRoutes.get('/terminal-attempts/:id', (c) => {
  const ctx = ctxOf(c);
  const a = pay.attempt(ctx, c.req.param('id'));
  if (!a) return c.json({ error: 'attempt_not_found' }, 404);
  return c.json(pay.toAttemptDto(ctx, a));
});

paymentRoutes.post('/terminal-attempts/:id/cancel', tenantScope, (c) => {
  const ctx = ctxOf(c);
  const res = pay.cancelTerminalAttempt(ctx, c.req.param('id'));
  if (!res.ok) return c.json(...fail(res));
  return c.json(pay.toAttemptDto(ctx, res.value));
});

/**
 * DRAFT ONLY: the test terminal's "customer tapped card / was declined".
 * Production: the provider's webhook (signature verified, de-duplicated in
 * inbox_events) calls the same handleTerminalResult().
 */
paymentRoutes.post('/terminal-attempts/:id/test-event', zValidator('json', TerminalEventRequest), (c) => {
  const ctx = ctxOf(c);
  const res = pay.handleTerminalResult(ctx, c.req.param('id'), { outcome: c.req.valid('json').outcome });
  if (!res.ok) return c.json(...fail(res));
  return c.json(pay.toAttemptDto(ctx, res.value));
});

paymentRoutes.get('/accounting/day', zValidator('query', z.object({ date: isoDate, locationId: z.string().optional() })), (c) => {
  const ctx = ctxOf(c);
  const { date, locationId } = c.req.valid('query');
  const loc = locationFilter(ctx, locationId);
  if (loc === undefined) return c.json({ error: 'location_not_found' }, 404);
  const tz = primaryLocation(ctx).timeZone;
  return c.json({ date, ...pay.dayReport(ctx, startOfLocalDay(date, tz), startOfLocalDay(addDays(date, 1), tz), loc) });
});

/** DRAFT ONLY: simulates a payout from the provider (production: nightly settlement workflow). */
paymentRoutes.post('/accounting/settlements', tenantScope, zValidator('json', SettleRequest), (c) => {
  const ctx = ctxOf(c);
  const body = c.req.valid('json');
  const location = resolveLocation(ctx, body.locationId);
  if (!location) return c.json({ error: 'location_not_found' }, 404);
  const res = pay.settle(ctx, body.method, location.id);
  if (!res.ok) return c.json(...fail(res));
  return c.json({ id: res.value.id, gross: res.value.gross, fee: res.value.fee }, 201);
});

paymentRoutes.post('/sales/:id/credit', tenantScope, zValidator('json', CreditRequest), (c) => {
  const ctx = ctxOf(c);
  const body = c.req.valid('json');
  const res = pay.creditSale(ctx, c.req.param('id'), {
    lines: body.lines, refunds: body.refunds?.map((r) => ({ method: r.method, amount: money(r.amount) })),
  });
  if (!res.ok) return c.json(...fail(res));
  return c.json(pay.toSaleDto(ctx, res.value), 201);
});

paymentRoutes.post('/bookings/:id/no-show', tenantScope, zValidator('json', NoShowRequest), (c) => {
  const ctx = ctxOf(c);
  const booking = ctx.store.booking(ctx.tenantId, c.req.param('id'));
  if (!booking) return c.json({ error: 'booking_not_found' }, 404);
  const res = pay.markNoShow(ctx, booking, c.req.valid('json'));
  if (!res.ok) return c.json(...fail(res));
  return c.json({ fee: res.value ? pay.toSaleDto(ctx, res.value) : null });
});

paymentRoutes.get('/invoices', zValidator('query', InvoiceQuery), (c) => {
  const ctx = ctxOf(c);
  const q = c.req.valid('query');
  const tz = primaryLocation(ctx).timeZone;
  return c.json({
    invoices: pay.listInvoices(ctx, {
      from: startOfLocalDay(q.from, tz), to: startOfLocalDay(addDays(q.to, 1), tz), text: q.q, kind: q.kind, locationId: q.locationId,
    }),
  });
});

paymentRoutes.get('/invoices/:id', (c) => {
  const inv = pay.invoice(ctxOf(c), c.req.param('id'));
  if (!inv) return c.json({ error: 'invoice_not_found' }, 404);
  return c.json(inv);
});
