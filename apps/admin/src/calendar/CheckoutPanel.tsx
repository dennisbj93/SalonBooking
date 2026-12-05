import type { BookingDto, CalendarDayDto, PaymentMethodId, SaleDto, TerminalAttemptDto, TerminalDto } from '@lightbook/contracts';
import { formatMoney, isIntegrated, money, normalizeDanishPhone, PAYMENT_METHODS } from '@lightbook/domain';
import { t, type MessageKey } from '@lightbook/i18n';
import { useEffect, useMemo, useState } from 'react';
import { Icon } from '../Icon';
import { ApiRequestError, api, notifyChanged } from '../lib/api';

const kr = (amount: number) => formatMoney(money(amount));
const METHODS: PaymentMethodId[] = ['terminal_card', 'mobilepay', 'cash', 'external_card', 'bank_transfer'];
const TIPS = [0, 2000, 5000, 10000];
const LAST_TERMINAL_KEY = 'lightbook.lastTerminal';
const isTerminal = (m: PaymentMethodId) => PAYMENT_METHODS[m].channel === 'terminal';
const toKr = (v: string) => Math.round(Number(v.replace(/\./g, '').replace(',', '.')) * 100) || 0;

interface Row { method: PaymentMethodId; amount: number }

type Phase =
  | { kind: 'form' }
  | { kind: 'waiting'; attempt: TerminalAttemptDto }
  | { kind: 'done'; saleNumber: number | null }
  | { kind: 'failed'; text: string };

export function CheckoutPanel({ booking, data, onBack, onPaid }: {
  booking: BookingDto; data: CalendarDayDto; onBack: () => void; onPaid: () => void;
}) {
  const services = booking.serviceIds.map((id) => data.services.find((s) => s.id === id)).filter((s) => s !== undefined);
  const deposit = booking.payment.paid.amount;
  const [tip, setTip] = useState(0);
  const due = booking.price.amount - deposit + tip;
  const [rows, setRows] = useState<Row[]>([{ method: 'terminal_card', amount: booking.price.amount - deposit }]);
  const [terminals, setTerminals] = useState<TerminalDto[]>([]);
  const [lastTerminal, setLastTerminal] = useState<string | null>(() => localStorage.getItem(LAST_TERMINAL_KEY));
  const [confirming, setConfirming] = useState(false);
  const [phase, setPhase] = useState<Phase>({ kind: 'form' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const split = rows.length > 1;

  useEffect(() => { void api.terminals().then((r) => setTerminals(r.terminals)); }, []);

  // With one row, the amount follows what is due (also when the tip changes).
  useEffect(() => {
    setRows((rs) => (rs.length === 1 ? [{ ...rs[0]!, amount: due }] : rs));
  }, [due]);

  const offered = rows.reduce((a, r) => a + r.amount, 0);
  const cash = rows.filter((r) => r.method === 'cash').reduce((a, r) => a + r.amount, 0);
  const change = Math.max(0, offered - due);
  const missing = Math.max(0, due - offered);
  const validSplit = missing === 0 && change <= cash && rows.filter((r) => isIntegrated(r.method)).length <= 1;

  // Poll the attempt while the customer is at the terminal or in the app (production: realtime via the LocationCalendar DO).
  useEffect(() => {
    if (phase.kind !== 'waiting') return;
    const id = setInterval(async () => {
      const a = await api.attempt(phase.attempt.id);
      if (a.status === 'authorised') {
        clearInterval(id);
        setPhase({ kind: 'done', saleNumber: null });
        notifyChanged();
        onPaid();
      } else if (a.status === 'declined' || a.status === 'cancelled') {
        clearInterval(id);
        setPhase({ kind: 'failed', text: t(a.status === 'declined' ? (a.phone ? 'checkout.declinedApp' : 'checkout.declined') : 'checkout.cancelled') });
        notifyChanged();
      }
    }, 800);
    return () => clearInterval(id);
  }, [phase, onPaid]);

  /** Every payment is confirmed in a popup first: no sale from a mis-tap. */
  function pick(method: PaymentMethodId) {
    setError(null);
    setRows([{ method, amount: due }]);
    setConfirming(true);
  }

  async function submit(final: Row[], via: { terminalId?: string; phone?: string }) {
    setConfirming(false);
    setBusy(true);
    setError(null);
    if (via.terminalId) {
      localStorage.setItem(LAST_TERMINAL_KEY, via.terminalId);
      setLastTerminal(via.terminalId);
    }
    try {
      const res = await api.checkout(booking.id, { payments: final.filter((r) => r.amount > 0), tip, ...via });
      if (res.kind === 'completed') {
        setPhase({ kind: 'done', saleNumber: (res.sale as SaleDto).number });
        notifyChanged();
        onPaid();
      } else {
        setPhase({ kind: 'waiting', attempt: res.attempt });
        notifyChanged();
      }
    } catch (err) {
      const code = err instanceof ApiRequestError ? err.body.error : 'internal_error';
      setError(t(`checkout.err.${code}` as MessageKey));
    } finally {
      setBusy(false);
    }
  }

  if (phase.kind === 'waiting') {
    const a = phase.attempt;
    const where = a.phone
      ? t('checkout.waitingApp', { amount: kr(a.amount.amount), phone: fmtPhone(a.phone) })
      : t('checkout.waitingAt', { amount: kr(a.amount.amount), terminal: terminals.find((x) => x.id === a.terminalId)?.name ?? '' });
    return (
      <div className="checkout">
        <div className="tap-wait">
          <div className="nfc-pulse" aria-hidden><span /><span /><span /></div>
          <h3>{t('checkout.waiting')}</h3>
          <p className="muted">{where}</p>
          <button className="btn" onClick={async () => { await api.cancelAttempt(a.id); notifyChanged(); }}>
            {a.phone ? t('checkout.cancelRequest') : t('checkout.cancelTerminal')}
          </button>
        </div>
      </div>
    );
  }
  if (phase.kind === 'done') {
    return (
      <div className="checkout">
        <div className="paid-ok">
          <div className="paid-ok__icon" aria-hidden>✓</div>
          <h3>{t('checkout.paid')}</h3>
          <p className="muted">{phase.saleNumber !== null ? t('checkout.saleNo', { number: phase.saleNumber }) : t('checkout.booked')}</p>
          <a className="link-btn" href="#kasse">{t('checkout.toPos')}</a>
        </div>
      </div>
    );
  }

  return (
    <div className="checkout">
      <table className="receipt">
        <tbody>
          {services.map((s) => <tr key={s.id}><td>{s.name}</td><td>{kr(s.price.amount)}</td></tr>)}
          {deposit > 0 && <tr className="receipt__minus"><td>{t('checkout.deposit')}</td><td>−{kr(deposit)}</td></tr>}
          {tip > 0 && <tr><td>{t('checkout.tip')}</td><td>{kr(tip)}</td></tr>}
          <tr className="receipt__total"><td>{t('checkout.due')}</td><td>{kr(due)}</td></tr>
        </tbody>
      </table>

      <div className="field">
        <span className="field__label">{t('checkout.tip')}</span>
        <div className="chips">
          {TIPS.map((x) => (
            <button key={x} className={`chip${tip === x ? ' is-on' : ''}`} onClick={() => setTip(x)}>{x === 0 ? t('checkout.noTip') : kr(x)}</button>
          ))}
        </div>
      </div>

      {due === 0 && <div className="info">{t('checkout.paidInFull')}</div>}
      {due > 0 && rows.map((row, i) => (
        <div key={i} className="pay-row">
          <div className="field__label">{split ? `${t('checkout.method')} ${i + 1}` : t('checkout.chooseMethod')}</div>
          <div className="method-grid">
            {METHODS.map((m) => (
              <button key={m} className={`method${split && row.method === m ? ' is-on' : ''}`} disabled={busy}
                onClick={() => (split ? setRows(rows.map((r, j) => (j === i ? { ...r, method: m } : r))) : pick(m))}>
                <b>{PAYMENT_METHODS[m].name}</b>
                <small>{t(`checkout.channel.${PAYMENT_METHODS[m].channel}` as MessageKey)}</small>
              </button>
            ))}
          </div>
          {split && (
            <label className="amount-input">
              <span>{row.method === 'cash' ? t('checkout.received') : t('checkout.amount')}</span>
              <input className="input" inputMode="decimal" value={row.amount / 100}
                onChange={(e) => setRows(rows.map((r, j) => (j === i ? { ...r, amount: toKr(e.target.value) } : r)))} />
              <span>kr.</span>
              <button className="link-btn" onClick={() => setRows(rows.filter((_, j) => j !== i))}>{t('checkout.removeRow')}</button>
            </label>
          )}
        </div>
      ))}
      {due > 0 && rows.length < 3 && (
        <button className="link-btn" onClick={() => setRows(split ? [...rows, { method: 'cash', amount: Math.max(0, due - offered) }]
          : [{ method: 'terminal_card', amount: due }, { method: 'cash', amount: 0 }])}>
          {t('checkout.split')}
        </button>
      )}

      {split && missing > 0 && <div className="warn">{t('checkout.missing', { amount: kr(missing) })}</div>}
      {split && change > 0 && <div className="info">{t('checkout.change')}: <b>{kr(change)}</b></div>}
      {phase.kind === 'failed' && <div className="warn">{phase.text}</div>}
      {error && <div className="warn">{error}</div>}

      <div className="checkout__actions">
        <button className="btn btn--ghost" onClick={onBack}>{t('checkout.back')}</button>
        {due === 0 && (
          <button className="btn btn--primary" disabled={busy} onClick={() => void submit([], {})}>{t('checkout.finishVisit')}</button>
        )}
        {due > 0 && split && (
          <button className="btn btn--primary" disabled={!validSplit || busy} onClick={() => setConfirming(true)}>
            {t('checkout.payAmount', { amount: kr(due) })}
          </button>
        )}
      </div>

      {confirming && (
        <ConfirmSheet rows={rows} due={due} terminals={terminals} lastTerminal={lastTerminal}
          onCancel={() => setConfirming(false)} onConfirm={submit} />
      )}
    </div>
  );
}

const fmtPhone = (e164: string) => `${e164.slice(0, 3)} ${e164.slice(3, 5)} ${e164.slice(5, 7)} ${e164.slice(7, 9)} ${e164.slice(9)}`;

/**
 * The confirmation every payment goes through. Terminal: pick the terminal, also when there is only one.
 * MobilePay: type the customer's mobile number (the request goes to their app). Cash, bank transfer and
 * external terminal: confirm the amount (cash: what was received, so change is shown).
 */
function ConfirmSheet({ rows, due, terminals, lastTerminal, onCancel, onConfirm }: {
  rows: Row[]; due: number; terminals: TerminalDto[]; lastTerminal: string | null;
  onCancel: () => void; onConfirm: (rows: Row[], via: { terminalId?: string; phone?: string }) => void;
}) {
  const single = rows.length === 1 ? rows[0]! : null;
  const [received, setReceived] = useState(String(due / 100));
  const [phoneText, setPhoneText] = useState('');
  const terminalRow = rows.find((r) => isTerminal(r.method));
  const appRow = rows.find((r) => PAYMENT_METHODS[r.method].channel === 'app');
  const phone = normalizeDanishPhone(phoneText);
  const cashReceived = toKr(received);
  const final: Row[] = single?.method === 'cash' ? [{ method: 'cash', amount: cashReceived }] : rows;
  const cashShort = single?.method === 'cash' && cashReceived < due;
  const highlighted = terminals.find((x) => x.id === lastTerminal && !x.current)?.id ?? terminals.find((x) => !x.current)?.id;

  return (
    <div className="sheet-backdrop" role="presentation" onClick={onCancel}>
      <div className="sheet" role="dialog" aria-modal="true" aria-label={t('checkout.confirmTitle')} onClick={(e) => e.stopPropagation()}>
        <div className="sheet__eyebrow">{t('checkout.confirmTitle')}</div>
        <div className="sheet__amount">{kr(due)}</div>
        {rows.length > 1 && (
          <ul className="sheet__rows">
            {rows.map((r, i) => <li key={i}><span>{PAYMENT_METHODS[r.method].name}</span><b>{kr(r.amount)}</b></li>)}
          </ul>
        )}

        {terminalRow ? (
          <>
            <h3 className="sheet__title">{t('checkout.pickTerminal')}</h3>
            <p className="muted small">{t('checkout.pickTerminalHint', { amount: kr(terminalRow.amount) })}</p>
            <div className="sheet__options">
              {terminals.map((x) => (
                <button key={x.id} className={`terminal-option${x.id === highlighted ? ' is-last' : ''}`} disabled={!!x.current}
                  onClick={() => onConfirm(final, { terminalId: x.id })}>
                  <Icon name="register" size={22} />
                  <span>
                    <b>{x.name}</b>
                    <small>{x.current ? t('checkout.terminalBusy') : x.id === lastTerminal ? t('checkout.terminalLast') : t('terminal.idle')}</small>
                  </span>
                </button>
              ))}
            </div>
          </>
        ) : appRow ? (
          <form className="sheet__form" onSubmit={(e) => { e.preventDefault(); if (phone) onConfirm(final, { phone }); }}>
            <h3 className="sheet__title">{t('checkout.mobilepayTitle')}</h3>
            <p className="muted small">{t('checkout.mobilepayHint', { amount: kr(appRow.amount) })}</p>
            <label className="phone-input">
              <span>+45</span>
              <input className="input" type="tel" inputMode="tel" autoComplete="off" autoFocus placeholder="12 34 56 78"
                value={phoneText} onChange={(e) => setPhoneText(e.target.value)} aria-label={t('checkout.mobilepayNumber')} />
            </label>
            {phoneText.replace(/\D/g, '').length >= 8 && !phone && <div className="warn">{t('checkout.invalidPhone')}</div>}
            <button className="btn btn--primary sheet__go" disabled={!phone}>{t('checkout.sendRequest', { amount: kr(appRow.amount) })}</button>
          </form>
        ) : (
          <form className="sheet__form" onSubmit={(e) => { e.preventDefault(); if (!cashShort) onConfirm(final, {}); }}>
            {single?.method === 'cash' && (
              <>
                <label className="amount-input amount-input--big">
                  <span>{t('checkout.received')}</span>
                  <input className="input" inputMode="decimal" value={received} autoFocus onFocus={(e) => e.target.select()}
                    onChange={(e) => setReceived(e.target.value)} />
                  <span>kr.</span>
                </label>
                {cashReceived > due && <div className="info">{t('checkout.change')}: <b>{kr(cashReceived - due)}</b></div>}
                {cashShort && <div className="warn">{t('checkout.missing', { amount: kr(due - cashReceived) })}</div>}
              </>
            )}
            <p className="muted small">{single ? t(`checkout.confirmHint.${single.method}` as MessageKey) : t('checkout.confirmHint.split')}</p>
            <button className="btn btn--primary sheet__go" disabled={cashShort}>
              {single ? t('checkout.confirmManual', { amount: kr(due), method: PAYMENT_METHODS[single.method].name.toLowerCase() })
                : t('checkout.confirmSplit', { amount: kr(due) })}
            </button>
          </form>
        )}
        <button className="btn btn--ghost sheet__cancel" onClick={onCancel}>{t('checkout.cancelConfirm')}</button>
      </div>
    </div>
  );
}
