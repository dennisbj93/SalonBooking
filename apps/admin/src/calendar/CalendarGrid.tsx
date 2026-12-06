import type { BookingDto, CalendarDayDto } from '@lightbook/contracts';
import { t } from '@lightbook/i18n';
import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { Icon } from '../Icon';
import { fmtTime, hhmm, minutesInZone } from '../lib/time';

const PX_PER_MIN = 1.8;
const SNAP = 15;
const DRAG_THRESHOLD = 4;
/** On touch screens a booking is moved after a long press; a normal swipe scrolls the calendar. */
const LONG_PRESS_MS = 380;

export interface MoveIntent {
  booking: BookingDto;
  staffId: string;
  start: number;
}

interface Props {
  data: CalendarDayDto;
  isToday: boolean;
  selectedId: string | null;
  onSelect: (id: string) => void;
  onEmptyClick: (staffId: string, minutes: number) => void;
  onMove: (intent: MoveIntent) => void;
}

interface DragState {
  booking: BookingDto;
  pointerId: number;
  originX: number;
  originY: number;
  deltaMin: number;
  columnIndex: number;
  originColumn: number;
  moved: boolean;
}

export function CalendarGrid({ data, isToday, selectedId, onSelect, onEmptyClick, onMove }: Props) {
  const tz = data.location.timeZone;
  const columnsRef = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<DragState | null>(null);
  const gridRef = useRef<HTMLDivElement>(null);
  const press = useRef<{ booking: BookingDto; pointerId: number; x: number; y: number; timer: number } | null>(null);
  const dragRef = useRef(drag);
  dragRef.current = drag;

  // While a touch drag is active, stop the page from scrolling (needs a non-passive listener).
  useEffect(() => {
    const el = gridRef.current;
    if (!el) return;
    const block = (e: TouchEvent) => { if (dragRef.current) e.preventDefault(); };
    el.addEventListener('touchmove', block, { passive: false });
    return () => el.removeEventListener('touchmove', block);
  }, []);
  const [nowMin, setNowMin] = useState(() => minutesInZone(Date.now(), tz));

  useEffect(() => {
    const id = setInterval(() => setNowMin(minutesInZone(Date.now(), tz)), 60_000);
    return () => clearInterval(id);
  }, [tz]);

  const range = useMemo(() => {
    if (!data.opening) return { start: 9 * 60, end: 18 * 60 };
    const open = minutesInZone(data.opening.start, tz);
    const close = minutesInZone(data.opening.end, tz);
    return { start: Math.floor((open - 30) / 60) * 60, end: Math.ceil((close + 30) / 60) * 60 };
  }, [data.opening, tz]);

  const hours = useMemo(() => {
    const out: number[] = [];
    for (let m = range.start; m < range.end; m += 60) out.push(m);
    return out;
  }, [range]);

  const height = (range.end - range.start) * PX_PER_MIN;
  const y = (iso: string) => (minutesInZone(iso, tz) - range.start) * PX_PER_MIN;

  function columnAt(clientX: number): number {
    const el = columnsRef.current;
    if (!el) return 0;
    const rect = el.getBoundingClientRect();
    const width = rect.width / data.staff.length;
    return Math.max(0, Math.min(data.staff.length - 1, Math.floor((clientX - rect.left) / width)));
  }

  function startDrag(booking: BookingDto, pointerId: number, x: number, y: number) {
    const col = data.staff.findIndex((s) => s.id === booking.staffId);
    setDrag({ booking, pointerId, originX: x, originY: y, deltaMin: 0, columnIndex: col, originColumn: col, moved: false });
  }

  function onBookingPointerDown(e: ReactPointerEvent, booking: BookingDto) {
    if (e.button !== 0 || booking.status === 'held') return;
    e.stopPropagation();
    if (e.pointerType === 'touch') {
      const { pointerId, clientX, clientY } = e;
      const timer = window.setTimeout(() => {
        press.current = null;
        navigator.vibrate?.(15);
        startDrag(booking, pointerId, clientX, clientY);
      }, LONG_PRESS_MS);
      press.current = { booking, pointerId, x: clientX, y: clientY, timer };
      return;
    }
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    const col = data.staff.findIndex((s) => s.id === booking.staffId);
    setDrag({ booking, pointerId: e.pointerId, originX: e.clientX, originY: e.clientY, deltaMin: 0, columnIndex: col, originColumn: col, moved: false });
  }

  function cancelPress() {
    if (press.current) window.clearTimeout(press.current.timer);
    press.current = null;
  }

  function onPointerMove(e: ReactPointerEvent) {
    const p = press.current;
    if (p && e.pointerId === p.pointerId && Math.hypot(e.clientX - p.x, e.clientY - p.y) > 8) cancelPress(); // it's a scroll
    if (!drag || e.pointerId !== drag.pointerId) return;
    const dx = e.clientX - drag.originX;
    const dy = e.clientY - drag.originY;
    const moved = drag.moved || Math.hypot(dx, dy) > DRAG_THRESHOLD;
    setDrag({ ...drag, moved, deltaMin: Math.round(dy / PX_PER_MIN / SNAP) * SNAP, columnIndex: moved ? columnAt(e.clientX) : drag.originColumn });
  }

  function onPointerUp(e: ReactPointerEvent) {
    const p = press.current;
    if (p && e.pointerId === p.pointerId) {
      cancelPress();
      return onSelect(p.booking.id); // a tap opens the booking
    }
    if (!drag || e.pointerId !== drag.pointerId) return;
    const d = drag;
    setDrag(null);
    if (!d.moved) return onSelect(d.booking.id);
    const staffId = data.staff[d.columnIndex]!.id;
    if (d.deltaMin === 0 && staffId === d.booking.staffId) return;
    onMove({ booking: d.booking, staffId, start: Date.parse(d.booking.start) + d.deltaMin * 60_000 });
  }

  function onColumnClick(e: React.MouseEvent<HTMLDivElement>, staffId: string) {
    if ((e.target as HTMLElement).closest('.seg')) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const minutes = range.start + Math.floor((e.clientY - rect.top) / PX_PER_MIN / SNAP) * SNAP;
    onEmptyClick(staffId, minutes);
  }

  return (
    <div className={`grid${drag ? ' is-dragging' : ''}`} ref={gridRef} onPointerMove={onPointerMove} onPointerUp={onPointerUp}
      onPointerCancel={() => { cancelPress(); setDrag(null); }}>
      <div className="grid__head" style={{ ['--cols' as string]: data.staff.length }}>
        <div className="grid__corner" />
        {data.staff.map((s) => {
          const count = data.bookings.filter((b) => b.staffId === s.id && b.status !== 'cancelled').length;
          return (
            <div key={s.id} className="staff-head">
              <span className="avatar" style={{ background: s.color }}>{s.initials}</span>
              <div>
                <div className="staff-head__name">{s.displayName}</div>
                <div className="staff-head__meta">
                  {s.working.length ? `${s.title} · ${t('calendar.bookingsCount', { count })}` : t('calendar.notWorking')}
                </div>
              </div>
            </div>
          );
        })}
      </div>

      <div className="grid__body">
        <div className="gutter" style={{ height }}>
          {hours.map((m) => (
            <div key={m} className="gutter__hour" style={{ top: (m - range.start) * PX_PER_MIN }}>{hhmm(m)}</div>
          ))}
        </div>

        <div className="columns" ref={columnsRef} style={{ height, gridTemplateColumns: `repeat(${data.staff.length}, minmax(180px, 1fr))` }}>
          {data.staff.map((s, colIndex) => {
            const bookings = data.bookings.filter((b) => b.staffId === s.id && b.status !== 'cancelled');
            const processing = bookings.flatMap((b) => b.segments.filter((x) => !x.blocksStaff).map((x) => ({ ...x, bookingId: b.id })));
            const nested = (b: BookingDto) =>
              processing.some((p) => p.bookingId !== b.id && Date.parse(p.start) < Date.parse(b.end) && Date.parse(b.start) < Date.parse(p.end));
            return (
              <div key={s.id} className="column" onClick={(e) => onColumnClick(e, s.id)}>
                {/* Non-working time */}
                {offIntervals(s.working.map((w) => [minutesInZone(w.start, tz), minutesInZone(w.end, tz)]), range).map(([a, b]) => (
                  <div key={a} className="off" style={{ top: (a - range.start) * PX_PER_MIN, height: (b - a) * PX_PER_MIN }} />
                ))}
                {hours.map((m) => (
                  <div key={m} className="hourline" style={{ top: (m - range.start) * PX_PER_MIN }} />
                ))}
                {bookings.map((b) => (
                  <BookingBlock
                    key={b.id}
                    booking={b}
                    services={b.serviceIds.map((id) => data.services.find((x) => x.id === id)).filter((x) => x !== undefined)}
                    tz={tz}
                    y={y}
                    nested={nested(b)}
                    selected={selectedId === b.id}
                    dragging={drag?.booking.id === b.id && drag.moved}
                    onPointerDown={(e) => onBookingPointerDown(e, b)}
                  />
                ))}
                {drag?.moved && drag.columnIndex === colIndex && (
                  <DragGhost booking={drag.booking} deltaMin={drag.deltaMin} tz={tz} y={y} />
                )}
              </div>
            );
          })}
          {isToday && nowMin > range.start && nowMin < range.end && (
            <div className="nowline" style={{ top: (nowMin - range.start) * PX_PER_MIN }}>
              <span>{hhmm(nowMin)}</span>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function offIntervals(working: Array<[number, number]>, range: { start: number; end: number }): Array<[number, number]> {
  if (!working.length) return [[range.start, range.end]];
  const out: Array<[number, number]> = [];
  let cursor = range.start;
  for (const [a, b] of [...working].sort((x, y) => x[0] - y[0])) {
    if (a > cursor) out.push([cursor, a]);
    cursor = Math.max(cursor, b);
  }
  if (cursor < range.end) out.push([cursor, range.end]);
  return out;
}

interface BlockProps {
  booking: BookingDto;
  services: Array<CalendarDayDto['services'][number]>;
  tz: string;
  y: (iso: string) => number;
  nested: boolean;
  selected: boolean;
  dragging: boolean;
  onPointerDown: (e: ReactPointerEvent) => void;
}

function BookingBlock({ booking, services, tz, y, nested, selected, dragging, onPointerDown }: BlockProps) {
  const colorOf = (serviceId: string | null) =>
    services.find((s) => s.id === serviceId)?.color ?? services[0]?.color ?? '#c9b8a6';
  const serviceNames = services.map((s) => s.name).join(' + ');
  const prepaid = booking.payment.status === 'paid';
  // Consecutive active segments are drawn as one card with thin dividers; processing time on its own.
  const groups: Array<typeof booking.segments> = [];
  for (const seg of booking.segments) {
    const last = groups[groups.length - 1];
    if (last && last[0]!.blocksStaff && seg.blocksStaff) last.push(seg);
    else groups.push([seg]);
  }
  const firstActive = groups.find((g) => g[0]!.blocksStaff) ?? groups[0];
  return (
    <>
      {groups.map((group) => {
        const first = group[0]!;
        const lastSeg = group[group.length - 1]!;
        const top = y(first.start);
        const h = y(lastSeg.end) - top;
        const active = first.blocksStaff;
        const isMain = group === firstActive;
        const compact = h < 44;
        const cls = [
          'seg',
          active ? 'seg--active' : 'seg--processing',
          nested && active ? 'seg--nested' : '',
          selected ? 'is-selected' : '',
          dragging ? 'is-dragging' : '',
          booking.status === 'held' ? 'seg--held' : '',
          booking.status === 'no_show' ? 'seg--noshow' : '',
          compact ? 'seg--compact' : '',
        ].join(' ');
        const title = group
          .map((sg) => `${sg.label} ${fmtTime(sg.start, tz)}–${fmtTime(sg.end, tz)}${sg.blocksStaff ? '' : ` (${t('calendar.processingHint')})`}`)
          .join('\n');
        return (
          <div
            key={first.index}
            className={cls}
            style={{ top, height: h - 2, ['--svc' as string]: colorOf(first.serviceId) }}
            onPointerDown={onPointerDown}
            title={`${booking.customer.name} · ${serviceNames}\n${title}`}
          >
            {group.slice(1).map((sg) => (
              <div key={sg.index} className="seg__divider" style={{ top: y(sg.start) - top }}>
                {!isMain && y(sg.end) - y(sg.start) > 16 && <span>{sg.label}</span>}
              </div>
            ))}
            {!active ? (
              <div className="seg__processing-label">{t('calendar.processing')}</div>
            ) : isMain ? (
              <div className="seg__body">
                <div className="seg__time">
                  {fmtTime(booking.start, tz)}–{fmtTime(booking.end, tz)}
                  {booking.channel === 'online' && <Icon name="globe" size={12} />}
                  {prepaid && <span className="paid-dot" title={t('booking.payment.paid', { amount: '' }).trim()}>kr</span>}
                  {compact && (
                    <span className="seg__customer seg__customer--inline">
                      {booking.status === 'held' ? t('booking.status.held') : booking.customer.name}
                    </span>
                  )}
                </div>
                {!compact && (
                  <div className="seg__customer">
                    {booking.status === 'held' ? t('booking.status.held') : booking.customer.name}
                  </div>
                )}
                {h > 50 && <div className="seg__service">{serviceNames}</div>}
              </div>
            ) : (
              <div className="seg__label">{first.label}</div>
            )}
          </div>
        );
      })}
    </>
  );
}

function DragGhost({ booking, deltaMin, tz, y }: { booking: BookingDto; deltaMin: number; tz: string; y: (iso: string) => number }) {
  const shift = (iso: string) => new Date(Date.parse(iso) + deltaMin * 60_000).toISOString();
  const start = shift(booking.start);
  const end = shift(booking.end);
  return (
    <div className="ghost" style={{ top: y(start), height: y(end) - y(start) }}>
      <span>{fmtTime(start, tz)}–{fmtTime(end, tz)}</span>
    </div>
  );
}
