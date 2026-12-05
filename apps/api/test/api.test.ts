import { addDays, todayIn } from '@lightbooking/domain';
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
    const slots = (await (await app.request(`/api/v1/availability?serviceId=${svc.id}&date=${date}`)).json()) as any;
    const slot = slots.slots[0];
    const body = { serviceId: svc.id, staffId: slot.staffId, start: slot.start, customer: { name: 'Test Kunde', phone: '+4511223344' } };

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
    const slot = ((await (await app.request(`/api/v1/availability?serviceId=${svc.id}&date=${date}`)).json()) as any).slots[0];
    const results = await Promise.all(
      Array.from({ length: 25 }, (_, i) =>
        app.request('/api/v1/bookings', json({ serviceId: svc.id, staffId: slot.staffId, start: slot.start, customer: { name: `K${i}` } })),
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
      avail = await (await app.request(`/public/v1/salons/salon-nord/availability?serviceId=${svc.id}&date=${day}`)).json();
    }
    expect(avail.slots.length).toBeGreaterThan(0);
    const slot = avail.slots[0];

    const hold = await app.request('/public/v1/salons/salon-nord/holds', json({ serviceId: svc.id, start: slot.start }));
    expect(hold.status).toBe(201);
    const h = (await hold.json()) as any;
    expect(h.staffId).toBe(slot.staffId);

    const after = (await (await app.request(`/public/v1/salons/salon-nord/availability?serviceId=${svc.id}&date=${slot.start.slice(0, 10)}&staffId=${h.staffId}`)).json()) as any;
    expect(after.slots.find((s: any) => s.start === slot.start)).toBeUndefined();

    const confirm = await app.request(
      '/public/v1/salons/salon-nord/bookings',
      json({ holdId: h.holdId, customer: { name: 'Online Kunde', phone: '+4520304050' }, acceptedTerms: true }),
    );
    expect(confirm.status).toBe(201);
  });

  it('returns 404 for an unknown salon', async () => {
    expect((await app.request('/public/v1/salons/findes-ikke')).status).toBe(404);
  });
});
