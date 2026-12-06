import type { InvoiceDto, SaleDto } from '@lightbook/contracts';
import { formatMoney, money } from '@lightbook/domain';
import { t, type MessageKey } from '@lightbook/i18n';
import { useCallback, useEffect, useState } from 'react';
import { Icon } from '../Icon';
import { api } from '../lib/api';
import { fmtDateTime, fmtDay } from '../lib/time';
import { CreditDialog } from '../pos/CreditDialog';

const TZ = 'Europe/Copenhagen';
const kr = (amount: number) => formatMoney(money(amount));
const pct = (bp: number) => (bp / 100).toLocaleString('da-DK');

/** The credit dialog works on the kasse's sale shape. */
function asSale(inv: InvoiceDto): SaleDto {
  return {
    id: inv.id, number: inv.number, at: inv.at, bookingId: inv.bookingId, customer: inv.customer,
    kind: inv.kind, creditOfNumber: inv.creditOfNumber,
    creditedLines: inv.lines.filter((l) => l.credited).map((l) => l.position),
    total: inv.total, tip: inv.tip, appliedPrepayment: inv.appliedPrepayment, change: inv.change,
    lines: inv.lines.map((l) => ({ name: l.name, gross: l.gross })),
    payments: inv.payments.map((p) => ({ method: p.method, kind: p.kind, amount: p.amount, at: p.at })),
  };
}

/** One invoice or credit note as a document: printable, and creditable while lines are open. */
export function InvoiceView({ id, onOpen }: { id: string; onOpen: (id: string | null) => void }) {
  const [inv, setInv] = useState<InvoiceDto | null>(null);
  const [crediting, setCrediting] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  const load = useCallback(async () => setInv(await api.invoice(id)), [id]);
  useEffect(() => {
    void load();
    const refresh = () => void load();
    window.addEventListener('lightbook:refresh', refresh);
    return () => window.removeEventListener('lightbook:refresh', refresh);
  }, [load]);
  useEffect(() => {
    if (!toast) return;
    const h = setTimeout(() => setToast(null), 3500);
    return () => clearTimeout(h);
  }, [toast]);

  const credit = inv?.kind === 'credit_note';
  const sign = credit ? '−' : '';
  const canCredit = inv && !credit && inv.lines.some((l) => !l.credited);
  const paid = inv?.payments.filter((p) => p.kind === 'payment') ?? [];
  const refunds = inv?.payments.filter((p) => p.kind === 'refund') ?? [];

  return (
    <div className="invoices-page">
      <header className="toolbar no-print">
        <button className="btn btn--ghost icon-btn" onClick={() => onOpen(null)} aria-label={t('invoices.back')}>
          <Icon name="chevronLeft" />
        </button>
        <h1 className="toolbar__title">
          {inv ? t(credit ? 'invoices.creditNote' : 'invoices.invoice', { number: inv.number }) : ''}
        </h1>
        <div className="toolbar__actions">
          {canCredit && <button className="btn" onClick={() => setCrediting(true)}>{t('invoices.credit')}</button>}
          <button className="btn btn--primary" onClick={() => window.print()}>
            <Icon name="printer" size={16} /><span>{t('invoices.print')}</span>
          </button>
        </div>
      </header>

      {inv && (
        <div className="invoices__body">
          <article className="invoice-doc">
            <header className="invoice-doc__head">
              <div>
                <div className="invoice-doc__seller">{inv.seller.name}</div>
                {inv.seller.address && <div className="muted">{inv.seller.address}</div>}
                {inv.seller.cvr && <div className="muted">{t('invoices.cvr', { cvr: inv.seller.cvr })}</div>}
                {inv.seller.email && <div className="muted">{inv.seller.email}</div>}
              </div>
              <div className="invoice-doc__title">
                <h2>{t(credit ? 'invoices.creditNote' : 'invoices.invoice', { number: inv.number })}</h2>
                <span className={`status status--${inv.status}`}>{t(`invoices.status.${inv.status}` as MessageKey)}</span>
              </div>
            </header>

            <dl className="invoice-doc__facts">
              <div><dt>{t('invoices.buyer')}</dt><dd>{inv.customer ?? t('invoices.walkIn')}{inv.customerPhone && <span className="muted"> · {inv.customerPhone}</span>}</dd></div>
              <div><dt>{t('invoices.issued')}</dt><dd>{fmtDateTime(inv.at, TZ)}</dd></div>
              {inv.staff && <div><dt>{t('invoices.servedBy')}</dt><dd>{inv.staff}</dd></div>}
              {credit && inv.creditOfId && (
                <div><dt>{t('invoices.original')}</dt>
                  <dd><a href={`#fakturaer/${inv.creditOfId}`} onClick={(e) => { e.preventDefault(); onOpen(inv.creditOfId); }}>
                    {t('invoices.invoice', { number: inv.creditOfNumber ?? 0 })}</a></dd></div>
              )}
            </dl>

            <table className="table invoice-doc__lines">
              <thead>
                <tr>
                  <th>{t('invoices.item')}</th>
                  <th className="num hide-sm">{t('invoices.net')}</th>
                  <th className="num hide-sm">{t('invoices.vatCol')}</th>
                  <th className="num">{t('invoices.gross')}</th>
                </tr>
              </thead>
              <tbody>
                {inv.lines.map((l) => (
                  <tr key={l.position} className={l.credited ? 'is-credited' : ''}>
                    <td>{l.name}{l.credited && <span className="tag">{t('invoices.lineCredited')}</span>}</td>
                    <td className="num hide-sm">{sign}{kr(l.net.amount)}</td>
                    <td className="num hide-sm">{sign}{kr(l.vat.amount)}</td>
                    <td className="num">{sign}{kr(l.gross.amount)}</td>
                  </tr>
                ))}
              </tbody>
            </table>

            <table className="receipt invoice-doc__totals">
              <tbody>
                <tr className="receipt__total"><td>{t('invoices.subtotal')}</td><td>{sign}{kr(inv.total.amount)}</td></tr>
                {inv.vatByRate.map((r) => (
                  <tr key={r.rateBp} className="muted">
                    <td>{t('invoices.vatLine', { rate: pct(r.rateBp), net: kr(r.net.amount) })}</td><td>{sign}{kr(r.vat.amount)}</td>
                  </tr>
                ))}
                {inv.appliedPrepayment.amount > 0 && <tr><td>{t('invoices.prepaid')}</td><td>{kr(inv.appliedPrepayment.amount)}</td></tr>}
                {inv.tip.amount > 0 && <tr><td>{t('invoices.tip')}</td><td>{kr(inv.tip.amount)}</td></tr>}
              </tbody>
            </table>

            {[{ key: 'invoices.payments', list: paid }, { key: 'invoices.refunds', list: refunds }].filter((g) => g.list.length).map((g) => (
              <section key={g.key} className="invoice-doc__section">
                <h3>{t(g.key as MessageKey)}</h3>
                <ul className="pay-list">
                  {g.list.map((p, i) => (
                    <li key={i}>
                      <span><b>{p.methodName}</b> <span className="muted">· {fmtDateTime(p.at, TZ)}</span>
                        {p.method === 'cash' && p.kind === 'payment' && inv.change.amount > 0 && (
                          <small className="muted ref">{t('invoices.tendered', { tendered: kr(p.amount.amount + inv.change.amount), change: kr(inv.change.amount) })}</small>
                        )}
                        {p.reference && <small className="muted ref">{t('invoices.reference', { ref: p.reference })}</small>}</span>
                      <span className="num">{p.kind === 'refund' ? '−' : ''}{kr(p.amount.amount)}</span>
                    </li>
                  ))}
                </ul>
              </section>
            ))}

            {inv.creditNotes.length > 0 && (
              <section className="invoice-doc__section">
                <h3>{t('invoices.linkedCredits')}</h3>
                <ul className="pay-list">
                  {inv.creditNotes.map((c) => (
                    <li key={c.id}>
                      <a href={`#fakturaer/${c.id}`} onClick={(e) => { e.preventDefault(); onOpen(c.id); }}>
                        {t('invoices.creditNote', { number: c.number })}</a>
                      <span className="muted">{fmtDay(c.at, TZ)}</span>
                      <span className="num">−{kr(c.total.amount)}</span>
                    </li>
                  ))}
                </ul>
              </section>
            )}
            <footer className="invoice-doc__foot muted small">{t('invoices.footer')}</footer>
          </article>
        </div>
      )}

      {crediting && inv && (
        <CreditDialog key={inv.id} sale={asSale(inv)} onClose={() => setCrediting(false)}
          onDone={(text) => { setCrediting(false); setToast(text); }} />
      )}
      {toast && <div className="toast" role="status">{toast}</div>}
    </div>
  );
}
