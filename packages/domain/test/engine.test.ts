import { describe, expect, it } from 'vitest';
import { findSlots, localToEpoch, place, type ResourceState, type ServiceDef, type StaffState } from '../src';

const TZ = 'Europe/Copenhagen';
const DATE = '2026-12-07';
const at = (hhmm: string, date = DATE) => {
  const [h, m] = hhmm.split(':').map(Number);
  return localToEpoch(date, h! * 60 + m!, TZ);
};

const colourAndCut: ServiceDef = {
  id: 'colour',
  segments: [
    { label: 'Påføring af farve', minutes: 30, blocksStaff: true, resourceType: 'chair' },
    { label: 'Trækketid', minutes: 40, blocksStaff: false, resourceType: 'chair' },
    { label: 'Udskylning', minutes: 15, blocksStaff: true, resourceType: 'wash' },
    { label: 'Klipning', minutes: 30, blocksStaff: true, resourceType: 'chair' },
  ],
};
const mensCut: ServiceDef = {
  id: 'mens',
  segments: [{ label: 'Herreklip', minutes: 30, blocksStaff: true, resourceType: 'chair' }],
};

const resources: ResourceState[] = [
  { id: 'chair-1', type: 'chair', busy: [] },
  { id: 'chair-2', type: 'chair', busy: [] },
  { id: 'wash-1', type: 'wash', busy: [] },
];
const anna = (busy: StaffState['busy'] = []): StaffState => ({
  id: 'anna',
  working: [{ start: at('09:00'), end: at('17:00') }],
  busy,
});

describe('place()', () => {
  it('places all four segments of a colour service and keeps the same chair', () => {
    const res = place({ service: colourAndCut, start: at('10:00'), staff: anna(), resources });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.segments.map((s) => s.resourceId)).toEqual(['chair-1', 'chair-1', 'wash-1', 'chair-1']);
    expect(res.segments[1]!.staffId).toBeNull(); // processing time frees the stylist
    expect(res.end).toBe(at('11:55'));
  });

  it('lets the stylist take a men’s cut during the processing time', () => {
    const colour = place({ service: colourAndCut, start: at('10:00'), staff: anna(), resources });
    if (!colour.ok) throw new Error('expected ok');
    const busy = colour.segments.filter((s) => s.blocksStaff).map(({ start, end }) => ({ start, end }));
    const chairsBusy = resources.map((r) => ({
      ...r,
      busy: colour.segments.filter((s) => s.resourceId === r.id).map(({ start, end }) => ({ start, end })),
    }));
    const cut = place({ service: mensCut, start: at('10:30'), staff: anna(busy), resources: chairsBusy });
    expect(cut.ok).toBe(true);
    if (cut.ok) expect(cut.segments[0]!.resourceId).toBe('chair-2');
    // …but not one that runs into the rinse at 11:10
    const tooLong = place({ service: mensCut, start: at('10:45'), staff: anna(busy), resources: chairsBusy });
    expect(tooLong).toEqual({ ok: false, reason: 'staff_busy', segmentIndex: 0 });
  });

  it('explains why a time is not available', () => {
    expect(place({ service: mensCut, start: at('08:30'), staff: anna(), resources })).toMatchObject({
      ok: false,
      reason: 'outside_working_hours',
    });
    const noWash = resources.filter((r) => r.type !== 'wash');
    expect(place({ service: colourAndCut, start: at('10:00'), staff: anna(), resources: noWash })).toMatchObject({
      ok: false,
      reason: 'resource_unavailable',
      segmentIndex: 2,
    });
  });

  it('allows overrides outside working hours but never overlap', () => {
    const busy = [{ start: at('16:45'), end: at('17:30') }];
    expect(
      place({ service: mensCut, start: at('17:00'), staff: anna(busy), resources, allowOutsideWorkingHours: true }),
    ).toMatchObject({ ok: false, reason: 'staff_busy' });
    expect(
      place({ service: mensCut, start: at('17:30'), staff: anna(busy), resources, allowOutsideWorkingHours: true }).ok,
    ).toBe(true);
  });
});

describe('findSlots()', () => {
  it('never returns a slot that place() would reject (randomised)', () => {
    let seed = 42;
    const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
    for (let run = 0; run < 200; run++) {
      const busy = Array.from({ length: 4 }, () => {
        const s = at('09:00') + Math.floor(rnd() * 32) * 15 * 60_000;
        return { start: s, end: s + (15 + Math.floor(rnd() * 4) * 15) * 60_000 };
      });
      const staff = anna(busy);
      const slots = findSlots({
        service: colourAndCut,
        opening: [{ start: at('09:00'), end: at('18:00') }],
        staff: [staff],
        resources,
      });
      for (const slot of slots) {
        expect(place({ service: colourAndCut, start: slot.start, staff, resources }).ok).toBe(true);
        for (const seg of slot.segments.filter((s) => s.blocksStaff)) {
          expect(busy.some((b) => b.start < seg.end && seg.start < b.end)).toBe(false);
        }
      }
    }
  });

  it('prefers the slot that avoids leaving unusable gaps (smart gap filling)', () => {
    const mikkel: StaffState = {
      id: 'mikkel',
      working: [{ start: at('09:00'), end: at('17:00') }],
      busy: [{ start: at('09:00'), end: at('10:00') }],
    };
    const sofie: StaffState = { id: 'sofie', working: [{ start: at('09:00'), end: at('17:00') }], busy: [] };
    const slots = findSlots({
      service: mensCut,
      opening: [{ start: at('09:00'), end: at('17:00') }],
      staff: [sofie, mikkel],
      resources,
    });
    const tenOClock = slots.find((s) => s.start === at('10:00'));
    expect(tenOClock?.staffId).toBe('mikkel'); // fills right after Mikkel's booking
    const quarterPast = slots.find((s) => s.start === at('10:15'));
    expect(quarterPast?.staffId).toBe('sofie'); // with Mikkel it would leave a 15-min hole
  });

  it('handles the DST change (25-hour day) correctly', () => {
    const date = '2026-10-25'; // clocks go back 03:00 → 02:00 in Copenhagen
    const open = { start: localToEpoch(date, 9 * 60, TZ), end: localToEpoch(date, 17 * 60, TZ) };
    expect(open.end - open.start).toBe(8 * 3_600_000);
    const slots = findSlots({
      service: mensCut,
      opening: [open],
      staff: [{ id: 'a', working: [open], busy: [] }],
      resources,
      stepMinutes: 30,
    });
    expect(slots).toHaveLength(16);
    expect(slots[0]!.start).toBe(Date.parse('2026-10-25T08:00:00Z'));
  });
});

describe('combineServices()', () => {
  it('orders colour before cut and keeps processing time free for the stylist', async () => {
    const { combineServices } = await import('../src');
    const cut = { id: 'cut', comboPosition: 20, segments: [{ label: 'Klip', minutes: 45, blocksStaff: true, resourceType: 'chair' }] };
    const roots = {
      id: 'roots',
      comboPosition: 10,
      segments: [
        { label: 'Bundfarve', minutes: 25, blocksStaff: true, resourceType: 'chair' },
        { label: 'Trækketid', minutes: 35, blocksStaff: false, resourceType: 'chair' },
        { label: 'Udskylning', minutes: 15, blocksStaff: true, resourceType: 'wash' },
      ],
    };
    const combo = combineServices([cut, roots]); // client picked the cut first
    expect(combo.segments.map((s) => s.label)).toEqual(['Bundfarve', 'Trækketid', 'Udskylning', 'Klip']);
    expect(combo.segments.map((s) => s.serviceId)).toEqual(['roots', 'roots', 'roots', 'cut']);
    const res = place({ service: combo, start: at('10:00'), staff: anna(), resources });
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.end).toBe(at('12:00'));
      expect(res.segments[1]!.staffId).toBeNull();
    }
  });
});
