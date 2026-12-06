import { zValidator } from '@hono/zod-validator';
import { AvailabilityQuery, CreateBookingRequest, isoDate, MoveBookingRequest } from '@lightbook/contracts';
import { Hono } from 'hono';
import { z } from 'zod';
import type { AppEnv } from '../../env';
import { idempotency } from '../../middleware/idempotency';
import * as booking from './service';

/** Admin API for the calendar. Tenant always comes from the session. */
export const bookingRoutes = new Hono<AppEnv>();

const ctxOf = (c: { get: <K extends 'store' | 'session'>(k: K) => AppEnv['Variables'][K] }): booking.Ctx => {
  const session = c.get('session');
  return { store: c.get('store'), tenantId: session.tenantId, now: Date.now(), actor: `user:${session.userId}` };
};
const tenantScope = idempotency((c) => c.get('session').tenantId);

function fail(r: Extract<booking.Result<unknown>, { ok: false }>) {
  const { ok: _ok, status, ...body } = r;
  return [body, status] as const;
}

/** The signed-in salon's name and logo for the admin shell. */
bookingRoutes.get('/salon', (c) => {
  const ctx = ctxOf(c);
  const t = ctx.store.tenant(ctx.tenantId)!;
  return c.json({ name: t.name, logoUrl: t.logoUrl, markUrl: t.markUrl });
});

/** The salon's locations (afdelinger) for the location switcher. */
bookingRoutes.get('/locations', (c) => {
  const ctx = ctxOf(c);
  return c.json({ locations: ctx.store.locationsOf(ctx.tenantId).map(booking.toLocationDto) });
});

const locationNotFound = { error: 'location_not_found' } as const;

bookingRoutes.get('/calendar', zValidator('query', z.object({ date: isoDate, locationId: z.string().optional() })), (c) => {
  const ctx = ctxOf(c);
  const q = c.req.valid('query');
  const location = booking.resolveLocation(ctx, q.locationId);
  if (!location) return c.json(locationNotFound, 404);
  return c.json(booking.calendarDay(ctx, location, q.date));
});

bookingRoutes.get('/availability', zValidator('query', AvailabilityQuery), (c) => {
  const ctx = ctxOf(c);
  const q = c.req.valid('query');
  const location = booking.resolveLocation(ctx, q.locationId);
  if (!location) return c.json(locationNotFound, 404);
  const res = booking.availability(ctx, location, { ...q, channel: 'internal' });
  if (!res.ok) return c.json(...fail(res));
  return c.json({ slots: res.value });
});

bookingRoutes.post('/bookings', tenantScope, zValidator('json', CreateBookingRequest), (c) => {
  const body = c.req.valid('json');
  const ctx = ctxOf(c);
  const location = booking.resolveLocation(ctx, body.locationId);
  if (!location) return c.json(locationNotFound, 404);
  const res = booking.createBooking(ctx, {
    location, serviceIds: body.serviceIds, staffId: body.staffId, start: Date.parse(body.start), channel: 'internal',
    customer: body.customer, note: body.note,
  });
  if (!res.ok) return c.json(...fail(res));
  return c.json(booking.toBookingDto(ctx, res.value), 201);
});

bookingRoutes.post('/bookings/:id/move', tenantScope, zValidator('json', MoveBookingRequest), (c) => {
  const body = c.req.valid('json');
  const ctx = ctxOf(c);
  const res = booking.moveBooking(ctx, c.req.param('id'), { staffId: body.staffId, start: Date.parse(body.start), version: body.version });
  if (!res.ok) return c.json(...fail(res));
  return c.json(booking.toBookingDto(ctx, res.value));
});

bookingRoutes.post('/bookings/:id/cancel', tenantScope, (c) => {
  const ctx = ctxOf(c);
  const res = booking.cancelBooking(ctx, c.req.param('id'));
  if (!res.ok) return c.json(...fail(res));
  return c.json(booking.toBookingDto(ctx, res.value));
});
