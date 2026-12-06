import { addDays, isoWeekday, kr, localToEpoch, MINUTE, money, startOfLocalDay, todayIn, type PaymentMethod, type ServiceSegmentDef } from '@lightbook/domain';
import { createBooking, type Ctx } from '../modules/booking/service';
import { checkoutBooking, creditSale, handleTerminalResult, markNoShow, recordOnlinePrepayment, settle } from '../modules/payments/service';
import { MemoryStore } from './memory';
import type { Location, Service, Staff } from './types';

/**
 * Demo tenant: the pilot salon Frisør Linding (name and logo; services, staff and customers are made up). Bookings are generated relative
 * to "today" through the real booking engine, so they always obey the rules.
 */
export const DEMO_TENANT_ID = '01938a6e-0000-7000-8000-000000000001';
export const DEMO_SLUG = 'frisor-linding';
const LOC = '01938a6e-0000-7000-8000-0000000000a1';
/** Second, made-up department so the demo shows several locations. */
const LOC2 = '01938a6e-0000-7000-8000-0000000000a2';
export const DEMO_LOCATION_IDS = [LOC, LOC2] as const;
const TZ = 'Europe/Copenhagen';
export const DEMO_TERMINAL_ID = '01938a6e-0000-7000-800c-000000000001';
export const DEMO_TERMINAL_2_ID = '01938a6e-0000-7000-800c-000000000002';

const seg = (label: string, minutes: number, blocksStaff: boolean, resourceType: string | null): ServiceSegmentDef => ({
  label, minutes, blocksStaff, resourceType,
});

let idCounter = 0;
const id = (prefix: string) => `01938a6e-0000-7000-80${prefix}-${String(++idCounter).padStart(12, '0')}`;

export function createDemoStore(now: number = Date.now()): MemoryStore {
  const store = new MemoryStore();
  const T = DEMO_TENANT_ID;
  store.tenants.push({
    id: T, slug: DEMO_SLUG, name: 'Frisør Linding', tagline: 'Klip, farve og pleje', cvr: null, email: null,
    logoUrl: 'demo/linding-logo.png', markUrl: 'demo/linding-mark.png',
  });
  store.locations.push(
    {
      tenantId: T, id: LOC, name: 'Frisør Linding', shortName: 'Hovedsalonen', address: '', phone: null, sortOrder: 1,
      timeZone: TZ, slotStepMinutes: 15,
      openingHours: { 1: [540, 1080], 2: [540, 1080], 3: [540, 1080], 4: [540, 1140], 5: [540, 1080], 6: [540, 900] },
    },
    {
      tenantId: T, id: LOC2, name: 'Frisør Linding Havnen', shortName: 'Havnen', address: 'Havnegade 4', phone: null, sortOrder: 2,
      timeZone: TZ, slotStepMinutes: 15,
      openingHours: { 2: [600, 1080], 3: [600, 1080], 4: [600, 1140], 5: [600, 1080], 6: [540, 840] },
    },
  );
  ['Stol 1', 'Stol 2', 'Stol 3', 'Stol 4', 'Stol 5'].forEach((name) =>
    store.resources.push({ tenantId: T, id: id('0c'), locationId: LOC, type: 'chair', name }),
  );
  ['Vask 1', 'Vask 2'].forEach((name) => store.resources.push({ tenantId: T, id: id('0d'), locationId: LOC, type: 'wash', name }));
  ['Stol 1', 'Stol 2', 'Stol 3'].forEach((name) =>
    store.resources.push({ tenantId: T, id: id('0c'), locationId: LOC2, type: 'chair', name }),
  );
  store.resources.push({ tenantId: T, id: id('0d'), locationId: LOC2, type: 'wash', name: 'Vask' });

  const cat = (name: string, sortOrder: number) => {
    const c = { tenantId: T, id: id('0a'), name, sortOrder };
    store.categories.push(c);
    return c.id;
  };
  const klip = cat('Klip', 1);
  const farve = cat('Farve', 2);
  const styling = cat('Vask og styling', 3);
  const barber = cat('Barber', 4);

  // Combination order: colour before cut, barber after cut, styling/treatments last.
  const comboPositionOf: Record<string, number> = { [farve]: 10, [klip]: 20, [barber]: 30, [styling]: 40 };
  const svc = (categoryId: string, name: string, price: number, color: string, segments: ServiceSegmentDef[], description: string | null = null): Service => {
    const s: Service = {
      tenantId: T, id: id('0b'), categoryId, name, description, price: kr(price), vatRateBp: 2500, onlineBookable: true, color, segments,
      comboPosition: comboPositionOf[categoryId] ?? 50, prepayment: { mode: 'none' }, addOnIds: [], addOnOnly: false,
      locationIds: [LOC, LOC2],
    };
    store.services.push(s);
    return s;
  };
  const dameklip = svc(klip, 'Dameklip', 595, '#c7b29a', [seg('Klip og føn', 45, true, 'chair')], 'Inkl. vask, klip og let styling.');
  const herreklip = svc(klip, 'Herreklip', 395, '#a9b8ae', [seg('Herreklip', 30, true, 'chair')]);
  const boerneklip = svc(klip, 'Børneklip (under 12 år)', 295, '#b9c2cc', [seg('Børneklip', 30, true, 'chair')]);
  const farveKlip = svc(farve, 'Farve og klip', 1495, '#b79fae', [
    seg('Påføring af farve', 30, true, 'chair'),
    seg('Trækketid', 40, false, 'chair'),
    seg('Udskylning', 15, true, 'wash'),
    seg('Klip og føn', 30, true, 'chair'),
  ], 'Helfarve med klip. Medarbejderen kan tage andre kunder i trækketiden.');
  const bundfarve = svc(farve, 'Bundfarve', 895, '#c4a7a0', [
    seg('Påføring af bundfarve', 25, true, 'chair'),
    seg('Trækketid', 35, false, 'chair'),
    seg('Udskylning', 15, true, 'wash'),
    seg('Føn', 15, true, 'chair'),
  ]);
  const striber = svc(farve, 'Striber i folie', 1895, '#d3b58f', [
    seg('Folier', 60, true, 'chair'),
    seg('Trækketid', 35, false, 'chair'),
    seg('Udskylning og toning', 20, true, 'wash'),
    seg('Føn og styling', 20, true, 'chair'),
  ]);
  const vaskFoen = svc(styling, 'Vask og føn', 395, '#bfc8b5', [seg('Vask', 10, true, 'wash'), seg('Føn', 30, true, 'chair')]);
  const skaeg = svc(barber, 'Skægtrim', 225, '#9fb0a8', [seg('Skægtrim', 20, true, 'chair')]);
  const herreSkaeg = svc(barber, 'Herreklip og skæg', 545, '#93a59b', [seg('Klip og skæg', 45, true, 'chair')]);
  const kur = svc(styling, 'Hårkur', 195, '#c9c2a8', [seg('Hårkur', 15, true, 'wash')], 'Plejende kur – godt sammen med klip eller farve.');

  // Online booking: one main service first, then what the salon offers as add-ons to it.
  kur.addOnOnly = true;
  dameklip.addOnIds = [kur.id, bundfarve.id];
  herreklip.addOnIds = [skaeg.id, kur.id];
  boerneklip.addOnIds = [];
  farveKlip.addOnIds = [kur.id];
  bundfarve.addOnIds = [dameklip.id, herreklip.id, kur.id];
  striber.addOnIds = [dameklip.id, kur.id];
  vaskFoen.addOnIds = [kur.id];
  skaeg.addOnIds = [herreklip.id];
  herreSkaeg.addOnIds = [kur.id];

  // Prepayment rules for online booking (long colour services protect against no-shows).
  farveKlip.prepayment = { mode: 'deposit', amount: kr(300) };
  bundfarve.prepayment = { mode: 'deposit', percentBp: 2500 };
  striber.prepayment = { mode: 'full' };

  // The smaller Havnen department does not offer foils or children's cuts.
  striber.locationIds = [LOC];
  boerneklip.locationIds = [LOC];

  const all = store.services.map((s) => s.id);
  const staff = (displayName: string, title: string, color: string, schedules: Staff['schedules'], serviceIds: string[]): Staff => {
    const s: Staff = { tenantId: T, id: id('01'), displayName, title, color, schedules, serviceIds };
    store.staff.push(s);
    return s;
  };
  const weekdays = (from: number, to: number, sat?: [number, number]) => ({
    1: [from, to] as [number, number], 2: [from, to] as [number, number], 3: [from, to] as [number, number],
    4: [from, to + 60] as [number, number], 5: [from, to] as [number, number], ...(sat ? { 6: sat } : {}),
  });
  staff('Anna Holm', 'Senior frisør', '#5f7d6b', { [LOC]: weekdays(540, 1020, [540, 900]) }, all.filter((x) => x !== skaeg.id && x !== herreSkaeg.id));
  // Mikkel splits his week: Tuesday, Wednesday and Saturday in the main salon, Thursday and Friday at Havnen.
  staff('Mikkel Dahl', 'Frisør', '#a07855', {
    [LOC]: { 2: [600, 1080], 3: [600, 1080], 6: [540, 900] },
    [LOC2]: { 4: [600, 1140], 5: [600, 1080] },
  }, all);
  staff('Sofie Lund', 'Frisør', '#7c6f9c', { [LOC]: weekdays(540, 1020) }, [dameklip.id, herreklip.id, boerneklip.id, farveKlip.id, bundfarve.id, striber.id, vaskFoen.id]);
  staff('Jonas Berg', 'Barber', '#4f6f86', { [LOC]: weekdays(570, 1050, [540, 900]) }, [herreklip.id, boerneklip.id, skaeg.id, herreSkaeg.id]);
  staff('Laura Friis', 'Frisør', '#b0697a', {
    [LOC2]: { 2: [600, 1080], 3: [600, 1080], 4: [600, 1140], 5: [600, 1080], 6: [540, 840] },
  }, all.filter((x) => x !== skaeg.id && x !== herreSkaeg.id));
  staff('Kristoffer Møller', 'Barber', '#6b7f4a', {
    [LOC2]: { 2: [600, 1080], 3: [600, 1080], 4: [600, 1080], 5: [600, 1080], 6: [540, 840] },
  }, [herreklip.id, skaeg.id, herreSkaeg.id, vaskFoen.id]);

  store.terminals.push(
    { tenantId: T, id: DEMO_TERMINAL_ID, locationId: LOC, name: 'Terminal ved disken', provider: 'test' },
    { tenantId: T, id: id('0c'), locationId: LOC, name: 'Terminal ved vask', provider: 'test' },
    { tenantId: T, id: DEMO_TERMINAL_2_ID, locationId: LOC2, name: 'Terminal Havnen', provider: 'test' },
  );

  seedBookings(store, now, { dameklip, herreklip, boerneklip, farveKlip, bundfarve, striber, vaskFoen, skaeg, herreSkaeg });
  seedCheckouts(store, now);
  store.outbox.length = 0;
  store.audit.length = 0;
  return store;
}

const FIRST = ['Maria', 'Peter', 'Camilla', 'Lars', 'Ida', 'Frederik', 'Sara', 'Mads', 'Emma', 'Rasmus', 'Julie', 'Kasper', 'Line', 'Thomas', 'Nanna', 'Oliver', 'Signe', 'Mathias', 'Louise', 'Emil', 'Freja', 'Christian', 'Cecilie', 'Anders'];
const LAST = ['Jensen', 'Nielsen', 'Hansen', 'Pedersen', 'Andersen', 'Christensen', 'Larsen', 'Sørensen', 'Rasmussen', 'Jørgensen', 'Madsen', 'Kristensen', 'Olsen', 'Thomsen', 'Poulsen'];

function seedBookings(store: MemoryStore, now: number, s: Record<string, Service>) {
  let seed = 7;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
  const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)]!;
  // Use a context where "now" is far in the past so the seed may fill today's morning too.
  const ctx: Ctx = { store, tenantId: DEMO_TENANT_ID, now: now - 7 * 24 * 60 * MINUTE, actor: 'seed' };
  const today = todayIn(TZ, now);
  const weighted: Service[] = [s.dameklip!, s.dameklip!, s.herreklip!, s.herreklip!, s.farveKlip!, s.bundfarve!, s.striber!, s.vaskFoen!, s.boerneklip!, s.herreSkaeg!, s.skaeg!];
  const fillers: Service[] = [s.herreklip!, s.boerneklip!, s.skaeg!];

  for (const location of store.locationsOf(DEMO_TENANT_ID)) for (let d = -1; d < 14; d++) {
    const date = addDays(today, d);
    const density = d <= 1 ? 0.8 : d < 5 ? 0.4 : 0.3;
    for (const member of store.staffAt(DEMO_TENANT_ID, location.id)) {
      const h = member.schedules[location.id]?.[isoWeekday(date)];
      if (!h) continue;
      let cursor = localToEpoch(date, h[0], location.timeZone);
      const end = localToEpoch(date, h[1], location.timeZone);
      while (cursor < end) {
        if (rnd() > density) { cursor += (15 + Math.floor(rnd() * 3) * 15) * MINUTE; continue; }
        const service = pick(weighted.filter((x) => member.serviceIds.includes(x.id) && x.locationIds.includes(location.id)));
        const combo = [service];
        // Some clients combine services: roots + cut, cut + beard.
        if (service === s.bundfarve && member.serviceIds.includes(s.dameklip!.id) && rnd() < 0.5) combo.push(s.dameklip!);
        if (service === s.herreklip && member.serviceIds.includes(s.skaeg!.id) && rnd() < 0.4) combo.push(s.skaeg!);
        const res = book(ctx, location, combo, member.id, cursor, rnd);
        if (!res) { cursor += 15 * MINUTE; continue; }
        const firstActive = res.segments.find((x) => x.blocksStaff);
        const processing = res.segments.find((x) => !x.blocksStaff);
        if (processing && firstActive && rnd() < 0.8) {
          // Put a short service into the processing time – the core showcase.
          const options = fillers.filter((x) => member.serviceIds.includes(x.id) && x.locationIds.includes(location.id));
          if (options.length) book(ctx, location, [pick(options)], member.id, processing.start, rnd);
        }
        cursor = res.end;
      }
    }
  }
}

function book(ctx: Ctx, location: Location, services: Service[], staffId: string, start: number, rnd: () => number) {
  const first = FIRST[Math.floor(rnd() * FIRST.length)]!;
  const last = LAST[Math.floor(rnd() * LAST.length)]!;
  const phone = `+45 ${20 + Math.floor(rnd() * 79)} ${10 + Math.floor(rnd() * 89)} ${10 + Math.floor(rnd() * 89)} ${10 + Math.floor(rnd() * 89)}`;
  const res = createBooking(ctx, {
    location, serviceIds: services.map((x) => x.id), staffId, start, channel: rnd() < 0.45 ? 'online' : 'internal',
    customer: { name: `${first} ${last}`, phone },
  });
  if (!res.ok) return null;
  if (res.value.prepaymentRequired.amount > 0) {
    // Seeded online bookings paid their deposit some days before.
    const at = Math.min(start - 2 * 24 * 60 * MINUTE, ctx.now + Math.floor(rnd() * 5 * 24 * 60) * MINUTE);
    const paid = recordOnlinePrepayment(ctx, res.value, at);
    if (paid.ok) res.value.prepaymentPaid = paid.value.amount;
  }
  return res.value;
}

/**
 * Finished visits (yesterday and earlier today) are paid at the desk through the
 * same checkout code as the app, and yesterday's money has been paid out.
 */
function seedCheckouts(store: MemoryStore, now: number) {
  let seed = 11;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
  const ctx: Ctx = { store, tenantId: DEMO_TENANT_ID, now, actor: 'seed' };
  const done = store.bookings.filter((b) => b.status === 'booked' && b.end <= now).sort((a, b) => a.end - b.end);
  let noShowDone = false;
  for (const b of done) {
    if (!noShowDone && b.prepaymentPaid.amount > 0) {
      // One customer did not show up; the salon kept the deposit as a fee.
      markNoShow(ctx, b, { keepDeposit: true }, b.start + 15 * MINUTE);
      noShowDone = true;
      continue;
    }
    const due = b.price.amount - b.prepaymentPaid.amount;
    const r = rnd();
    const method: PaymentMethod = r < 0.55 ? 'terminal_card' : r < 0.75 ? 'mobilepay' : r < 0.9 ? 'cash' : r < 0.95 ? 'external_card' : 'bank_transfer';
    const amount = method === 'cash' ? Math.ceil(due / 10000) * 10000 : due;
    const at = b.end + Math.floor(rnd() * 5) * MINUTE;
    const payments = due > 0 ? [{ method, amount: money(amount) }] : [];
    if (!payments.length) payments.push({ method: 'cash', amount: money(0) });
    const terminalId = b.locationId === LOC ? DEMO_TERMINAL_ID : DEMO_TERMINAL_2_ID;
    const res = checkoutBooking(ctx, b, { payments: payments.filter((p) => p.amount.amount > 0), terminalId, phone: '+4520000000' }, at);
    if (res.ok && res.value.kind === 'awaiting_terminal') handleTerminalResult(ctx, res.value.attempt.id, { outcome: 'authorised' }, at + MINUTE);
  }
  // One unhappy customer got the last treatment of a combination credited.
  const combo = store.sales.filter((x) => x.tenantId === DEMO_TENANT_ID && x.kind === 'sale' && x.lines.length > 1).at(-1);
  if (combo) creditSale(ctx, combo.id, { lines: [combo.lines.length - 1] }, combo.at + 30 * MINUTE);
  // Payouts arrive the next morning; yesterday's cash went to the bank at closing.
  const morning = startOfLocalDay(todayIn(TZ, now), TZ) + 6 * 60 * MINUTE;
  for (const loc of DEMO_LOCATION_IDS) {
    for (const m of ['terminal_card', 'mobilepay', 'online_card', 'external_card', 'cash'] as const) settle(ctx, m, loc, Math.min(morning, now));
  }
  // Sequential numbers in time order (they were generated per booking above).
  const byTime = <T extends { at: number; number: number; tenantId: string }>(xs: T[]) =>
    xs.filter((x) => x.tenantId === DEMO_TENANT_ID).sort((a, b) => a.at - b.at).forEach((x, i) => (x.number = i + 1));
  byTime(store.journal);
  byTime(store.sales);
  const no = (id: string | null) => store.sales.find((x) => x.id === id)?.number ?? '';
  for (const e of store.journal) {
    const sale = store.sales.find((x) => x.id === e.source.id);
    if (!sale) continue;
    if (e.kind === 'sale') e.text = sale.lines[0]?.serviceId === null ? `Salg nr. ${sale.number}: udeblivelsesgebyr` : `Salg nr. ${sale.number}`;
    if (e.kind === 'credit_note') e.text = `Kreditnota nr. ${sale.number} til salg nr. ${no(sale.creditOf)}`;
  }
}
