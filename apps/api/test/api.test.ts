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
    const salon = (await (await app.request('/public/v1/salons/frisor-linding')).json()) as any;
    const svc = salon.services.find((s: any) => s.name === 'Farve og klip');
    let day = date;
    let avail: any = { slots: [] };
    for (let i = 0; i < 7 && avail.slots.length === 0; i++, day = addDays(day, 1)) {
      avail = await (await app.request(`/public/v1/salons/frisor-linding/availability?serviceIds=${svc.id}&date=${day}`)).json();
    }
    expect(avail.slots.length).toBeGreaterThan(0);
    const slot = avail.slots[0];

    const hold = await app.request('/public/v1/salons/frisor-linding/holds', json({ serviceIds: [svc.id], start: slot.start }));
    expect(hold.status).toBe(201);
    const h = (await hold.json()) as any;
    expect(h.staffId).toBe(slot.staffId);

    const after = (await (await app.request(`/public/v1/salons/frisor-linding/availability?serviceIds=${svc.id}&date=${slot.start.slice(0, 10)}&staffId=${h.staffId}`)).json()) as any;
    expect(after.slots.find((s: any) => s.start === slot.start)).toBeUndefined();

    const confirm = await app.request(
      '/public/v1/salons/frisor-linding/bookings',
      json({ holdId: h.holdId, customer: { name: 'Online Kunde', phone: '+4520304050' }, acceptedTerms: true }),
    );
    // "Farve og klip" requires a 300 kr deposit online.
    expect(h.prepayment.amount).toBe(30_000);
    expect(confirm.status).toBe(422);
    expect(((await confirm.json()) as any).error).toBe('payment_required');
    const paid = await app.request(
      '/public/v1/salons/frisor-linding/bookings',
      json({ holdId: h.holdId, customer: { name: 'Online Kunde', phone: '+4520304050' }, acceptedTerms: true, payment: { method: 'test_card' } }),
    );
    expect(paid.status).toBe(201);
    expect(((await paid.json()) as any).paid.amount).toBe(30_000);
  });

  it('books several services in one booking, colour before cut, with summed price and deposit', async () => {
    const salon = (await (await app.request('/public/v1/salons/frisor-linding')).json()) as any;
    const cut = salon.services.find((s: any) => s.name === 'Dameklip');
    const roots = salon.services.find((s: any) => s.name === 'Bundfarve');
    const ids = `${cut.id},${roots.id}`; // chosen cut first
    let day = date;
    let avail: any = { slots: [] };
    for (let i = 0; i < 7 && avail.slots.length === 0; i++, day = addDays(day, 1)) {
      avail = await (await app.request(`/public/v1/salons/frisor-linding/availability?serviceIds=${ids}&date=${day}`)).json();
    }
    const slot = avail.slots[0];
    expect(Date.parse(slot.end) - Date.parse(slot.start)).toBe((90 + 45) * 60_000);
    const hold = (await (await app.request('/public/v1/salons/frisor-linding/holds', json({ serviceIds: [cut.id, roots.id], start: slot.start }))).json()) as any;
    expect(hold.total.amount).toBe(149_000);
    expect(hold.prepayment.amount).toBe(22_400); // 25 % of 895 kr, rounded to whole kroner; the cut has no deposit
    const cal = (await (await app.request(`/api/v1/calendar?date=${slot.start.slice(0, 10)}`)).json()) as any;
    const b = cal.bookings.find((x: any) => x.id === hold.holdId);
    expect(b.serviceIds).toEqual([roots.id, cut.id]);
    expect(b.segments[0].label).toBe('Påføring af bundfarve');
  });

  it('only offers staff who can do every chosen service', async () => {
    const salon = (await (await app.request('/public/v1/salons/frisor-linding')).json()) as any;
    const beard = salon.services.find((s: any) => s.name === 'Skægtrim');
    const cut = salon.services.find((s: any) => s.name === 'Herreklip');
    let res: any = { slots: [] };
    for (let i = 0, day = date; i < 7 && res.slots.length === 0; i++, day = addDays(day, 1)) {
      res = await (await app.request(`/public/v1/salons/frisor-linding/availability?serviceIds=${cut.id},${beard.id}&date=${day}`)).json();
    }
    const barbers = salon.staff.filter((s: any) => ['Mikkel Dahl', 'Jonas Berg'].includes(s.displayName)).map((s: any) => s.id);
    expect(res.slots.length).toBeGreaterThan(0);
    expect(res.slots.every((s: any) => barbers.includes(s.staffId))).toBe(true);
  });

  it('online only allows one main service plus the add-ons the salon offers for it', async () => {
    const salon = (await (await app.request('/public/v1/salons/frisor-linding')).json()) as any;
    const by = (name: string) => salon.services.find((s: any) => s.name === name);
    const avail = (ids: string[]) => app.request(`/public/v1/salons/frisor-linding/availability?serviceIds=${ids.join(',')}&date=${date}`);
    expect(by('Dameklip').addOnIds).toContain(by('Hårkur').id);
    expect((await avail([by('Dameklip').id, by('Hårkur').id])).status).toBe(200);
    expect((await avail([by('Hårkur').id, by('Dameklip').id])).status).toBe(200); // order does not matter
    expect((await avail([by('Hårkur').id])).status).toBe(422); // add-on only
    expect((await avail([by('Dameklip').id, by('Herreklip').id])).status).toBe(422); // two main services
    const hold = await app.request('/public/v1/salons/frisor-linding/holds',
      json({ serviceIds: [by('Skægtrim').id, by('Striber i folie').id], start: `${date}T09:00:00.000Z` }));
    expect(hold.status).toBe(422);
    expect(((await hold.json()) as any).error).toBe('combination_not_offered');
  });

  it('returns 404 for an unknown salon', async () => {
    expect((await app.request('/public/v1/salons/findes-ikke')).status).toBe(404);
  });
});

async function bookOnlineWithDeposit() {
  const salon = (await (await app.request('/public/v1/salons/frisor-linding')).json()) as any;
  const svc = salon.services.find((s: any) => s.name === 'Farve og klip');
  let day = date;
  let avail: any = { slots: [] };
  for (let i = 0; i < 7 && avail.slots.length === 0; i++, day = addDays(day, 1)) {
    avail = await (await app.request(`/public/v1/salons/frisor-linding/availability?serviceIds=${svc.id}&date=${day}`)).json();
  }
  const h = (await (await app.request('/public/v1/salons/frisor-linding/holds', json({ serviceIds: [svc.id], start: avail.slots[0].start }))).json()) as any;
  const b = (await (await app.request('/public/v1/salons/frisor-linding/bookings',
    json({ holdId: h.holdId, customer: { name: 'Kasse Kunde', phone: '+4560708090' }, acceptedTerms: true, payment: { method: 'test_card' } }))).json()) as any;
  return { bookingId: b.id as string, price: svc.price.amount as number };
}

async function dayReport() {
  return (await (await app.request(`/api/v1/accounting/day?date=${todayIn(TZ)}`)).json()) as any;
}

describe('kasse and bookkeeping', () => {
  it('pushes the rest to the terminal and only books the sale when the customer has paid', async () => {
    const { bookingId, price } = await bookOnlineWithDeposit();
    const loc = (await calendar()).location.id;
    const terminals = ((await (await app.request(`/api/v1/terminals?locationId=${loc}`)).json()) as any).terminals;
    const terminalId = terminals[0].id;
    const rest = price - 30_000; // 1.295 kr − 300 kr deposit

    const before = await dayReport();
    const res = await app.request(`/api/v1/bookings/${bookingId}/checkout`, json({
      payments: [{ method: 'cash', amount: 20_000 }, { method: 'terminal_card', amount: rest - 20_000 }], terminalId,
    }));
    expect(res.status).toBe(202);
    const { attempt } = (await res.json()) as any;
    expect(attempt.status).toBe('sent_to_terminal');
    expect(attempt.amount.amount).toBe(rest - 20_000);

    // Nothing is booked yet, and neither the booking nor the terminal can start a second payment.
    expect((await dayReport()).journal.length).toBe(before.journal.length);
    const again = await app.request(`/api/v1/bookings/${bookingId}/checkout`, json({ payments: [{ method: 'terminal_card', amount: rest }], terminalId }));
    expect(again.status).toBe(409);
    const busy = ((await (await app.request('/api/v1/terminals')).json()) as any).terminals[0];
    expect(busy.current.id).toBe(attempt.id);

    // The customer taps the card on the terminal.
    const ev = await app.request(`/api/v1/terminal-attempts/${attempt.id}/test-event`, json({ outcome: 'authorised' }));
    expect(((await ev.json()) as any).status).toBe('authorised');
    // A repeated webhook is a no-op.
    await app.request(`/api/v1/terminal-attempts/${attempt.id}/test-event`, json({ outcome: 'authorised' }));

    const after = await dayReport();
    const sales = after.journal.filter((e: any) => e.kind === 'sale' && e.bookingId === bookingId);
    expect(sales.length).toBe(1);
    const lines = Object.fromEntries(sales[0].lines.map((l: any) => [l.account, l.debit.amount - l.credit.amount]));
    expect(lines).toEqual({
      customer_prepayments: 30_000, cash: 20_000, terminal_receivable: rest - 20_000,
      sales_services: -(price - price / 5), output_vat: -(price / 5),
    });
    const debit = after.journal.flatMap((e: any) => e.lines).reduce((a: number, l: any) => a + l.debit.amount - l.credit.amount, 0);
    expect(debit).toBe(0);

    const cal = (await (await app.request(`/api/v1/calendar?date=${date}`)).json()) as any;
    expect(cal.bookings.find((b: any) => b.id === bookingId)?.status ?? 'completed').toBe('completed');
  });

  it('books nothing when the terminal declines, and allows a new attempt', async () => {
    const { bookingId, price } = await bookOnlineWithDeposit();
    const terminalId = ((await (await app.request('/api/v1/terminals')).json()) as any).terminals[0].id;
    const first = ((await (await app.request(`/api/v1/bookings/${bookingId}/checkout`,
      json({ payments: [{ method: 'terminal_card', amount: price - 30_000 }], terminalId }))).json()) as any).attempt;
    await app.request(`/api/v1/terminal-attempts/${first.id}/test-event`, json({ outcome: 'declined' }));
    expect((await dayReport()).sales.find((s: any) => s.bookingId === bookingId)).toBeUndefined();

    const second = await app.request(`/api/v1/bookings/${bookingId}/checkout`,
      json({ payments: [{ method: 'terminal_card', amount: price - 30_000 }], terminalId }));
    expect(second.status).toBe(202);
  });

  it('sends MobilePay as a request to the customer\'s phone and books it when approved in the app', async () => {
    const { bookingId, price } = await bookOnlineWithDeposit();
    const pay = (body: object) => app.request(`/api/v1/bookings/${bookingId}/checkout`, json({ payments: [{ method: 'mobilepay', amount: price - 30_000 }], ...body }));
    expect(((await (await pay({})).json()) as any).error).toBe('phone_required');
    expect(((await (await pay({ phone: '1234' })).json()) as any).error).toBe('phone_required');
    const res = await pay({ phone: '20 41 13 21' });
    expect(res.status).toBe(202);
    const { attempt } = (await res.json()) as any;
    expect([attempt.phone, attempt.terminalId]).toEqual(['+4520411321', null]);
    // Both terminals stay free, and the request shows up for the simulated app.
    const state = (await (await app.request('/api/v1/terminals')).json()) as any;
    expect(state.terminals.every((x: any) => x.current === null)).toBe(true);
    expect(state.appRequests.map((a: any) => a.id)).toEqual([attempt.id]);
    await app.request(`/api/v1/terminal-attempts/${attempt.id}/test-event`, json({ outcome: 'authorised' }));
    const sale = (await dayReport()).sales.find((s: any) => s.bookingId === bookingId);
    expect(sale.payments.map((p: any) => p.method).sort()).toEqual(['mobilepay', 'online_card']);
  });

  it('completes manual payments at once and gives change in cash', async () => {
    const { bookingId, price } = await bookOnlineWithDeposit();
    const due = price - 30_000;
    const res = await app.request(`/api/v1/bookings/${bookingId}/checkout`,
      json({ payments: [{ method: 'cash', amount: due + 500 }] }));
    expect(res.status).toBe(201);
    const { sale } = (await res.json()) as any;
    expect(sale.change.amount).toBe(500);
    // The online deposit counts as part of the sale's payment.
    expect(sale.payments.map((p: any) => [p.method, p.amount.amount])).toEqual([['online_card', 30_000], ['cash', due]]);

    const report = await dayReport();
    const cash = report.byMethod.find((m: any) => m.method === 'cash');
    const settle = await app.request('/api/v1/accounting/settlements', json({ method: 'cash' }));
    expect(settle.status).toBe(201);
    const after = await dayReport();
    expect(after.byMethod.find((m: any) => m.method === 'cash').unsettled.amount).toBe(0);
    expect(after.accounts.find((a: any) => a.code === 'cash').balance.amount).toBe(0);
    expect(cash.unsettled.amount).toBeGreaterThanOrEqual(due);
  });

  it('starts exactly one terminal payment when two checkouts race for the same booking', async () => {
    const { bookingId, price } = await bookOnlineWithDeposit();
    const loc = (await calendar()).location.id;
    const terminals = ((await (await app.request(`/api/v1/terminals?locationId=${loc}`)).json()) as any).terminals;
    const results = await Promise.all(terminals.map((x: any) => app.request(`/api/v1/bookings/${bookingId}/checkout`,
      json({ payments: [{ method: 'terminal_card', amount: price - 30_000 }], terminalId: x.id }))));
    expect(results.map((r: Response) => r.status).sort()).toEqual([202, 409]);
  });

  it('credits part of a sale back to the card and reverses revenue and VAT', async () => {
    const { bookingId, price } = await bookOnlineWithDeposit();
    const terminalId = ((await (await app.request('/api/v1/terminals')).json()) as any).terminals[0].id;
    const { attempt } = (await (await app.request(`/api/v1/bookings/${bookingId}/checkout`,
      json({ payments: [{ method: 'terminal_card', amount: price - 30_000 }], terminalId }))).json()) as any;
    await app.request(`/api/v1/terminal-attempts/${attempt.id}/test-event`, json({ outcome: 'authorised' }));
    const sale = (await dayReport()).sales.find((s: any) => s.bookingId === bookingId && s.kind === 'sale');

    const res = await app.request(`/api/v1/sales/${sale.id}/credit`, json({ lines: [0] }));
    expect(res.status).toBe(201);
    const credit = (await res.json()) as any;
    expect(credit.kind).toBe('credit_note');
    expect(credit.creditOfNumber).toBe(sale.number);
    // Back the way it came: the card part first, the rest to the online deposit.
    expect(credit.payments.map((p: any) => [p.method, p.kind, p.amount.amount])).toEqual([
      ['terminal_card', 'refund', price - 30_000], ['online_card', 'refund', 30_000],
    ]);
    const again = await app.request(`/api/v1/sales/${sale.id}/credit`, json({ lines: [0] }));
    expect(again.status).toBe(409);

    const report = await dayReport();
    const entry = report.journal.find((e: any) => e.kind === 'credit_note' && e.bookingId === bookingId);
    const lines = Object.fromEntries(entry.lines.map((l: any) => [l.account, l.debit.amount - l.credit.amount]));
    expect(lines).toEqual({ sales_services: price - price / 5, output_vat: price / 5, terminal_receivable: -(price - 30_000), online_receivable: -30_000 });
    expect(report.journal.flatMap((e: any) => e.lines).reduce((a: number, l: any) => a + l.debit.amount - l.credit.amount, 0)).toBe(0);
  });

  it('lists invoices and credit notes, finds them by number or customer, and shows VAT and payments', async () => {
    const { bookingId, price } = await bookOnlineWithDeposit();
    const terminalId = ((await (await app.request('/api/v1/terminals')).json()) as any).terminals[0].id;
    const { attempt } = (await (await app.request(`/api/v1/bookings/${bookingId}/checkout`,
      json({ payments: [{ method: 'terminal_card', amount: price - 30_000 }], terminalId }))).json()) as any;
    await app.request(`/api/v1/terminal-attempts/${attempt.id}/test-event`, json({ outcome: 'authorised' }));
    const sale = (await dayReport()).sales.find((s: any) => s.bookingId === bookingId && s.kind === 'sale');
    const credit = (await (await app.request(`/api/v1/sales/${sale.id}/credit`, json({ lines: [0] }))).json()) as any;

    const today = todayIn(TZ);
    const list = async (qs: string) => ((await (await app.request(`/api/v1/invoices?from=${today}&to=${today}${qs}`)).json()) as any).invoices;
    const all = await list('');
    expect(all.find((r: any) => r.id === sale.id).status).toBe('credited');
    expect(all.findIndex((r: any) => r.id === credit.id)).toBeLessThan(all.findIndex((r: any) => r.id === sale.id));
    expect((await list(`&q=${sale.number}`)).map((r: any) => r.id)).toEqual([sale.id]);
    expect((await list(`&q=${encodeURIComponent(sale.customer.slice(0, 4).toLowerCase())}`)).some((r: any) => r.id === sale.id)).toBe(true);
    expect((await list('&kind=credit_note')).every((r: any) => r.kind === 'credit_note')).toBe(true);

    const inv = (await (await app.request(`/api/v1/invoices/${sale.id}`)).json()) as any;
    expect(inv.seller.name).toBe('Frisør Linding');
    expect(inv.lines[0].net.amount + inv.lines[0].vat.amount).toBe(inv.lines[0].gross.amount);
    expect(inv.vatByRate).toEqual([{ rateBp: 2500, net: { amount: price * 0.8, currency: 'DKK' }, vat: { amount: price * 0.2, currency: 'DKK' } }]);
    expect(inv.payments.map((p: any) => p.method).sort()).toEqual(['online_card', 'terminal_card']);
    expect(inv.creditNotes.map((c: any) => c.id)).toEqual([credit.id]);
    expect((await app.request('/api/v1/invoices/00000000-0000-7000-8000-000000000000')).status).toBe(404);
  });

  it('lets the client pay a booking in full online even when nothing is required, and checks out with nothing left to pay', async () => {
    const salon = (await (await app.request('/public/v1/salons/frisor-linding')).json()) as any;
    const svc = salon.services.find((s: any) => s.name === 'Børneklip (under 12 år)');
    expect(svc.prepayment.mode).toBe('none');
    let avail: any = { slots: [] };
    for (let i = 0, day = date; i < 7 && avail.slots.length === 0; i++, day = addDays(day, 1)) {
      avail = await (await app.request(`/public/v1/salons/frisor-linding/availability?serviceIds=${svc.id}&date=${day}`)).json();
    }
    const h = (await (await app.request('/public/v1/salons/frisor-linding/holds', json({ serviceIds: [svc.id], start: avail.slots[0].start }))).json()) as any;
    expect(h.prepayment.amount).toBe(0);
    const confirm = (body: object) => app.request('/public/v1/salons/frisor-linding/bookings',
      json({ holdId: h.holdId, customer: { name: 'Mor til Emil', phone: '+4560708091' }, acceptedTerms: true, payFull: true, ...body }));
    expect((await confirm({})).status).toBe(422); // payFull needs a payment
    const b = (await (await confirm({ payment: { method: 'test_card' } })).json()) as any;
    expect(b.paid.amount).toBe(svc.price.amount);

    const res = await app.request(`/api/v1/bookings/${b.id}/checkout`, json({ payments: [] }));
    expect(res.status).toBe(201);
    const sale = ((await res.json()) as any).sale;
    expect([sale.total.amount, sale.appliedPrepayment.amount, sale.payments.length]).toEqual([svc.price.amount, svc.price.amount, 1]);
  });

  it('keeps a deposit as a no-show fee, or refunds it when the salon cancels', async () => {
    const first = await bookOnlineWithDeposit();
    const fee = (await (await app.request(`/api/v1/bookings/${first.bookingId}/no-show`, json({ keepDeposit: true }))).json()) as any;
    expect(fee.fee.total.amount).toBe(30_000);
    const accounts = (await dayReport()).accounts;
    const prepay = accounts.find((a: any) => a.code === 'customer_prepayments').balance.amount;

    const second = await bookOnlineWithDeposit();
    const cancel = await app.request(`/api/v1/bookings/${second.bookingId}/cancel`, { method: 'POST', headers: { 'idempotency-key': key() } });
    expect(cancel.status).toBe(200);
    const report = await dayReport();
    expect(report.journal.some((e: any) => e.kind === 'refund' && e.bookingId === second.bookingId)).toBe(true);
    // The second deposit came in and went out again: the liability is where it was.
    expect(report.accounts.find((a: any) => a.code === 'customer_prepayments').balance.amount).toBe(prepay);
  });
});

describe('several locations', () => {
  const locations = async () => ((await (await app.request('/api/v1/locations')).json()) as any).locations;
  const calendarAt = async (locationId: string, day = date) =>
    (await (await app.request(`/api/v1/calendar?date=${day}&locationId=${locationId}`)).json()) as any;
  // A Thursday: Mikkel works at Havnen that day.
  const thursday = addDays(date, 1);

  it('lists the locations and shows each its own staff, services and resources', async () => {
    const [main, harbour] = await locations();
    expect([main.shortName, harbour.shortName]).toEqual(['Hovedsalonen', 'Havnen']);
    const a = await calendarAt(main.id);
    const b = await calendarAt(harbour.id);
    expect(a.location.id).toBe(main.id);
    expect(b.staff.map((s: any) => s.displayName)).toEqual(['Mikkel Dahl', 'Laura Friis', 'Kristoffer Møller']);
    expect(b.services.some((s: any) => s.name === 'Striber i folie')).toBe(false);
    expect(a.services.some((s: any) => s.name === 'Striber i folie')).toBe(true);
    expect(new Set(b.resources.map((r: any) => r.id)).size).toBe(4);
    expect(b.resources.some((r: any) => a.resources.some((x: any) => x.id === r.id))).toBe(false);
    expect(b.bookings.every((x: any) => x.locationId === harbour.id)).toBe(true);
  });

  it('rejects an unknown location and a service the location does not offer', async () => {
    expect((await app.request(`/api/v1/calendar?date=${date}&locationId=nope`)).status).toBe(404);
    const [main, harbour] = await locations();
    const foils = (await calendarAt(main.id)).services.find((s: any) => s.name === 'Striber i folie');
    const res = await app.request(`/api/v1/availability?serviceIds=${foils.id}&date=${date}&locationId=${harbour.id}`);
    expect(res.status).toBe(404);
  });

  it('never books one staff member at two locations at the same time', async () => {
    const [main, harbour] = await locations();
    const cal = await calendarAt(harbour.id, thursday);
    const mikkel = cal.staff.find((s: any) => s.displayName === 'Mikkel Dahl');
    const svc = cal.services.find((s: any) => s.name === 'Herreklip');
    const slot = ((await (await app.request(
      `/api/v1/availability?serviceIds=${svc.id}&date=${thursday}&staffId=${mikkel.id}&locationId=${harbour.id}`)).json()) as any).slots[0];
    const ok = await app.request('/api/v1/bookings', json({
      locationId: harbour.id, serviceIds: [svc.id], staffId: mikkel.id, start: slot.start, customer: { name: 'Havn Kunde' },
    }));
    expect(ok.status).toBe(201);
    // He has no hours in the main salon on Thursdays …
    const there = await app.request('/api/v1/bookings', json({
      locationId: main.id, serviceIds: [svc.id], staffId: mikkel.id, start: slot.start, customer: { name: 'Anden Kunde' },
    }));
    expect(there.status).toBe(409);
    // … and a staff member who does not work at Havnen cannot be booked there.
    const anna = (await calendarAt(main.id)).staff.find((s: any) => s.displayName === 'Anna Holm');
    const wrong = await app.request('/api/v1/bookings', json({
      locationId: harbour.id, serviceIds: [svc.id], staffId: anna.id, start: slot.start, customer: { name: 'Tredje Kunde' },
    }));
    expect(wrong.status).toBe(409);
    expect(((await wrong.json()) as any).reason).toBe('not_at_location');
  });

  it('online: each location has its own times, and the booking lands in that calendar', async () => {
    const salon = (await (await app.request('/public/v1/salons/frisor-linding')).json()) as any;
    expect(salon.locations.length).toBe(2);
    const harbour = salon.locations[1];
    const svc = salon.services.find((s: any) => s.name === 'Herreklip');
    const slots = ((await (await app.request(
      `/public/v1/salons/frisor-linding/availability?serviceIds=${svc.id}&date=${thursday}&locationId=${harbour.id}`)).json()) as any).slots;
    const harbourStaff = salon.staff.filter((s: any) => s.locationIds.includes(harbour.id)).map((s: any) => s.id);
    expect(slots.length).toBeGreaterThan(0);
    expect(slots.every((x: any) => harbourStaff.includes(x.staffId))).toBe(true);
    const hold = await app.request('/public/v1/salons/frisor-linding/holds', json({ locationId: harbour.id, serviceIds: [svc.id], start: slots[0].start }));
    expect(hold.status).toBe(201);
    const { holdId } = (await hold.json()) as any;
    const done = await app.request('/public/v1/salons/frisor-linding/bookings', json({
      holdId, acceptedTerms: true, customer: { name: 'Online Havn', phone: '+4522334455' },
    }));
    expect(((await done.json()) as any).locationId).toBe(harbour.id);
    const cal = await calendarAt(harbour.id, thursday);
    expect(cal.bookings.some((b: any) => b.customer.name === 'Online Havn')).toBe(true);
  });

  it('keeps terminals, the till and the bookkeeping per location', async () => {
    const [main, harbour] = await locations();
    const t = async (loc: string) => ((await (await app.request(`/api/v1/terminals?locationId=${loc}`)).json()) as any).terminals;
    const harbourTerminals = await t(harbour.id);
    expect(harbourTerminals.map((x: any) => x.name)).toEqual(['Terminal Havnen']);
    // A booking in the main salon cannot be paid on the Havnen terminal.
    const booking = (await calendarAt(main.id)).bookings.find((b: any) => b.status === 'booked' && b.payment.paid.amount === 0);
    const res = await app.request(`/api/v1/bookings/${booking.id}/checkout`,
      json({ payments: [{ method: 'terminal_card', amount: booking.price.amount }], terminalId: harbourTerminals[0].id }));
    expect(res.status).toBe(422);

    const today = todayIn(TZ);
    const report = async (loc?: string) =>
      (await (await app.request(`/api/v1/accounting/day?date=${addDays(today, -1)}${loc ? `&locationId=${loc}` : ''}`)).json()) as any;
    const all = await report();
    const a = await report(main.id);
    const b = await report(harbour.id);
    expect(a.sales.length + b.sales.length).toBe(all.sales.length);
    expect(a.journal.length + b.journal.length).toBe(all.journal.length);
    expect(a.totals.sales.amount + b.totals.sales.amount).toBe(all.totals.sales.amount);
  });
});
