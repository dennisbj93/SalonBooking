import { zValidator } from '@hono/zod-validator';
import { AvailabilityQuery, PublicConfirmRequest, PublicHoldRequest, type PublicSalonDto } from '@lightbook/contracts';
import { Hono } from 'hono';
import type { AppEnv } from '../../env';
import { idempotency } from '../../middleware/idempotency';
import { publicTenant } from '../../middleware/context';
import * as booking from '../booking/service';

/**
 * Public online booking API. No session; tenant is resolved from the salon's
 * address. Production adds Turnstile, rate limiting per IP/phone and SMS budget.
 */
export const publicRoutes = new Hono<AppEnv>();
publicRoutes.use('/salons/:slug/*', publicTenant);
publicRoutes.use('/salons/:slug', publicTenant);

const ctxOf = (c: { get: <K extends 'store' | 'publicTenantId'>(k: K) => AppEnv['Variables'][K] }): booking.Ctx => ({
  store: c.get('store'), tenantId: c.get('publicTenantId'), now: Date.now(), actor: 'online',
});
/**
 * Online, a client picks one main service and then only the add-ons the salon offers for it.
 * Returns false for any other combination (the admin calendar may combine freely).
 */
function isOfferedOnline(ctx: booking.Ctx, ids: string[]): boolean {
  const services = ctx.store.servicesOf(ctx.tenantId);
  return ids.some((mainId) => {
    const main = services.find((s) => s.id === mainId);
    return !!main && !main.addOnOnly && ids.every((id) => id === mainId || main.addOnIds.includes(id));
  });
}

const tenantScope = idempotency((c) => `public:${c.get('publicTenantId')}`);

publicRoutes.get('/salons/:slug', (c) => {
  const ctx = ctxOf(c);
  const tenant = ctx.store.tenant(ctx.tenantId)!;
  const location = booking.primaryLocation(ctx);
  const services = ctx.store.servicesOf(ctx.tenantId).filter((s) => s.onlineBookable);
  const body: PublicSalonDto = {
    name: tenant.name,
    tagline: tenant.tagline,
    logoUrl: tenant.logoUrl,
    location: { id: location.id, name: location.name, address: location.address, timeZone: location.timeZone, slotStepMinutes: location.slotStepMinutes },
    categories: ctx.store.categoriesOf(ctx.tenantId).map(({ id, name, sortOrder }) => ({ id, name, sortOrder })),
    services: services.map(booking.toServiceDto),
    staff: ctx.store.staffOf(ctx.tenantId).map(booking.toStaffDto),
  };
  return c.json(body);
});

publicRoutes.get('/salons/:slug/availability', zValidator('query', AvailabilityQuery), (c) => {
  const q = c.req.valid('query');
  if (!isOfferedOnline(ctxOf(c), q.serviceIds)) return c.json({ error: 'combination_not_offered' }, 422);
  const res = booking.availability(ctxOf(c), { ...q, channel: 'online' });
  if (!res.ok) return c.json({ error: res.error }, res.status);
  return c.json({ slots: res.value });
});

publicRoutes.post('/salons/:slug/holds', tenantScope, zValidator('json', PublicHoldRequest), (c) => {
  const body = c.req.valid('json');
  const ctx = ctxOf(c);
  if (!isOfferedOnline(ctx, body.serviceIds)) return c.json({ error: 'combination_not_offered' }, 422);
  const start = Date.parse(body.start);
  let staffId = body.staffId;
  if (!staffId) {
    // "Første ledige": let the engine pick the best staff member for that exact time.
    const date = new Intl.DateTimeFormat('en-CA', { timeZone: booking.primaryLocation(ctx).timeZone }).format(start);
    const res = booking.availability(ctx, { serviceIds: body.serviceIds, date, channel: 'online' });
    staffId = res.ok ? res.value.find((s) => Date.parse(s.start) === start)?.staffId : undefined;
    if (!staffId) return c.json({ error: 'slot_taken' }, 409);
  }
  const res = booking.createBooking(ctx, { serviceIds: body.serviceIds, staffId, start, channel: 'online', asHold: true });
  if (!res.ok) {
    const { ok: _ok, status, ...rest } = res;
    return c.json(rest, status);
  }
  const b = res.value;
  return c.json(
    {
      holdId: b.id, staffId: b.staffId, start: new Date(b.start).toISOString(), end: new Date(b.end).toISOString(),
      expiresAt: new Date(b.holdExpiresAt!).toISOString(), prepayment: b.prepaymentRequired, total: b.price,
    },
    201,
  );
});

publicRoutes.post('/salons/:slug/bookings', tenantScope, zValidator('json', PublicConfirmRequest), (c) => {
  const body = c.req.valid('json');
  const ctx = ctxOf(c);
  const res = booking.confirmHold(ctx, body.holdId, {
    customer: body.customer, note: body.note, marketingConsent: body.marketingConsent, payment: body.payment, payFull: body.payFull,
  });
  if (!res.ok) {
    const { ok: _ok, status, ...rest } = res;
    return c.json(rest, status);
  }
  const b = res.value;
  return c.json({ id: b.id, start: new Date(b.start).toISOString(), end: new Date(b.end).toISOString(), staffId: b.staffId, serviceIds: b.serviceIds, paid: b.prepaymentPaid }, 201);
});
