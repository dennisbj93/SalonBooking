import type {
  BookingDto, CalendarDayDto, ConflictReason, ServiceDto, SlotDto, StaffDto,
} from '@lightbook/contracts';
import {
  activeMinutes, addDays, combineServices, findSlots, money, prepaymentFor, prepaymentForBooking, sum as sumMoney, isoWeekday, localToEpoch, MINUTE, place, startOfLocalDay, totalMinutes,
  type Interval, type ResourceState, type ServiceDef, type StaffState,
} from '@lightbook/domain';
import { uuidv7 } from '../../lib/ids';
import { recordOnlinePrepayment, refundDeposits } from '../payments/service';
import { SlotTakenError, VersionConflictError, type MemoryStore } from '../../store/memory';
import type { Booking, Location, Service, Staff } from '../../store/types';

export interface Ctx {
  store: MemoryStore;
  tenantId: string;
  now: number;
  actor: string;
}

export type Result<T> =
  | { ok: true; value: T }
  | { ok: false; status: 404 | 409 | 422; error: string; reason?: ConflictReason | 'version_conflict'; suggestion?: SlotDto };

const HOLD_MINUTES = 7;
const ONLINE_LEAD_MINUTES = 60;
const iso = (ms: number) => new Date(ms).toISOString();

export function primaryLocation(ctx: Ctx): Location {
  const loc = ctx.store.locationsOf(ctx.tenantId)[0];
  if (!loc) throw new Error('Tenant has no location');
  return loc;
}

/**
 * The location a request works on. The id may come from the client (it is a
 * filter, not an authority): it is only accepted if it belongs to the session's
 * tenant. Production: also checked against the user's location permissions.
 */
export function resolveLocation(ctx: Ctx, locationId: string | undefined | null): Location | null {
  if (!locationId) return primaryLocation(ctx);
  return ctx.store.location(ctx.tenantId, locationId);
}

export function toLocationDto(l: Location) {
  return {
    id: l.id, name: l.name, shortName: l.shortName, address: l.address, phone: l.phone,
    timeZone: l.timeZone, slotStepMinutes: l.slotStepMinutes,
  };
}

export function serviceDef(s: Service): ServiceDef {
  return { id: s.id, segments: s.segments };
}

/** Resolves and combines the requested services into one sequential plan. */
function resolveServices(ctx: Ctx, location: Location, serviceIds: readonly string[], channel: 'internal' | 'online') {
  const all = ctx.store.servicesAt(ctx.tenantId, location.id);
  const services: Service[] = [];
  for (const id of serviceIds) {
    const s = all.find((x) => x.id === id);
    if (!s || (channel === 'online' && !s.onlineBookable)) return null;
    services.push(s);
  }
  if (!services.length || new Set(serviceIds).size !== serviceIds.length) return null;
  const def = combineServices(services.map((s) => ({ id: s.id, segments: s.segments, comboPosition: s.comboPosition })));
  const ordered = [...new Set(def.segments.map((x) => x.serviceId!))];
  return {
    services, def, orderedIds: ordered,
    price: sumMoney(services.map((s) => s.price)),
    prepayment: prepaymentForBooking(services.map((s) => ({ price: s.price, rule: s.prepayment }))),
  };
}

const canDoAll = (staff: Staff, serviceIds: readonly string[]) => serviceIds.every((id) => staff.serviceIds.includes(id));

export function openingFor(location: Location, date: string): Interval | null {
  const h = location.openingHours[isoWeekday(date)];
  if (!h) return null;
  return { start: localToEpoch(date, h[0], location.timeZone), end: localToEpoch(date, h[1], location.timeZone) };
}

export function workingFor(staff: Staff, location: Location, date: string): Interval[] {
  const h = staff.schedules[location.id]?.[isoWeekday(date)];
  if (!h) return [];
  return [{ start: localToEpoch(date, h[0], location.timeZone), end: localToEpoch(date, h[1], location.timeZone) }];
}

/** Builds engine input (working time + busy intervals) for one local day. */
export function dayState(ctx: Ctx, location: Location, date: string, excludeBookingId?: string) {
  const from = startOfLocalDay(date, location.timeZone);
  const to = startOfLocalDay(addDays(date, 1), location.timeZone);
  // Staff are busy wherever they are booked (they may work at several locations);
  // resources (chairs, basins) belong to this location only.
  const everywhere = ctx.store
    .bookingsBetween(ctx.tenantId, null, from, to, ctx.now)
    .filter((b) => b.id !== excludeBookingId);
  const bookings = everywhere.filter((b) => b.locationId === location.id);
  const staffSegs = everywhere.flatMap((b) => b.segments);
  const segs = bookings.flatMap((b) => b.segments);
  const staff = new Map<string, StaffState>();
  for (const s of ctx.store.staffAt(ctx.tenantId, location.id)) {
    staff.set(s.id, {
      id: s.id,
      working: workingFor(s, location, date),
      busy: staffSegs.filter((x) => x.staffId === s.id).map(({ start, end }) => ({ start, end })),
    });
  }
  const resources: ResourceState[] = ctx.store.resourcesOf(ctx.tenantId, location.id).map((r) => ({
    id: r.id,
    type: r.type,
    busy: segs.filter((x) => x.resourceId === r.id).map(({ start, end }) => ({ start, end })),
  }));
  return { staff, resources, bookings };
}

export function toServiceDto(s: Service): ServiceDto {
  const def = serviceDef(s);
  return {
    id: s.id, categoryId: s.categoryId, name: s.name, description: s.description, price: s.price,
    durationMinutes: totalMinutes(def), activeMinutes: activeMinutes(def), segments: s.segments,
    onlineBookable: s.onlineBookable, color: s.color, comboPosition: s.comboPosition,
    prepayment: { mode: s.prepayment.mode, amount: prepaymentFor(s.price, s.prepayment) },
    addOnIds: s.addOnIds, addOnOnly: s.addOnOnly, locationIds: s.locationIds,
  };
}

export function toStaffDto(s: Staff): StaffDto {
  const initials = s.displayName.split(/\s+/).map((p) => p[0]).join('').slice(0, 2).toUpperCase();
  return {
    id: s.id, displayName: s.displayName, title: s.title, initials, color: s.color, serviceIds: s.serviceIds,
    locationIds: Object.keys(s.schedules),
  };
}

export function toBookingDto(ctx: Ctx, b: Booking): BookingDto {
  const c = ctx.store.customer(ctx.tenantId, b.customerId);
  return {
    id: b.id, locationId: b.locationId, status: b.status, channel: b.channel, serviceIds: b.serviceIds, staffId: b.staffId,
    customer: { id: b.customerId, name: c?.name ?? '–', phone: c?.phone ?? null },
    start: iso(b.start), end: iso(b.end), price: b.price, note: b.note, version: b.version,
    payment: {
      required: b.prepaymentRequired,
      paid: b.prepaymentPaid,
      status: b.prepaymentRequired.amount === 0 ? 'not_required' : b.prepaymentPaid.amount >= b.prepaymentRequired.amount ? 'paid' : 'pending',
    },
    segments: b.segments.map((s) => ({
      index: s.position, label: s.label, start: iso(s.start), end: iso(s.end),
      blocksStaff: s.blocksStaff, staffId: s.staffId, resourceId: s.resourceId, serviceId: s.serviceId,
    })),
  };
}

export function calendarDay(ctx: Ctx, location: Location, date: string): CalendarDayDto {
  const opening = openingFor(location, date);
  // The calendar also shows no-shows (greyed out, time is free again); cancelled bookings are hidden.
  const bookings = ctx.store
    .bookingsBetween(ctx.tenantId, location.id, startOfLocalDay(date, location.timeZone), startOfLocalDay(addDays(date, 1), location.timeZone), ctx.now, true)
    .filter((b) => b.status !== 'cancelled');
  const services = ctx.store.servicesAt(ctx.tenantId, location.id);
  return {
    date,
    location: toLocationDto(location),
    opening: opening ? { start: iso(opening.start), end: iso(opening.end) } : null,
    staff: ctx.store.staffAt(ctx.tenantId, location.id).map((s) => ({
      ...toStaffDto(s),
      working: workingFor(s, location, date).map((w) => ({ start: iso(w.start), end: iso(w.end) })),
    })),
    resources: ctx.store.resourcesOf(ctx.tenantId, location.id).map((r) => ({ id: r.id, name: r.name, type: r.type })),
    services: services.map(toServiceDto),
    bookings: bookings
      .filter((b) => b.status !== 'held' || (b.holdExpiresAt ?? 0) > ctx.now)
      .sort((a, b) => a.start - b.start)
      .map((b) => toBookingDto(ctx, b)),
  };
}

export function availability(
  ctx: Ctx,
  location: Location,
  q: { serviceIds: readonly string[]; date: string; staffId?: string | undefined; channel: 'internal' | 'online' },
): Result<SlotDto[]> {
  const combo = resolveServices(ctx, location, q.serviceIds, q.channel);
  if (!combo) return { ok: false, status: 404, error: 'service_not_found' };
  const opening = openingFor(location, q.date);
  if (!opening) return { ok: true, value: [] };
  const { staff, resources } = dayState(ctx, location, q.date);
  const qualified = ctx.store.staffAt(ctx.tenantId, location.id).filter((s) => canDoAll(s, q.serviceIds));
  const slots = findSlots({
    service: combo.def,
    opening: [opening],
    staff: qualified.map((s) => staff.get(s.id)!).filter((s) => !q.staffId || s.id === q.staffId),
    resources,
    stepMinutes: location.slotStepMinutes,
    preferredStaffId: q.staffId ?? null,
    notBefore: q.channel === 'online' ? ctx.now + ONLINE_LEAD_MINUTES * MINUTE : ctx.now - 24 * 60 * MINUTE,
  });
  return { ok: true, value: slots.map((s) => ({ start: iso(s.start), end: iso(s.end), staffId: s.staffId })) };
}

function localDate(location: Location, ms: number): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: location.timeZone }).format(ms);
}

function suggestAfter(ctx: Ctx, location: Location, serviceIds: readonly string[], staffId: string, start: number, channel: 'internal' | 'online'): SlotDto | undefined {
  const res = availability(ctx, location, { serviceIds, staffId, date: localDate(location, start), channel });
  if (!res.ok) return undefined;
  // Nearest free time to the one requested (before or after).
  let best: SlotDto | undefined;
  for (const s of res.value) {
    if (!best || Math.abs(Date.parse(s.start) - start) < Math.abs(Date.parse(best.start) - start)) best = s;
  }
  return best;
}

interface PlaceRequest {
  location: Location;
  serviceIds: readonly string[];
  staffId: string;
  start: number;
  channel: 'internal' | 'online';
  excludeBookingId?: string;
}

function planBooking(ctx: Ctx, req: PlaceRequest) {
  const { location } = req;
  const combo = resolveServices(ctx, location, req.serviceIds, req.channel);
  const staffRow = ctx.store.staffOf(ctx.tenantId).find((s) => s.id === req.staffId);
  if (!combo || !staffRow) return { ok: false as const, status: 404 as const, error: 'not_found' };
  if (!staffRow.schedules[location.id]) {
    return { ok: false as const, status: 409 as const, error: 'slot_unavailable', reason: 'not_at_location' as const };
  }
  if (!canDoAll(staffRow, req.serviceIds)) {
    return { ok: false as const, status: 409 as const, error: 'slot_unavailable', reason: 'not_qualified' as const };
  }
  const date = localDate(location, req.start);
  const { staff, resources } = dayState(ctx, location, date, req.excludeBookingId);
  if (req.channel === 'online') {
    const opening = openingFor(location, date);
    const end = req.start + totalMinutes(combo.def) * MINUTE;
    if (!opening || req.start < opening.start || end > opening.end) {
      return { ok: false as const, status: 409 as const, error: 'slot_unavailable', reason: 'outside_opening_hours' as const };
    }
  }
  const res = place({
    service: combo.def,
    start: req.start,
    staff: staff.get(staffRow.id)!,
    resources,
    ...(req.channel === 'online' ? { notBefore: ctx.now + ONLINE_LEAD_MINUTES * MINUTE } : {}),
  });
  if (!res.ok) {
    return {
      ok: false as const, status: 409 as const, error: 'slot_unavailable', reason: res.reason,
      suggestion: suggestAfter(ctx, location, req.serviceIds, staffRow.id, req.start, req.channel),
    };
  }
  return { ok: true as const, combo, location, placement: res };
}

export function createBooking(
  ctx: Ctx,
  req: {
    location: Location; serviceIds: readonly string[]; staffId: string; start: number; channel: 'internal' | 'online';
    customer?: { name: string; phone?: string | undefined; email?: string | undefined };
    note?: string | undefined; asHold?: boolean;
  },
): Result<Booking> {
  const plan = planBooking(ctx, req);
  if (!plan.ok) return plan;
  const customer = req.customer
    ? ctx.store.findOrCreateCustomer(ctx.tenantId, { id: uuidv7(ctx.now), ...req.customer })
    : null;
  const id = uuidv7(ctx.now);
  const booking: Booking = {
    tenantId: ctx.tenantId, id, locationId: plan.location.id, customerId: customer?.id ?? '', serviceIds: plan.combo.orderedIds,
    staffId: req.staffId, channel: req.channel, status: req.asHold ? 'held' : 'booked',
    start: plan.placement.start, end: plan.placement.end, price: plan.combo.price,
    // Prepayment rules apply to online bookings; staff decide in the salon.
    prepaymentRequired: req.channel === 'online' ? plan.combo.prepayment : money(0), prepaymentPaid: money(0), note: req.note ?? null,
    holdExpiresAt: req.asHold ? ctx.now + HOLD_MINUTES * MINUTE : null, version: 1,
    segments: plan.placement.segments.map((s) => ({
      id: uuidv7(ctx.now), position: s.index, label: s.label, start: s.start, end: s.end,
      blocksStaff: s.blocksStaff, staffId: s.staffId, resourceId: s.resourceId, serviceId: s.serviceId,
    })),
  };
  try {
    ctx.store.commitBooking(booking, ctx.now);
  } catch (e) {
    if (e instanceof SlotTakenError) {
      return { ok: false, status: 409, error: 'slot_taken', reason: e.kind === 'staff' ? 'staff_busy' : 'resource_unavailable' };
    }
    throw e;
  }
  if (!req.asHold) afterBooked(ctx, booking);
  audit(ctx, req.asHold ? 'booking.hold' : 'booking.create', booking.id, null, booking);
  return { ok: true, value: booking };
}

export function moveBooking(ctx: Ctx, id: string, req: { staffId: string; start: number; version: number }): Result<Booking> {
  const current = ctx.store.booking(ctx.tenantId, id);
  if (!current) return { ok: false, status: 404, error: 'not_found' };
  if (current.version !== req.version) return { ok: false, status: 409, error: 'conflict', reason: 'version_conflict' };
  const location = ctx.store.location(ctx.tenantId, current.locationId)!;
  const plan = planBooking(ctx, { location, serviceIds: current.serviceIds, staffId: req.staffId, start: req.start, channel: 'internal', excludeBookingId: id });
  if (!plan.ok) return plan;
  const before = structuredClone(current);
  const next: Booking = {
    ...current, staffId: req.staffId, start: plan.placement.start, end: plan.placement.end, version: current.version + 1,
    segments: plan.placement.segments.map((s) => ({
      id: uuidv7(ctx.now), position: s.index, label: s.label, start: s.start, end: s.end,
      blocksStaff: s.blocksStaff, staffId: s.staffId, resourceId: s.resourceId, serviceId: s.serviceId,
    })),
  };
  try {
    ctx.store.commitBooking(next, ctx.now, req.version);
  } catch (e) {
    if (e instanceof VersionConflictError) return { ok: false, status: 409, error: 'conflict', reason: 'version_conflict' };
    if (e instanceof SlotTakenError) return { ok: false, status: 409, error: 'slot_taken', reason: 'staff_busy' };
    throw e;
  }
  enqueue(ctx, 'notifications.booking_moved', { bookingId: id });
  audit(ctx, 'booking.move', id, before, next);
  return { ok: true, value: next };
}

export function cancelBooking(ctx: Ctx, id: string): Result<Booking> {
  const current = ctx.store.booking(ctx.tenantId, id);
  if (!current) return { ok: false, status: 404, error: 'not_found' };
  // A sold visit is never cancelled; it is credited (append-only, rule 7).
  if (current.status === 'completed' || current.status === 'no_show') return { ok: false, status: 409, error: 'booking_closed' };
  const before = structuredClone(current);
  // Cancelled by the salon: any deposit is paid back. (Customer cancellation rules come with the policy settings.)
  const refunded = refundDeposits(ctx, current);
  if (!refunded.ok) return { ok: false, status: 422, error: refunded.error };
  const next: Booking = { ...current, status: 'cancelled', version: current.version + 1 };
  ctx.store.commitBooking(next, ctx.now);
  enqueue(ctx, 'notifications.booking_cancelled', { bookingId: id });
  enqueue(ctx, 'waitlist.slot_released', { bookingId: id });
  audit(ctx, 'booking.cancel', id, before, next);
  return { ok: true, value: next };
}

export function confirmHold(
  ctx: Ctx,
  holdId: string,
  req: {
    customer: { name: string; phone: string; email?: string | undefined }; note?: string | undefined; marketingConsent: boolean;
    payment?: { method: 'test_card' } | undefined;
    /** Pay the whole booking now instead of only what the services require. */
    payFull?: boolean | undefined;
  },
): Result<Booking> {
  const hold = ctx.store.booking(ctx.tenantId, holdId);
  if (!hold || hold.status !== 'held') return { ok: false, status: 404, error: 'hold_not_found' };
  if ((hold.holdExpiresAt ?? 0) <= ctx.now) return { ok: false, status: 409, error: 'hold_expired' };
  let paid = hold.prepaymentPaid;
  const toPay = req.payFull ? hold.price : hold.prepaymentRequired;
  if (toPay.amount > paid.amount) {
    if (!req.payment) return { ok: false, status: 422, error: 'payment_required' };
    // Payment + journal entry: Dr online clearing / Cr customer prepayments (a liability until the visit).
    const result = recordOnlinePrepayment(ctx, hold, ctx.now, money(toPay.amount - paid.amount));
    if (!result.ok) return { ok: false, status: 422, error: result.error };
    paid = result.value.amount;
  }
  const customer = ctx.store.findOrCreateCustomer(ctx.tenantId, { id: uuidv7(ctx.now), ...req.customer });
  const next: Booking = {
    ...hold, status: 'booked', customerId: customer.id, note: req.note ?? null, holdExpiresAt: null, version: hold.version + 1,
    prepaymentPaid: paid,
  };
  ctx.store.commitBooking(next, ctx.now);
  enqueue(ctx, 'crm.consents_recorded', {
    customerId: customer.id, terms: true, marketing: req.marketingConsent, textVersion: 'demo-1', source: 'online_booking',
  });
  afterBooked(ctx, next);
  audit(ctx, 'booking.confirm_online', next.id, hold, next);
  return { ok: true, value: next };
}

/** Side effects never run inline: they go to the outbox (rule 5 in CLAUDE.md). */
function afterBooked(ctx: Ctx, b: Booking) {
  enqueue(ctx, 'notifications.booking_confirmed', { bookingId: b.id });
  enqueue(ctx, 'notifications.schedule_reminder', { bookingId: b.id, at: b.start - 24 * 60 * MINUTE });
}

function enqueue(ctx: Ctx, topic: string, payload: unknown) {
  ctx.store.outbox.push({ tenantId: ctx.tenantId, id: uuidv7(ctx.now), topic, payload, createdAt: ctx.now });
}

function audit(ctx: Ctx, action: string, entityId: string, before: unknown, after: unknown) {
  ctx.store.audit.push({ tenantId: ctx.tenantId, id: uuidv7(ctx.now), at: ctx.now, actor: ctx.actor, action, entity: 'booking', entityId, before, after });
}
