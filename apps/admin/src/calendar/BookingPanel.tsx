import type { BookingDto, CalendarDayDto } from '@lightbook/contracts';
import { formatMoney } from '@lightbook/domain';
import { t, type MessageKey } from '@lightbook/i18n';
import { useState } from 'react';
import { Icon } from '../Icon';
import { api, notifyChanged } from '../lib/api';
import { fmtLongDate, fmtTime } from '../lib/time';
import { reasonText } from './CalendarPage';
import { CheckoutPanel } from './CheckoutPanel';

interface Props {
  booking: BookingDto;
  data: CalendarDayDto;
  onClose: () => void;
  onCancelled: () => void;
  onError: (text: string) => void;
}

export function BookingPanel({ booking, data, onClose, onCancelled, onError }: Props) {
  const tz = data.location.timeZone;
  const services = booking.serviceIds.map((id) => data.services.find((s) => s.id === id)).filter((s) => s !== undefined);
  const pay = booking.payment;
  const staff = data.staff.find((s) => s.id === booking.staffId);
  const [busy, setBusy] = useState(false);
  const [checkout, setCheckout] = useState(false);
  const [noShow, setNoShow] = useState(false);
  const payable = booking.status === 'booked' || booking.status === 'arrived';

  async function cancel() {
    setBusy(true);
    try {
      await api.cancelBooking(booking.id);
      onCancelled();
    } catch (err) {
      onError(reasonText(err));
    } finally {
      setBusy(false);
    }
  }

  async function markNoShow(keepDeposit: boolean) {
    setBusy(true);
    try {
      await api.noShow(booking.id, keepDeposit);
      notifyChanged();
      setNoShow(false);
    } catch (err) {
      onError(reasonText(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <aside className="panel" aria-label={t('booking.title')}>
      <header className="panel__head">
        <div>
          <div className="panel__eyebrow">
            {t(`booking.status.${booking.status}` as MessageKey)} · {t(`booking.channel.${booking.channel}` as MessageKey)}
          </div>
          <h2 className="panel__title">{booking.customer.name}</h2>
          {booking.customer.phone && <div className="muted">{booking.customer.phone}</div>}
        </div>
        <button className="btn btn--ghost icon-btn" onClick={onClose} aria-label={t('booking.close')}><Icon name="close" /></button>
      </header>

      {checkout ? (
        <CheckoutPanel booking={booking} data={data} onBack={() => setCheckout(false)} onPaid={() => undefined} />
      ) : (<>
      <dl className="facts">
        <div><dt>{t('booking.service')}</dt><dd>{services.map((s) => <div key={s.id}>{s.name}</div>)}</dd></div>
        <div><dt>{t('booking.staff')}</dt><dd>{staff?.displayName}</dd></div>
        <div><dt>{t('booking.time')}</dt><dd>{fmtLongDate(data.date)}, {fmtTime(booking.start, tz)}–{fmtTime(booking.end, tz)}</dd></div>
        <div><dt>{t('booking.price')}</dt><dd>{formatMoney(booking.price as Parameters<typeof formatMoney>[0])}</dd></div>
        <div>
          <dt>{t('booking.payment')}</dt>
          <dd className={`pay pay--${pay.status}`}>
            {pay.status === 'not_required' && t('booking.payment.not_required')}
            {pay.status === 'pending' && t('booking.payment.pending', { amount: formatMoney(pay.required as Parameters<typeof formatMoney>[0]) })}
            {pay.status === 'paid' && t('booking.payment.paid', { amount: formatMoney(pay.paid as Parameters<typeof formatMoney>[0]) })}
          </dd>
        </div>
        {booking.note && <div><dt>{t('booking.note')}</dt><dd>{booking.note}</dd></div>}
      </dl>

      <h3 className="panel__section">{t('booking.segments')}</h3>
      <ol className="timeline">
        {booking.segments.map((s) => {
          const resource = data.resources.find((r) => r.id === s.resourceId);
          return (
            <li key={s.index} className={s.blocksStaff ? '' : 'is-processing'}>
              <span className="timeline__time">{fmtTime(s.start, tz)}</span>
              <span className="timeline__label">
                {s.label}
                <small>
                  {Math.round((Date.parse(s.end) - Date.parse(s.start)) / 60000)} {t('online.minutesShort')}
                  {resource ? ` · ${resource.name}` : ''}
                  {!s.blocksStaff ? ` · ${t('booking.staffFree')}` : ''}
                </small>
              </span>
            </li>
          );
        })}
      </ol>

      {noShow && (
        <div className="noshow">
          <h3 className="panel__section">{t('noShow.title')}</h3>
          {pay.paid.amount > 0 ? (
            <>
              <p className="muted">{t('noShow.deposit', { amount: formatMoney(pay.paid as Parameters<typeof formatMoney>[0]) })}</p>
              <div className="noshow__actions">
                <button className="btn btn--primary" disabled={busy} onClick={() => markNoShow(true)}>{t('noShow.keep')}</button>
                <button className="btn" disabled={busy} onClick={() => markNoShow(false)}>{t('noShow.refund')}</button>
              </div>
            </>
          ) : (
            <div className="noshow__actions">
              <button className="btn btn--primary" disabled={busy} onClick={() => markNoShow(false)}>{t('noShow.confirm')}</button>
            </div>
          )}
        </div>
      )}

      <footer className="panel__foot">
        {payable && <button className="btn btn--primary" onClick={() => setCheckout(true)}>{t('checkout.start')}</button>}
        {payable && <button className="btn" disabled={busy} onClick={() => setNoShow((x) => !x)}>{t('noShow.action')}</button>}
        {payable && <button className="btn btn--danger" disabled={busy} onClick={cancel}>{t('booking.cancel')}</button>}
        {booking.status === 'completed' && <span className="pay pay--paid">{t('booking.sold')}</span>}
        {booking.status === 'no_show' && <span className="pay pay--pending">{t('booking.noShowDone')}</span>}
      </footer>
      </>)}
    </aside>
  );
}
