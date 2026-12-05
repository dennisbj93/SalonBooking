import type { InvoiceRowDto } from '@lightbook/contracts';
import { formatMoney, money, PAYMENT_METHODS } from '@lightbook/domain';
import { t, type MessageKey } from '@lightbook/i18n';
import { useEffect, useMemo, useState } from 'react';
import { Icon } from '../Icon';
import { api } from '../lib/api';
import { fmtDay, fmtTime, shiftDate, todayInZone } from '../lib/time';
import { PHONE_QUERY, useMedia } from '../lib/useMedia';
import { InvoiceView } from './InvoiceView';

const TZ = 'Europe/Copenhagen';
const kr = (amount: number) => formatMoney(money(amount));

type Period = 'today' | 'week' | 'month' | 'lastMonth' | 'year';
type Kind = 'all' | 'sale' | 'credit_note';
const PERIODS: Period[] = ['today', 'week', 'month', 'lastMonth', 'year'];
const KINDS: Kind[] = ['all', 'sale', 'credit_note'];

function range(p: Period): { from: string; to: string } {
  const today = todayInZone(TZ);
  const monthStart = `${today.slice(0, 7)}-01`;
  switch (p) {
    case 'today': return { from: today, to: today };
    case 'week': return { from: shiftDate(today, -6), to: today };
    case 'month': return { from: monthStart, to: today };
    case 'lastMonth': {
      const to = shiftDate(monthStart, -1);
      return { from: `${to.slice(0, 7)}-01`, to };
    }
    case 'year': return { from: `${today.slice(0, 4)}-01-01`, to: today };
  }
}

/** Fakturaer: every invoice and credit note the salon has issued, searchable, each one printable and creditable. */
export function InvoicesPage({ openId, onOpen }: { openId: string | null; onOpen: (id: string | null) => void }) {
  const [period, setPeriod] = useState<Period>('month');
  const [kind, setKind] = useState<Kind>('all');
  const [text, setText] = useState('');
  const [rows, setRows] = useState<InvoiceRowDto[] | null>(null);
  const phone = useMedia(PHONE_QUERY);

  useEffect(() => {
    let live = true;
    const load = () => {
      const q = text.trim();
      void api.invoices({ ...range(period), kind, ...(q ? { q } : {}) }).then((r) => { if (live) setRows(r.invoices); });
    };
    const id = setTimeout(load, text ? 200 : 0);
    window.addEventListener('lightbook:refresh', load);
    return () => { live = false; clearTimeout(id); window.removeEventListener('lightbook:refresh', load); };
  }, [period, kind, text]);

  const totals = useMemo(() => {
    const sign = (r: InvoiceRowDto) => (r.kind === 'credit_note' ? -1 : 1);
    return {
      total: (rows ?? []).reduce((a, r) => a + sign(r) * r.total.amount, 0),
      vat: (rows ?? []).reduce((a, r) => a + sign(r) * r.vat.amount, 0),
    };
  }, [rows]);

  if (openId) return <InvoiceView id={openId} onOpen={onOpen} />;

  return (
    <div className="invoices-page">
      <header className="toolbar toolbar--wrap">
        <h1 className="toolbar__title">{t('invoices.title')}</h1>
        <label className="search">
          <Icon name="search" size={16} />
          <input className="input" type="search" value={text} onChange={(e) => setText(e.target.value)}
            placeholder={t('invoices.search')} aria-label={t('invoices.search')} />
        </label>
      </header>
      <div className="filters">
        <div className="chips" role="group">
          {PERIODS.map((p) => (
            <button key={p} className={`chip${p === period ? ' is-on' : ''}`} aria-pressed={p === period} onClick={() => setPeriod(p)}>
              {t(`invoices.period.${p}` as MessageKey)}
            </button>
          ))}
        </div>
        <div className="segmented" role="group">
          {KINDS.map((k) => (
            <button key={k} className={k === kind ? 'is-on' : ''} aria-pressed={k === kind} onClick={() => setKind(k)}>
              {t(`invoices.kind.${k}` as MessageKey)}
            </button>
          ))}
        </div>
      </div>

      <div className="invoices__body">
        {rows && (
          <p className="muted small invoices__summary">
            {t('invoices.summary', { count: rows.length, total: kr(totals.total), vat: kr(totals.vat) })}
          </p>
        )}
        <section className="card card--flush">
          {rows?.length === 0 && <p className="muted empty">{t('invoices.none')}</p>}
          {!!rows?.length && (
            <ul className="inv-list" role="list">
              {!phone && (
                <li className="inv-row inv-row--head" aria-hidden>
                  <span>{t('invoices.number')}</span><span>{t('invoices.date')}</span><span>{t('invoices.customer')}</span>
                  <span>{t('invoices.staff')}</span><span>{t('invoices.paidWith')}</span><span className="num">{t('invoices.total')}</span>
                  <span>{t('invoices.status')}</span>
                </li>
              )}
              {rows.map((r) => {
                const credit = r.kind === 'credit_note';
                return (
                  <li key={r.id}>
                    <a className={`inv-row${credit ? ' inv-row--credit' : ''}`} href={`#fakturaer/${r.id}`}
                      onClick={(e) => { e.preventDefault(); onOpen(r.id); }}>
                      <span className="inv-row__no">#{r.number}</span>
                      <span className="inv-row__date muted">{fmtDay(r.at, TZ)} {fmtTime(r.at, TZ)}</span>
                      <span className="inv-row__customer">
                        <b>{r.customer ?? t('invoices.walkIn')}</b>
                        {credit && r.creditOfNumber != null && <small className="muted">{t('invoices.creditNoteFor', { number: r.creditOfNumber })}</small>}
                      </span>
                      <span className="inv-row__staff muted">{r.staff ?? '–'}</span>
                      <span className="inv-row__methods muted">{r.methods.map((m) => PAYMENT_METHODS[m].name).join(', ') || '–'}</span>
                      <span className="inv-row__total num">{credit ? '−' : ''}{kr(r.total.amount)}</span>
                      <span className="inv-row__status"><span className={`status status--${r.status}`}>{t(`invoices.status.${r.status}` as MessageKey)}</span></span>
                    </a>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}
