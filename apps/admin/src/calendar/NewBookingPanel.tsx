import type { BookingDto, CalendarDayDto, SlotDto } from '@lightbook/contracts';
import { formatMoney, localToEpoch, type Money } from '@lightbook/domain';
import { t } from '@lightbook/i18n';
import { useEffect, useMemo, useState } from 'react';
import { Icon } from '../Icon';
import { api, ApiRequestError } from '../lib/api';
import { fmtLongDate, fmtTime } from '../lib/time';
import { reasonText } from './CalendarPage';

export interface NewBookingDraft {
  date: string;
  staffId: string | null;
  minutes: number | null;
}

interface Props {
  draft: NewBookingDraft;
  data: CalendarDayDto;
  onClose: () => void;
  onCreated: (b: BookingDto) => void;
}

export function NewBookingPanel({ draft, data, onClose, onCreated }: Props) {
  const tz = data.location.timeZone;
  const [staffId, setStaffId] = useState(draft.staffId ?? data.staff[0]!.id);
  const staffServices = data.services.filter((s) => data.staff.find((x) => x.id === staffId)?.serviceIds.includes(s.id));
  const [serviceIds, setServiceIds] = useState<string[]>(staffServices[0] ? [staffServices[0].id] : []);
  const idsKey = serviceIds.join(',');
  const [slots, setSlots] = useState<SlotDto[] | null>(null);
  const [start, setStart] = useState<string | null>(
    draft.minutes !== null ? new Date(localToEpoch(draft.date, draft.minutes, tz)).toISOString() : null,
  );
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Performed in combo order (colour before cut), like the API.
  const chosen = serviceIds
    .map((id, i) => ({ s: data.services.find((x) => x.id === id), i }))
    .filter((x): x is { s: (typeof data.services)[number]; i: number } => x.s !== undefined)
    .sort((a, b) => a.s.comboPosition - b.s.comboPosition || a.i - b.i)
    .map((x) => x.s);

  useEffect(() => {
    const allowed = serviceIds.filter((id) => staffServices.some((s) => s.id === id));
    setServiceIds(allowed.length ? allowed : staffServices[0] ? [staffServices[0].id] : []);
  }, [staffId]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!serviceIds.length) return;
    setSlots(null);
    api.availability(serviceIds, draft.date, staffId).then((r) => setSlots(r.slots)).catch(() => setSlots([]));
  }, [idsKey, staffId, draft.date]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!start && slots?.length) setStart(slots[0]!.start);
  }, [slots, start]);

  const preview = useMemo(() => {
    if (!chosen.length || !start) return [];
    let cursor = Date.parse(start);
    return chosen.flatMap((c) => c.segments).map((s) => {
      const from = cursor;
      cursor += s.minutes * 60_000;
      return { ...s, from };
    });
  }, [idsKey, start]); // eslint-disable-line react-hooks/exhaustive-deps

  const startAvailable = !start || !slots || slots.some((s) => s.start === new Date(start).toISOString());

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!start || !chosen.length) return;
    setBusy(true);
    setError(null);
    try {
      const b = await api.createBooking({
        serviceIds, staffId, start: new Date(start).toISOString(),
        customer: { name, ...(phone ? { phone } : {}) },
        ...(note ? { note } : {}),
      });
      onCreated(b);
    } catch (err) {
      let msg = reasonText(err);
      if (err instanceof ApiRequestError && err.body.suggestion) {
        msg += `. ${t('booking.suggestion', { time: fmtTime(err.body.suggestion.start, tz) })}`;
      }
      setError(msg);
    } finally {
      setBusy(false);
    }
  }

  return (
    <aside className="panel" aria-label={t('calendar.newBooking')}>
      <header className="panel__head">
        <div>
          <div className="panel__eyebrow">{fmtLongDate(draft.date)}</div>
          <h2 className="panel__title">{t('calendar.newBooking')}</h2>
        </div>
        <button className="btn btn--ghost icon-btn" onClick={onClose} aria-label={t('booking.close')}><Icon name="close" /></button>
      </header>

      <form className="form" onSubmit={submit}>
        <label className="field">
          <span>{t('booking.staff')}</span>
          <select className="input" value={staffId} onChange={(e) => setStaffId(e.target.value)}>
            {data.staff.map((s) => <option key={s.id} value={s.id}>{s.displayName}</option>)}
          </select>
        </label>
        <div className="field">
          <span>{t('booking.service')}</span>
          <div className="svc-list">
            {serviceIds.map((id, i) => (
              <div key={i} className="svc-row">
                <select
                  className="input"
                  value={id}
                  onChange={(e) => setServiceIds((ids) => ids.map((x, j) => (j === i ? e.target.value : x)))}
                >
                  {staffServices
                    .filter((s) => s.id === id || !serviceIds.includes(s.id))
                    .map((s) => (
                      <option key={s.id} value={s.id}>{s.name} · {s.durationMinutes} {t('online.minutesShort')} · {formatMoney(s.price as Money)}</option>
                    ))}
                </select>
                {serviceIds.length > 1 && (
                  <button type="button" className="btn btn--ghost" onClick={() => setServiceIds((ids) => ids.filter((_, j) => j !== i))}>
                    {t('booking.removeService')}
                  </button>
                )}
              </div>
            ))}
            {serviceIds.length < 5 && staffServices.some((s) => !serviceIds.includes(s.id)) && (
              <button
                type="button"
                className="link-btn"
                onClick={() => setServiceIds((ids) => [...ids, staffServices.find((s) => !ids.includes(s.id))!.id])}
              >
                + {t('booking.addService')}
              </button>
            )}
          </div>
        </div>
        <label className="field">
          <span>{t('booking.time')}</span>
          <select className="input" value={start ? new Date(start).toISOString() : ''} onChange={(e) => setStart(e.target.value)}>
            {!startAvailable && start && <option value={new Date(start).toISOString()}>{fmtTime(start, tz)} ({t('booking.taken')})</option>}
            {!start && <option value="">–</option>}
            {(slots ?? []).map((s) => <option key={s.start} value={s.start}>{fmtTime(s.start, tz)}</option>)}
          </select>
        </label>

        {preview.length > 0 && (
          <ol className="timeline timeline--compact">
            {preview.map((s, i) => (
              <li key={i} className={s.blocksStaff ? '' : 'is-processing'}>
                <span className="timeline__time">{fmtTime(s.from, tz)}</span>
                <span className="timeline__label">{s.label}<small>{s.minutes} {t('online.minutesShort')}{s.blocksStaff ? '' : ` · ${t('booking.staffFree')}`}</small></span>
              </li>
            ))}
          </ol>
        )}

        <label className="field">
          <span>{t('booking.customerName')}</span>
          <input className="input" required value={name} onChange={(e) => setName(e.target.value)} autoFocus />
        </label>
        <label className="field">
          <span>{t('booking.phone')}</span>
          <input className="input" type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} />
        </label>
        <label className="field">
          <span>{t('booking.note')}</span>
          <textarea className="input" value={note} onChange={(e) => setNote(e.target.value)} />
        </label>
        {error && <div className="alert">{error}</div>}
        <button className="btn btn--primary btn--lg" disabled={busy || !start || !name}>{t('booking.create')}</button>
      </form>
    </aside>
  );
}
