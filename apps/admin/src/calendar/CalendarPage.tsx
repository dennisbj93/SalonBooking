import type { BookingDto, CalendarDayDto } from '@lightbook/contracts';
import { formatMoney, money } from '@lightbook/domain';
import { t, type MessageKey } from '@lightbook/i18n';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Icon } from '../Icon';
import { api, ApiRequestError } from '../lib/api';
import { fmtLongDate, fmtShortDate, fmtTime, shiftDate, todayInZone } from '../lib/time';
import { PHONE_QUERY, useMedia } from '../lib/useMedia';
import { currentLocationId, setCurrentLocation, useLocations } from '../lib/location';
import { BookingPanel } from './BookingPanel';
import { CalendarGrid, type MoveIntent } from './CalendarGrid';
import { NewBookingPanel, type NewBookingDraft } from './NewBookingPanel';

const TZ = 'Europe/Copenhagen';
const POLL_MS = 20_000; // Replaced by LocationCalendar Durable Object (WebSocket) in the next step.

export function reasonText(err: unknown): string {
  if (err instanceof ApiRequestError) {
    const key = `reason.${err.body.reason ?? 'unknown'}` as MessageKey;
    return t(key);
  }
  return t('reason.unknown');
}

/** A jump to a booking at another location survives the page reloading for that location. */
let pendingGoto: { date: string; bookingId?: string } | null = null;

export function CalendarPage() {
  const [date, setDate] = useState(() => pendingGoto?.date ?? new URLSearchParams(location.search).get('date') ?? todayInZone(TZ));
  const [data, setData] = useState<CalendarDayDto | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(() => pendingGoto?.bookingId ?? null);
  const { locations } = useLocations();
  useEffect(() => { pendingGoto = null; }, []);
  const [draft, setDraft] = useState<NewBookingDraft | null>(null);
  const [toast, setToast] = useState<{ text: string; tone: 'ok' | 'error' } | null>(null);
  const phone = useMedia(PHONE_QUERY);
  const [staffId, setStaffId] = useState<string | null>(null);

  const load = useCallback(async () => setData(await api.calendar(date)), [date]);

  useEffect(() => {
    void load();
    const id = setInterval(() => void load(), POLL_MS);
    const refresh = () => void load();
    window.addEventListener('lightbook:refresh', refresh);
    return () => {
      clearInterval(id);
      window.removeEventListener('lightbook:refresh', refresh);
    };
  }, [load]);

  // Lets an embedding page (the static demo) jump to a booking: lightbook:goto { date, bookingId }.
  useEffect(() => {
    const go = (e: Event) => {
      const d = (e as CustomEvent<{ date: string; bookingId?: string; locationId?: string }>).detail;
      if (!d?.date) return;
      if (d.locationId && d.locationId !== currentLocationId()) {
        pendingGoto = d;
        setCurrentLocation(d.locationId);
        return;
      }
      setDate(d.date);
      if (d.bookingId) setSelectedId(d.bookingId);
    };
    window.addEventListener('lightbook:goto', go);
    return () => window.removeEventListener('lightbook:goto', go);
  }, []);

  useEffect(() => {
    try {
      const url = new URL(location.href);
      url.searchParams.set('date', date);
      history.replaceState(null, '', url);
    } catch {
      // Sandboxed frames (e.g. the static demo) may refuse URL changes; the date still works.
    }
  }, [date]);

  useEffect(() => {
    if (!toast) return;
    const id = setTimeout(() => setToast(null), 4000);
    return () => clearTimeout(id);
  }, [toast]);

  const selected = data?.bookings.find((b) => b.id === selectedId) ?? null;

  // On a phone the grid shows one staff member at a time; the chips switch between them.
  const shownStaffId = data ? (data.staff.some((s) => s.id === staffId) ? staffId : data.staff.find((s) => s.working.length)?.id ?? data.staff[0]?.id ?? null) : null;
  const gridData = useMemo(
    () => (data && phone ? { ...data, staff: data.staff.filter((s) => s.id === shownStaffId) } : data),
    [data, phone, shownStaffId],
  );
  // Jumping to a booking (demo) also shows its staff member on a phone.
  useEffect(() => {
    if (selected && phone) setStaffId(selected.staffId);
  }, [selected, phone]);

  const stats = useMemo(() => {
    if (!data) return null;
    const live = data.bookings.filter((b) => b.status !== 'cancelled' && b.status !== 'held');
    const revenue = live.reduce((acc, b) => acc + b.price.amount, 0);
    const worked = data.staff.reduce((acc, s) => acc + s.working.reduce((a, w) => a + (Date.parse(w.end) - Date.parse(w.start)), 0), 0);
    const active = live.flatMap((b) => b.segments).filter((s) => s.blocksStaff)
      .reduce((acc, s) => acc + (Date.parse(s.end) - Date.parse(s.start)), 0);
    return { count: live.length, revenue: formatMoney(money(revenue)), utilisation: worked ? Math.round((active / worked) * 100) : 0 };
  }, [data]);

  async function handleMove(intent: MoveIntent) {
    if (!data) return;
    const original = data;
    // Optimistic UI: show the move immediately, roll back on 409.
    setData({
      ...data,
      bookings: data.bookings.map((b) => (b.id === intent.booking.id ? shiftBooking(b, intent) : b)),
    });
    try {
      const updated = await api.moveBooking(intent.booking.id, {
        staffId: intent.staffId, start: new Date(intent.start).toISOString(), version: intent.booking.version,
      });
      setData((d) => d && { ...d, bookings: d.bookings.map((b) => (b.id === updated.id ? updated : b)) });
      setToast({ text: t('calendar.moved'), tone: 'ok' });
    } catch (err) {
      setData(original);
      let text = t('calendar.moveFailed', { reason: reasonText(err) });
      if (err instanceof ApiRequestError && err.body.suggestion) {
        text += ` · ${t('booking.suggestion', { time: fmtTime(err.body.suggestion.start, TZ) })}`;
      }
      setToast({ text, tone: 'error' });
    }
  }

  return (
    <div className="calendar-page">
      <header className="toolbar">
        <div className="toolbar__date">
          <button className="btn btn--ghost icon-btn" onClick={() => setDate((d) => shiftDate(d, -1))} aria-label={t('calendar.previousDay')}>
            <Icon name="chevronLeft" />
          </button>
          <button className="btn btn--ghost icon-btn" onClick={() => setDate((d) => shiftDate(d, 1))} aria-label={t('calendar.nextDay')}>
            <Icon name="chevronRight" />
          </button>
          <h1 className="toolbar__title">{phone ? fmtShortDate(date) : fmtLongDate(date)}</h1>
          {locations.length > 1 && data && (
            <button type="button" className="toolbar__loc" aria-label={t('location.switch')}
              onClick={() => window.dispatchEvent(new Event('lightbook:open-menu'))}>
              <Icon name="pin" size={12} />{data.location.shortName}
            </button>
          )}
          {date !== todayInZone(TZ) && (
            <button className="btn" onClick={() => setDate(todayInZone(TZ))}>{t('calendar.today')}</button>
          )}
        </div>
        {stats && (
          <dl className="kpis">
            <div><dt>{t('calendar.kpiBookings')}</dt><dd>{stats.count}</dd></div>
            <div><dt>{t('calendar.revenue')}</dt><dd>{stats.revenue}</dd></div>
            <div><dt>{t('calendar.utilisation')}</dt><dd>{stats.utilisation} %</dd></div>
          </dl>
        )}
        <button className="btn btn--primary toolbar__new" aria-label={t('calendar.newBooking')}
          onClick={() => data && setDraft({ date, staffId: (phone ? shownStaffId : data.staff[0]?.id) ?? null, minutes: null })}>
          <Icon name="plus" size={16} /> <span>{t('calendar.newBooking')}</span>
        </button>
      </header>

      <div className="legend">
        <span><i className="legend__swatch legend__swatch--active" />{t('calendar.legend.active')}</span>
        <span><i className="legend__swatch legend__swatch--processing" />{t('calendar.legend.processing')}</span>
        <span><Icon name="globe" size={13} />{t('calendar.legend.online')}</span>
      </div>

      {phone && data && (
        <div className="staff-switch" role="tablist" aria-label={t('calendar.chooseStaff')}>
          {data.staff.map((s) => {
            const count = data.bookings.filter((b) => b.staffId === s.id && b.status !== 'cancelled').length;
            return (
              <button key={s.id} role="tab" aria-selected={s.id === shownStaffId} className={`staff-chip${s.id === shownStaffId ? ' is-on' : ''}`}
                onClick={() => setStaffId(s.id)}>
                <span className="avatar avatar--sm" style={{ background: s.color }}>{s.initials}</span>
                <span>{s.displayName.split(' ')[0]}</span>
                <small>{s.working.length ? count : '–'}</small>
              </button>
            );
          })}
        </div>
      )}

      {data && gridData ? (
        <CalendarGrid
          data={gridData}
          isToday={date === todayInZone(TZ)}
          selectedId={selectedId}
          onSelect={(id) => { setDraft(null); setSelectedId(id); }}
          onEmptyClick={(staffId, minutes) => { setSelectedId(null); setDraft({ date, staffId, minutes }); }}
          onMove={handleMove}
        />
      ) : (
        <div className="grid-skeleton" />
      )}

      {selected && data && (
        <BookingPanel
          booking={selected}
          data={data}
          onClose={() => setSelectedId(null)}
          onCancelled={async () => { setSelectedId(null); setToast({ text: t('booking.cancelled'), tone: 'ok' }); await load(); }}
          onError={(text) => setToast({ text, tone: 'error' })}
        />
      )}
      {draft && data && (
        <NewBookingPanel
          key={`${draft.staffId}-${draft.minutes}`}
          draft={draft}
          data={data}
          onClose={() => setDraft(null)}
          onCreated={async (b) => { setDraft(null); setToast({ text: t('booking.created'), tone: 'ok' }); await load(); setSelectedId(b.id); }}
        />
      )}
      {toast && <div className={`toast toast--${toast.tone}`} role="status">{toast.text}</div>}
    </div>
  );
}

function shiftBooking(b: BookingDto, intent: MoveIntent): BookingDto {
  const delta = intent.start - Date.parse(b.start);
  const move = (iso: string) => new Date(Date.parse(iso) + delta).toISOString();
  return {
    ...b,
    staffId: intent.staffId,
    start: move(b.start),
    end: move(b.end),
    segments: b.segments.map((s) => ({ ...s, start: move(s.start), end: move(s.end), staffId: s.blocksStaff ? intent.staffId : null })),
  };
}
