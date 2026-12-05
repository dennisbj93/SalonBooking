import { addDays, todayIn } from '@lightbook/domain';
import { beforeEach, describe, expect, it } from 'vitest';
import app from '../src/index';
import { resetStoreForTests } from '../src/middleware/context';

const TZ = 'Europe/Copenhagen';
// A Wednesday far enough ahead that the lead time never matters.
const date = (() => {
  let d = addDays(todayIn(TZ), 7);
  while (new Date(`${d}T12:00:00Z`).getUTCDay() !== 3) d = addDays(d, 1);
  return d;
})();

let n = 0;
const key = () => `test-key-${++n}-${Math.random()}`;
const json = (body: unknown, headers: Record<string, string> = {}) => ({
  method: 'POST',
  headers: { 'content-type': 'application/json', 'idempotency-key': key(), ...headers },
  body: JSON.stringify(body),
});

async function calendar() {
  const res = await app.request(`/api/v1/calendar?date=${date}`);
  expect(res.status).toBe(200);
  return (await res.json()) as any;
}

beforeEach(() => resetStoreForTests(Date.now()));

describe('admin calendar API', () => {
  it('returns staff, services and segmented bookings for a day', async () => {
    const cal = await calendar();
    expect(cal.staff.length).toBe(4);
    expect(cal.bookings.length).toBeGreaterThan(5);
    const colour = cal.services.find((s: any) => s.name === 'Farve og klip');
    expect(colour.durationMinutes).toBe(115);
    expect(colour.activeMinutes).toBe(75);
  });

  it('requires an Idempotency-Key and replays the same response', async () => {
    const cal = await calendar();
    const svc = cal.services.find((s: any) => s.name === 'Herreklip');
    const slots = (await (await app.request(`/api/v1/availability?serviceIds=${svc.id}&date=${date}`)).json()) as any;
    const slot = slots.slots[0];
    const body = { serviceIds: [svc.id], staffId: slot.staffId, start: slot.start, customer: { name: 'Test Kunde', phone: '+4511223344' } };

    const missing = await app.request('/api/v1/bookings', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    expect(missing.status).toBe(400);

    const req = json(body);
    const first = await app.request('/api/v1/bookings', req);
    expect(first.status).toBe(201);
    const again = await app.request('/api/v1/bookings', req);
    expect(again.status).toBe(201);
    expect(again.headers.get('idempotent-replay')).toBe('true');
    expect(((await again.json()) as any).id).toBe(((await first.json()) as any).id);

    // Same time, new key → the slot is taken, and an alternative is suggested.
    const clash = await app.request('/api/v1/bookings', json(body));
    expect(clash.status).toBe(409);
    const err = (await clash.json()) as any;
    expect(err.reason).toBe('staff_busy');
    expect(err.suggestion?.start).toBeDefined();
  });

  it('exactly one of many parallel attempts on the same time wins', async () => {
    const cal = await calendar();
    const svc = cal.services.find((s: any) => s.name === 'Dameklip');
    const slot = ((await (await app.request(`/api/v1/availability?serviceIds=${svc.id}&date=${date}`)).json()) as any).slots[0];
    const results = await Promise.all(
      Array.from({ length: 25 }, (_, i) =>
        app.request('/api/v1/bookings', json({ serviceIds: [svc.id], staffId: slot.staffId, start: slot.start, customer: { name: `K${i}` } })),
      ),
    );
    expect(results.filter((r) => r.status === 201)).toHaveLength(1);
    expect(results.filter((r) => r.status === 409)).toHaveLength(24);
  });

  it('moves a booking with optimistic locking', async () => {
    const cal = await calendar();
    const b = cal.bookings[0];
    const stale = await app.request(`/api/v1/bookings/${b.id}/move`, json({ staffId: b.staffId, start: b.start, version: b.version + 5 }));
    expect(stale.status).toBe(409);
    expect(((await stale.json()) as any).reason).toBe('version_conflict');
    const same = await app.request(`/api/v1/bookings/${b.id}/move`, json({ staffId: b.staffId, start: b.start, version: b.version }));
    expect(same.status).toBe(200);
    expect(((await same.json()) as any).version).toBe(b.version + 1);
  });
});

describe('public online booking API', () => {
  it('holds a time, blocks it for others, and confirms it', async () => {
    const salon = (await (await app.request('/public/v1/salons/salon-nord')).json()) as any;
    const svc = salon.services.find((s: any) => s.name === 'Farve og klip');
    let day = date;
    let avail: any = { slots: [] };
    for (let i = 0; i < 7 && avail.slots.length === 0; i++, day = addDays(day, 1)) {
      avail = await (await app.request(`/public/v1/salons/salon-nord/availability?serviceIds=${svc.id}&date=${day}`)).json();
    }
    expect(avail.slots.length).toBeGreaterThan(0);
    const slot = avail.slots[0];

    const hold = await app.request('/public/v1/salons/salon-nord/holds', json({ serviceIds: [svc.id], start: slot.start }));
    expect(hold.status).toBe(201);
    const h = (await hold.json()) as any;
    expect(h.staffId).toBe(slot.staffId);

    const after = (await (await app.request(`/public/v1/salons/salon-nord/availability?serviceIds=${svc.id}&date=${slot.start.slice(0, 10)}&staffId=${h.staffId}`)).json()) as any;
    expect(after.slots.find((s: any) => s.start === slot.start)).toBeUndefined();

    const confirm = await app.request(
      '/public/v1/salons/salon-nord/bookings',
      json({ holdId: h.holdId, customer: { name: 'Online Kunde', phone: '+4520304050' }, acceptedTerms: true }),
    );
    // "Farve og klip" requires a 300 kr deposit online.
    expect(h.prepayment.amount).toBe(30_000);
    expect(confirm.status).toBe(422);
    expect(((await confirm.json()) as any).error).toBe('payment_required');
    const paid = await app.request(
      '/public/v1/salons/salon-nord/bookings',
      json({ holdId: h.holdId, customer: { name: 'Online Kunde', phone: '+4520304050' }, acceptedTerms: true, payment: { method: 'test_card' } }),
    );
    expect(paid.status).toBe(201);
    expect(((await paid.json()) as any).paid.amount).toBe(30_000);
  });

  it('books several services in one booking, colour before cut, with summed price and deposit', async () => {
    const salon = (await (await app.request('/public/v1/salons/salon-nord')).json()) as any;
    const cut = salon.services.find((s: any) => s.name === 'Dameklip');
    const roots = salon.services.find((s: any) => s.name === 'Bundfarve');
    const ids = `${cut.id},${roots.id}`; // chosen cut first
    let day = date;
    let avail: any = { slots: [] };
    for (let i = 0; i < 7 && avail.slots.length === 0; i++, day = addDays(day, 1)) {
      avail = await (await app.request(`/public/v1/salons/salon-nord/availability?serviceIds=${ids}&date=${day}`)).json();
    }
    const slot = avail.slots[0];
    expect(Date.parse(slot.end) - Date.parse(slot.start)).toBe((90 + 45) * 60_000);
    const hold = (await (await app.request('/public/v1/salons/salon-nord/holds', json({ serviceIds: [cut.id, roots.id], start: slot.start }))).json()) as any;
    expect(hold.total.amount).toBe(149_000);
    expect(hold.prepayment.amount).toBe(22_400); // 25 % of 895 kr, rounded to whole kroner; the cut has no deposit
    const cal = (await (await app.request(`/api/v1/calendar?date=${slot.start.slice(0, 10)}`)).json()) as any;
    const b = cal.bookings.find((x: any) => x.id === hold.holdId);
    expect(b.serviceIds).toEqual([roots.id, cut.id]);
    expect(b.segments[0].label).toBe('Påføring af bundfarve');
  });

  it('only offers staff who can do every chosen service', async () => {
    const salon = (await (await app.request('/public/v1/salons/salon-nord')).json()) as any;
    const beard = salon.services.find((s: any) => s.name === 'Skægtrim');
    const colour = salon.services.find((s: any) => s.name === 'Bundfarve');
    const res = (await (await app.request(`/public/v1/salons/salon-nord/availability?serviceIds=${beard.id},${colour.id}&date=${date}`)).json()) as any;
    const mikkel = salon.staff.find((s: any) => s.displayName === 'Mikkel Dahl');
    expect(res.slots.every((s: any) => s.staffId === mikkel.id)).toBe(true);
  });

  it('returns 404 for an unknown salon', async () => {
    expect((await app.request('/public/v1/salons/findes-ikke')).status).toBe(404);
  });
});
