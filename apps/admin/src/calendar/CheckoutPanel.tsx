import type { BookingDto, CalendarDayDto, PaymentMethodId, SaleDto, TerminalAttemptDto, TerminalDto } from '@lightbook/contracts';
import { formatMoney, money, PAYMENT_METHODS } from '@lightbook/domain';
import { t, type MessageKey } from '@lightbook/i18n';
import { useEffect, useMemo, useState } from 'react';
import { Icon } from '../Icon';
import { ApiRequestError, api, notifyChanged } from '../lib/api';

const kr = (amount: number) => formatMoney(money(amount));
const METHODS: PaymentMethodId[] = ['terminal_card', 'mobilepay', 'cash', 'external_card', 'bank_transfer'];
const TIPS = [0, 2000, 5000, 10000];
const LAST_TERMINAL_KEY = 'lightbook.lastTerminal';
const isTerminal = (m: PaymentMethodId) => PAYMENT_METHODS[m].channel === 'terminal';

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
  const [terminalId, setTerminalId] = useState<string>('');
  const [picking, setPicking] = useState(false);
  const [phase, setPhase] = useState<Phase>({ kind: 'form' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void api.terminals().then((r) => {
      setTerminals(r.terminals);
      const last = localStorage.getItem(LAST_TERMINAL_KEY);
      setTerminalId((id) => id || r.terminals.find((x) => x.id === last)?.id || r.terminals[0]?.id || '');
    });
  }, []);

  // With one row, the amount follows what is due (also when the tip changes).
  useEffect(() => {
    setRows((rs) => (rs.length === 1 ? [{ ...rs[0]!, amount: due }] : rs));
  }, [due]);

  const offered = rows.reduce((a, r) => a + r.amount, 0);
  const cash = rows.filter((r) => r.method === 'cash').reduce((a, r) => a + r.amount, 0);
  const change = Math.max(0, offered - due);
  const missing = Math.max(0, due - offered);
  const terminalRow = rows.find((r) => isTerminal(r.method));
  const valid = missing === 0 && change <= cash && rows.filter((r) => isTerminal(r.method)).length <= 1 && (!terminalRow || terminals.length > 0);

  // Poll the attempt while the customer is at the terminal (production: realtime via the LocationCalendar DO).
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
        setPhase({ kind: 'failed', text: t(a.status === 'declined' ? 'checkout.declined' : 'checkout.cancelled') });
        notifyChanged();
      }
    }, 800);
    return () => clearInterval(id);
  }, [phase, onPaid]);

  /** With more than one terminal the staff picks one in a popup; with one it goes straight there. */
  function onPrimary() {
    if (terminalRow && terminals.length > 1) setPicking(true);
    else void submit(terminalRow ? terminals[0]?.id ?? terminalId : undefined);
  }

  async function submit(viaTerminal?: string) {
    setPicking(false);
    setBusy(true);
    setError(null);
    if (viaTerminal) {
      setTerminalId(viaTerminal);
      localStorage.setItem(LAST_TERMINAL_KEY, viaTerminal);
    }
    try {
      const res = await api.checkout(booking.id, {
        payments: rows.filter((r) => r.amount > 0), tip, ...(terminalRow && viaTerminal ? { terminalId: viaTerminal } : {}),
      });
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

  const terminalName = useMemo(() => terminals.find((x) => x.id === terminalId)?.name ?? '', [terminals, terminalId]);

  if (phase.kind === 'waiting') {
    return (
      <div className="checkout">
        <div className="tap-wait">
          <div className="nfc-pulse" aria-hidden><span /><span /><span /></div>
          <h3>{t('checkout.waiting')}</h3>
          <p className="muted">{t('checkout.waitingAt', { amount: kr(phase.attempt.amount.amount), terminal: terminalName })}</p>
          <button className="btn" onClick={async () => { await api.cancelAttempt(phase.attempt.id); notifyChanged(); }}>
            {t('checkout.cancelTerminal')}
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

      {rows.map((row, i) => (
        <div key={i} className="pay-row">
          <div className="field__label">{t('checkout.method')}{rows.length > 1 ? ` ${i + 1}` : ''}</div>
          <div className="method-grid">
            {METHODS.map((m) => (
              <button key={m} className={`method${row.method === m ? ' is-on' : ''}`}
                onClick={() => setRows(rows.map((r, j) => (j === i ? { ...r, method: m } : r)))}>
                <b>{PAYMENT_METHODS[m].name}</b>
                <small>{t(`checkout.channel.${PAYMENT_METHODS[m].channel}` as MessageKey)}</small>
              </button>
            ))}
          </div>
          {(rows.length > 1 || row.method === 'cash') && (
            <label className="amount-input">
              <span>{row.method === 'cash' ? t('checkout.received') : 'Beløb'}</span>
              <input className="input" inputMode="numeric" value={row.amount / 100}
                onChange={(e) => {
                  const v = Math.round(Number(e.target.value.replace(',', '.')) * 100) || 0;
                  setRows(rows.map((r, j) => (j === i ? { ...r, amount: v } : r)));
                }} />
              <span>kr.</span>
              {rows.length > 1 && <button className="link-btn" onClick={() => setRows(rows.filter((_, j) => j !== i))}>Fjern</button>}
            </label>
          )}
        </div>
      ))}
      {rows.length < 3 && (
        <button className="link-btn" onClick={() => setRows([...rows, { method: 'cash', amount: Math.max(0, due - offered) }])}>
          {t('checkout.split')}
        </button>
      )}

      {missing > 0 && <div className="warn">{t('checkout.missing', { amount: kr(missing) })}</div>}
      {change > 0 && <div className="info">{t('checkout.change')}: <b>{kr(change)}</b></div>}
      {phase.kind === 'failed' && <div className="warn">{phase.text}</div>}
      {error && <div className="warn">{error}</div>}

      <div className="checkout__actions">
        <button className="btn btn--ghost" onClick={onBack}>{t('checkout.back')}</button>
        <button className="btn btn--primary" disabled={!valid || busy} onClick={onPrimary}>
          {terminalRow ? t('checkout.sendToTerminal', { amount: kr(terminalRow.amount) }) : t('checkout.register')}
        </button>
      </div>
      {picking && terminalRow && (
        <div className="sheet-backdrop" role="presentation" onClick={() => setPicking(false)}>
          <div className="sheet" role="dialog" aria-modal="true" aria-label={t('checkout.pickTerminal')} onClick={(e) => e.stopPropagation()}>
            <h3 className="sheet__title">{t('checkout.pickTerminal')}</h3>
            <p className="muted small">{t('checkout.pickTerminalHint', { amount: kr(terminalRow.amount) })}</p>
            <div className="sheet__options">
              {terminals.map((x) => (
                <button key={x.id} className={`terminal-option${x.id === terminalId ? ' is-last' : ''}`} disabled={!!x.current} onClick={() => void submit(x.id)}>
                  <Icon name="register" size={22} />
                  <span>
                    <b>{x.name}</b>
                    <small>{x.current ? t('checkout.terminalBusy') : x.id === terminalId ? t('checkout.terminalLast') : t('terminal.idle')}</small>
                  </span>
                </button>
              ))}
            </div>
            <button className="btn btn--ghost sheet__cancel" onClick={() => setPicking(false)}>{t('checkout.back')}</button>
          </div>
        </div>
      )}
    </div>
  );
}
