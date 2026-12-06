import type { DayReportDto, PaymentMethodId, SaleDto } from '@lightbook/contracts';
import { formatMoney, money, PAYMENT_METHODS } from '@lightbook/domain';
import { t, type MessageKey } from '@lightbook/i18n';
import { useCallback, useEffect, useState } from 'react';
import { Icon } from '../Icon';
import { CreditDialog } from './CreditDialog';
import { api, notifyChanged } from '../lib/api';
import { fmtLongDate, fmtShortDate, fmtTime, shiftDate, todayInZone } from '../lib/time';
import { PHONE_QUERY, useMedia } from '../lib/useMedia';

const TZ = 'Europe/Copenhagen';
const kr = (m: { amount: number }) => formatMoney(money(m.amount));

/** Kasse og bogføring: today's payments per method, holding accounts and the journal. */
export function PosPage({ onOpenInvoice }: { onOpenInvoice: (id: string) => void }) {
  const [date, setDate] = useState(() => todayInZone(TZ));
  const [report, setReport] = useState<DayReportDto | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const phone = useMedia(PHONE_QUERY);
  const [crediting, setCrediting] = useState<SaleDto | null>(null);

  const load = useCallback(async () => setReport(await api.dayReport(date)), [date]);
  useEffect(() => {
    void load();
    const refresh = () => void load();
    window.addEventListener('lightbook:refresh', refresh);
    return () => window.removeEventListener('lightbook:refresh', refresh);
  }, [load]);
  useEffect(() => {
    if (!toast) return;
    const id = setTimeout(() => setToast(null), 3500);
    return () => clearTimeout(id);
  }, [toast]);

  async function settle(method: PaymentMethodId) {
    const r = await api.settle(method);
    setToast(t('pos.settled', { gross: kr(r.gross), fee: kr(r.fee) }));
    notifyChanged();
  }

  const accounts = report ? [...report.accounts.filter((a) => a.holding), ...report.accounts.filter((a) => !a.holding)] : [];

  return (
    <div className="pos">
      <header className="toolbar">
        <div className="toolbar__date">
          <button className="btn btn--ghost icon-btn" onClick={() => setDate((d) => shiftDate(d, -1))} aria-label={t('calendar.previousDay')}>
            <Icon name="chevronLeft" />
          </button>
          <button className="btn btn--ghost icon-btn" onClick={() => setDate((d) => shiftDate(d, 1))} aria-label={t('calendar.nextDay')}>
            <Icon name="chevronRight" />
          </button>
          <h1 className="toolbar__title">{phone ? t('nav.pos') : t('pos.title')}</h1>
          <span className="muted nowrap">{phone ? fmtShortDate(date) : fmtLongDate(date)}</span>
          {date !== todayInZone(TZ) && <button className="btn" onClick={() => setDate(todayInZone(TZ))}>{t('calendar.today')}</button>}
        </div>
      </header>

      {report && (
        <div className="pos__body">
          <section className="pos-kpis">
            <div><span>{t('pos.sales')}</span><b>{kr(report.totals.sales)}</b></div>
            <div><span>{t('pos.vat')}</span><b>{kr(report.totals.vat)}</b></div>
            <div><span>{t('pos.tips')}</span><b>{kr(report.totals.tips)}</b></div>
            <div><span>{t('pos.count')}</span><b>{report.sales.length}</b></div>
          </section>

          <section className="card">
            <h2 className="card__title">{t('pos.byMethod')}</h2>
            <table className="table">
              <thead>
                <tr>
                  <th>{t('pos.method')}</th><th className="hide-sm">{t('pos.channel')}</th><th className="num">{t('pos.amountToday')}</th>
                  <th className="hide-sm">{t('pos.holdingAccount')}</th><th className="num">{t('pos.holding')}</th><th />
                </tr>
              </thead>
              <tbody>
                {report.byMethod.map((m) => (
                  <tr key={m.method}>
                    <td><b>{m.name}</b>{m.count > 0 && <span className="muted"> · {m.count}</span>}</td>
                    <td className="hide-sm"><span className={`tag tag--${m.channel}`}>{t(`checkout.channel.${m.channel}` as MessageKey)}</span></td>
                    <td className="num">{kr(m.amount)}</td>
                    <td className="muted hide-sm">{report.accounts.find((a) => a.code === m.account)?.name}</td>
                    <td className="num">{m.account === 'bank' ? '–' : kr(m.unsettled)}</td>
                    <td className="right">
                      {m.account !== 'bank' && m.unsettled.amount > 0 && (
                        <button className="link-btn" onClick={() => settle(m.method)}>{m.method === 'cash' ? t('pos.deposit') : t('pos.settle')}</button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>

          <section className="card">
            <h2 className="card__title">{t('pos.salesList')}</h2>
            {report.sales.length === 0 && <p className="muted">{t('pos.noSales')}</p>}
            <ul className="sales">
              {[...report.sales].sort((a, b) => b.number - a.number).map((s) => {
                const credit = s.kind === 'credit_note';
                const fully = !credit && s.creditedLines.length === s.lines.length;
                const partly = !credit && s.creditedLines.length > 0 && !fully;
                return (
                  <li key={s.id} className={`sale${credit ? ' sale--credit' : ''}`}>
                    <a className="sale__no" href={`#fakturaer/${s.id}`} onClick={(e) => { e.preventDefault(); onOpenInvoice(s.id); }}
                      title={t('invoices.invoice', { number: s.number })}>#{s.number}</a>
                    <span className="sale__time muted">{fmtTime(s.at, TZ)}</span>
                    <span className="sale__main">
                      <b>{s.customer ?? '–'}</b>
                      <small className="muted">
                        {credit ? t('pos.creditNoteFor', { number: s.creditOfNumber ?? 0 }) + ' · ' : ''}
                        {s.lines.map((l) => l.name).join(', ')}
                      </small>
                      <small className="muted">
                        {s.payments.map((p) => `${p.kind === 'refund' ? t('payment.refund') + ' ' : ''}${PAYMENT_METHODS[p.method].name} ${kr(p.amount)}`).join(' · ')}
                      </small>
                    </span>
                    <span className="sale__amount">{credit ? '−' : ''}{kr(s.total)}</span>
                    <span className="sale__action">
                      {fully && <span className="tag">{t('pos.credited')}</span>}
                      {partly && <span className="tag">{t('pos.partlyCredited')}</span>}
                      {!credit && !fully && <button className="link-btn" onClick={() => setCrediting(s)}>{t('pos.creditAction')}</button>}
                    </span>
                  </li>
                );
              })}
            </ul>
          </section>

          <div className="pos__cols">
            <section className="card">
              <h2 className="card__title">{t('pos.accounts')}</h2>
              <table className="table table--compact">
                <tbody>
                  {accounts.map((a) => (
                    <tr key={a.code}>
                      <td>{a.name}{a.holding && <span className="tag tag--holding">{t('pos.holdingAccount')}</span>}</td>
                      <td className="num">{kr(a.balance)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>

            <section className="card card--grow">
              <h2 className="card__title">{t('pos.journal')}</h2>
              <p className="muted small">{t('pos.journalNote')}</p>
              {report.journal.length === 0 && <p className="muted">{t('pos.empty')}</p>}
              {report.journal.map((e) => (
                <div key={e.id} className="entry">
                  <div className="entry__head">
                    <span className="entry__no">#{e.number}</span>
                    <span className="muted">{fmtTime(e.at, TZ)}</span>
                    <span className={`tag tag--${e.kind}`}>{t(`pos.kind.${e.kind}` as MessageKey)}</span>
                    <b>{e.text}</b>
                  </div>
                  <table className="table table--compact entry__lines">
                    <thead><tr><th>{t('pos.account')}</th><th className="num">{t('pos.debit')}</th><th className="num">{t('pos.credit')}</th></tr></thead>
                    <tbody>
                      {e.lines.map((l, i) => (
                        <tr key={i}>
                          <td className={l.credit.amount ? 'indent' : ''}>{l.accountName}</td>
                          <td className="num">{l.debit.amount ? kr(l.debit) : ''}</td>
                          <td className="num">{l.credit.amount ? kr(l.credit) : ''}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ))}
            </section>
          </div>
        </div>
      )}
      {crediting && (
        <CreditDialog key={crediting.id} sale={crediting} onClose={() => setCrediting(null)}
          onDone={(text) => { setCrediting(null); setToast(text); }} />
      )}
      {toast && <div className="toast" role="status">{toast}</div>}
    </div>
  );
}
