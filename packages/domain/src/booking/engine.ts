import { MINUTE } from '../time';
import { anyOverlap, covers, normalize, subtractIntervals, type Interval } from './intervals';

/**
 * A service consists of ordered segments. Each segment says what it occupies:
 * - the staff member (active time) or not (processing time, "trækketid"),
 * - optionally a resource of a given type (chair, wash basin, climazone …),
 * - the client is always occupied.
 */
export interface ServiceSegmentDef {
  label: string;
  minutes: number;
  blocksStaff: boolean;
  resourceType: string | null;
  /** Set when the segment comes from a combined booking (several services). */
  serviceId?: string;
}

export interface ServiceDef {
  id: string;
  segments: readonly ServiceSegmentDef[];
}

/** A service as it takes part in a combination: `comboPosition` orders it (colour before cut). */
export interface ComboService extends ServiceDef {
  comboPosition: number;
}

/**
 * Combines several services booked together by the same client into one
 * sequential plan. The client is busy throughout, so segments follow each
 * other; ordering is by `comboPosition` (e.g. colour 10, cut 20, styling 40),
 * then by the order the client chose. Processing time inside each service is
 * kept, so the stylist is still free for others during it.
 */
export function combineServices(services: readonly ComboService[]): ServiceDef {
  if (services.length === 0) throw new Error('At least one service is required');
  const ordered = services
    .map((s, i) => ({ s, i }))
    .sort((a, b) => a.s.comboPosition - b.s.comboPosition || a.i - b.i)
    .map(({ s }) => s);
  return {
    id: ordered.map((s) => s.id).join('+'),
    segments: ordered.flatMap((s) => s.segments.map((seg) => ({ ...seg, serviceId: s.id }))),
  };
}

export interface StaffState {
  id: string;
  /** Working time for the day (schedule minus absence), epoch ms. */
  working: readonly Interval[];
  /** Intervals where the staff member is already occupied (active segments, holds, breaks). */
  busy: readonly Interval[];
}

export interface ResourceState {
  id: string;
  type: string;
  busy: readonly Interval[];
}

export interface PlacedSegment {
  index: number;
  label: string;
  start: number;
  end: number;
  blocksStaff: boolean;
  staffId: string | null;
  resourceId: string | null;
  resourceType: string | null;
  serviceId: string | null;
}

export type ConflictReason =
  | 'outside_working_hours'
  | 'staff_busy'
  | 'resource_unavailable'
  | 'client_busy'
  | 'in_past';

export type PlacementResult =
  | { ok: true; staffId: string; segments: PlacedSegment[]; start: number; end: number }
  | { ok: false; reason: ConflictReason; segmentIndex: number };

export function totalMinutes(service: ServiceDef): number {
  return service.segments.reduce((acc, s) => acc + s.minutes, 0);
}

export function activeMinutes(service: ServiceDef): number {
  return service.segments.filter((s) => s.blocksStaff).reduce((acc, s) => acc + s.minutes, 0);
}

/** The bare timeline of a service started at `start` (no allocation). */
export function timeline(service: ServiceDef, start: number): Array<ServiceSegmentDef & Interval & { index: number }> {
  let cursor = start;
  return service.segments.map((seg, index) => {
    const iv = { start: cursor, end: cursor + seg.minutes * MINUTE };
    cursor = iv.end;
    return { ...seg, ...iv, index };
  });
}

export interface PlaceInput {
  service: ServiceDef;
  start: number;
  staff: StaffState;
  resources: readonly ResourceState[];
  /** Other intervals where this client is already booked (if known). */
  clientBusy?: readonly Interval[];
  /** Earliest allowed start (e.g. now + lead time). */
  notBefore?: number;
  /** Staff override (`calendar.override`): allow booking outside working hours. Overlap is never allowed. */
  allowOutsideWorkingHours?: boolean;
}

/**
 * Tries to place every segment of a service starting at `start` with a given
 * staff member. Segments that occupy the staff member must lie inside working
 * time and must not overlap existing busy time. Resource segments get the
 * first free resource of the required type, preferring the one already used by
 * this booking (the client keeps the same chair).
 *
 * This is the in-memory mirror of the database exclusion constraints; the
 * database remains the final authority when writing.
 */
export function place(input: PlaceInput): PlacementResult {
  const { service, start, staff, resources } = input;
  if (input.notBefore !== undefined && start < input.notBefore) {
    return { ok: false, reason: 'in_past', segmentIndex: 0 };
  }
  const working = normalize(staff.working);
  const staffBusy = normalize(staff.busy);
  const clientBusy = normalize(input.clientBusy ?? []);
  const usedByThisBooking = new Map<string, Interval[]>();
  const placed: PlacedSegment[] = [];
  const lastResourceByType = new Map<string, string>();

  for (const seg of timeline(service, start)) {
    const iv = { start: seg.start, end: seg.end };
    if (anyOverlap(clientBusy, iv)) return { ok: false, reason: 'client_busy', segmentIndex: seg.index };
    if (seg.blocksStaff) {
      if (!input.allowOutsideWorkingHours && !covers(working, iv)) {
        return { ok: false, reason: 'outside_working_hours', segmentIndex: seg.index };
      }
      if (anyOverlap(staffBusy, iv)) return { ok: false, reason: 'staff_busy', segmentIndex: seg.index };
    }
    let resourceId: string | null = null;
    if (seg.resourceType) {
      const candidates = resources.filter((r) => r.type === seg.resourceType);
      const preferred = lastResourceByType.get(seg.resourceType);
      candidates.sort((a, b) => (a.id === preferred ? -1 : b.id === preferred ? 1 : 0));
      const free = candidates.find(
        (r) => !anyOverlap(r.busy, iv) && !anyOverlap(usedByThisBooking.get(r.id) ?? [], iv),
      );
      if (!free) return { ok: false, reason: 'resource_unavailable', segmentIndex: seg.index };
      resourceId = free.id;
      lastResourceByType.set(seg.resourceType, free.id);
      usedByThisBooking.set(free.id, [...(usedByThisBooking.get(free.id) ?? []), iv]);
    }
    placed.push({
      index: seg.index,
      label: seg.label,
      start: seg.start,
      end: seg.end,
      blocksStaff: seg.blocksStaff,
      staffId: seg.blocksStaff ? staff.id : null,
      resourceId,
      resourceType: seg.resourceType,
      serviceId: seg.serviceId ?? null,
    });
  }
  const last = placed[placed.length - 1];
  return { ok: true, staffId: staff.id, segments: placed, start, end: last ? last.end : start };
}

export interface SlotSearchInput {
  service: ServiceDef;
  /** Opening hours of the location for the day. */
  opening: readonly Interval[];
  /** Staff members qualified for the service. */
  staff: readonly StaffState[];
  resources: readonly ResourceState[];
  stepMinutes?: number;
  preferredStaffId?: string | null;
  notBefore?: number;
  /** Fragments of free staff time shorter than this are considered wasted (gap filling). */
  minUsefulGapMinutes?: number;
}

export interface Slot {
  start: number;
  end: number;
  staffId: string;
  segments: PlacedSegment[];
  /** Lower is better: minutes of unusable gaps the booking would leave behind. */
  gapPenalty: number;
}

/**
 * Wasted minutes: free fragments of the staff member's day that become shorter
 * than `minUseful` once the booking's active segments are removed.
 */
export function gapPenalty(staff: StaffState, placedActive: readonly Interval[], minUsefulMinutes: number): number {
  const before = subtractIntervals(staff.working, staff.busy);
  const after = subtractIntervals(before, placedActive);
  const waste = (list: Interval[]) =>
    list
      .map((i) => (i.end - i.start) / MINUTE)
      .filter((m) => m < minUsefulMinutes)
      .reduce((a, b) => a + b, 0);
  return Math.max(0, waste(after) - waste(before));
}

/**
 * Finds bookable start times. For each candidate start the engine tries every
 * qualified staff member (preferred first) and keeps the best placement:
 * preferred staff, then fewest wasted gap-minutes, then the least busy staff.
 */
export function findSlots(input: SlotSearchInput): Slot[] {
  const step = (input.stepMinutes ?? 15) * MINUTE;
  const minGap = input.minUsefulGapMinutes ?? 30;
  const duration = totalMinutes(input.service) * MINUTE;
  const slots: Slot[] = [];
  const staffOrder = [...input.staff];
  const busyMinutes = (s: StaffState) => s.busy.reduce((a, i) => a + (i.end - i.start), 0);

  for (const open of normalize(input.opening)) {
    // Align candidates to the step grid from the opening time.
    for (let start = open.start; start + duration <= open.end; start += step) {
      let best: Slot | null = null;
      let bestRank: [number, number, number] | null = null;
      for (const staff of staffOrder) {
        if (input.preferredStaffId && staff.id !== input.preferredStaffId) continue;
        const res = place({
          service: input.service,
          start,
          staff,
          resources: input.resources,
          ...(input.notBefore !== undefined ? { notBefore: input.notBefore } : {}),
        });
        if (!res.ok) continue;
        const active = res.segments.filter((s) => s.blocksStaff).map((s) => ({ start: s.start, end: s.end }));
        const penalty = gapPenalty(staff, active, minGap);
        const rank: [number, number, number] = [
          staff.id === input.preferredStaffId ? 0 : 1,
          penalty,
          busyMinutes(staff) * -1, // prefer a staff member who already has a fuller day → compact days
        ];
        if (!bestRank || compareRank(rank, bestRank) < 0) {
          bestRank = rank;
          best = { start, end: res.end, staffId: staff.id, segments: res.segments, gapPenalty: penalty };
        }
      }
      if (best) slots.push(best);
    }
  }
  return slots;
}

function compareRank(a: readonly number[], b: readonly number[]): number {
  for (let i = 0; i < a.length; i++) {
    const d = (a[i] ?? 0) - (b[i] ?? 0);
    if (d !== 0) return d;
  }
  return 0;
}
