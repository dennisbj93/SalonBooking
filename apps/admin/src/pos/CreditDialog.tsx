import type { SaleDto } from '@lightbook/contracts';
import { formatMoney, money, PAYMENT_METHODS } from '@lightbook/domain';
import { t, type MessageKey } from '@lightbook/i18n';
import { useState } from 'react';
import { Icon } from '../Icon';
import { ApiRequestError, api, notifyChanged } from '../lib/api';

const kr = (amount: number) => formatMoney(money(amount));

/** Credit (part of) a sale. The original sale is never changed: a credit note is booked instead. */
export function CreditDialog({ sale, onClose, onDone }: { sale: SaleDto; onClose: () => void; onDone: (text: string) => void }) {
  const open = sale.lines.map((_, i) => i).filter((i) => !sale.creditedLines.includes(i));
  const [chosen, setChosen] = useState<number[]>(open);
  const [toCash, setToCash] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const amount = chosen.reduce((a, i) => a + sale.lines[i]!.gross.amount, 0);

  async function submit() {
    setBusy(true);
    setError(null);
    try {
      const credit = await api.credit(sale.id, {
        lines: chosen, ...(toCash ? { refunds: [{ method: 'cash' as const, amount }] } : {}),
      });
      notifyChanged();
      onDone(t('credit.done', { number: credit.number }));
    } catch (err) {
      const code = err instanceof ApiRequestError ? err.body.error : 'internal_error';
      setError(t(`credit.err.${code}` as MessageKey));
    } finally {
      setBusy(false);
    }
  }

  return (
    <aside className="panel" aria-label={t('credit.title', { number: sale.number })}>
      <header className="panel__head">
        <div>
          <div className="panel__eyebrow">{sale.customer ?? ''}</div>
          <h2 className="panel__title">{t('credit.title', { number: sale.number })}</h2>
        </div>
        <button className="btn btn--ghost icon-btn" onClick={onClose} aria-label={t('booking.close')}><Icon name="close" /></button>
      </header>
      <div className="checkout">
        <div>
          <div className="field__label">{t('credit.lines')}</div>
          <div className="check-list">
            {sale.lines.map((l, i) => {
              const done = sale.creditedLines.includes(i);
              return (
                <label key={i} className={`check-row${done ? ' is-done' : ''}`}>
                  <input type="checkbox" disabled={done} checked={chosen.includes(i)}
                    onChange={(e) => setChosen(e.target.checked ? [...chosen, i].sort() : chosen.filter((x) => x !== i))} />
                  <span>{l.name}{done ? ` · ${t('pos.credited')}` : ''}</span>
                  <b>{kr(l.gross.amount)}</b>
                </label>
              );
            })}
          </div>
        </div>

        <div>
          <div className="field__label">{t('credit.refundTo')}</div>
          <div className="method-grid">
            <button className={`method${!toCash ? ' is-on' : ''}`} onClick={() => setToCash(false)}>
              <b>{t('credit.original')}</b>
              <small>{sale.payments.filter((p) => p.kind === 'payment').map((p) => p.method).filter((m, i, xs) => xs.indexOf(m) === i)
                .map((m) => PAYMENT_METHODS[m].name).join(' + ')}</small>
            </button>
            <button className={`method${toCash ? ' is-on' : ''}`} onClick={() => setToCash(true)}>
              <b>{t('credit.cash')}</b>
              <small>{t('checkout.channel.manual')}</small>
            </button>
          </div>
          {!toCash && <p className="muted small">{t('credit.originalHint')}</p>}
        </div>

        <table className="receipt">
          <tbody><tr className="receipt__total"><td>{t('credit.amount')}</td><td>−{kr(amount)}</td></tr></tbody>
        </table>
        {error && <div className="warn">{error}</div>}
        <div className="checkout__actions">
          <button className="btn btn--ghost" onClick={onClose}>{t('credit.cancel')}</button>
          <button className="btn btn--primary" disabled={!chosen.length || busy} onClick={submit}>{t('credit.confirm', { amount: kr(amount) })}</button>
        </div>
      </div>
    </aside>
  );
}
