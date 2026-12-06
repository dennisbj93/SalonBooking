import type { TerminalAttemptDto, TerminalDto } from '@lightbook/contracts';
import { formatMoney } from '@lightbook/domain';
import { t } from '@lightbook/i18n';
import { useEffect, useState } from 'react';
import { api, notifyChanged } from '../lib/api';
import { useSalon } from '../lib/useSalon';

/**
 * DEMO ONLY: stands in for the physical NFC terminal. In production the amount
 * appears on the real terminal (Adyen/Nexi via their cloud API) and the result
 * comes back as a provider webhook – the same server call the buttons make here.
 */
export function TerminalSimulator() {
  const [terminals, setTerminals] = useState<TerminalDto[]>([]);
  const [appRequests, setAppRequests] = useState<TerminalAttemptDto[]>([]);
  const [busy, setBusy] = useState(false);
  const salon = useSalon();

  useEffect(() => {
    let alive = true;
    const load = () => api.terminals().then((r) => { if (alive) { setTerminals(r.terminals); setAppRequests(r.appRequests); } }).catch(() => undefined);
    void load();
    const id = setInterval(load, 1000);
    window.addEventListener('lightbook:refresh', load);
    return () => { alive = false; clearInterval(id); window.removeEventListener('lightbook:refresh', load); };
  }, []);

  const active = terminals.find((x) => x.current) ?? null;
  const request = appRequests[0] ?? null;
  const a = active?.current ?? request;
  if (!a) return null;

  async function send(outcome: 'authorised' | 'declined') {
    if (!a) return;
    setBusy(true);
    try {
      await api.terminalEvent(a.id, outcome);
      notifyChanged();
    } finally {
      setBusy(false);
    }
  }

  if (!active?.current && request) {
    return (
      <div className="terminal-sim" role="dialog" aria-label={t('terminal.appTitle')}>
        <div className="terminal-sim__note"><b>{t('terminal.sim')}</b> · {t('terminal.appTitle')}</div>
        <div className="phone-sim">
          <div className="phone-sim__app">MobilePay</div>
          <div className="phone-sim__label">{t('terminal.appRequest')}</div>
          <div className="phone-sim__amount">{formatMoney(request.amount as Parameters<typeof formatMoney>[0])}</div>
          <div className="phone-sim__to">{salon?.name} · {request.phone?.replace(/^\+45(\d{2})(\d{2})(\d{2})(\d{2})$/, '+45 $1 $2 $3 $4')}</div>
          <div className="phone-sim__keys">
            <button className="btn btn--primary" disabled={busy} onClick={() => send('authorised')}>{t('terminal.appApprove')}</button>
            <button className="btn" disabled={busy} onClick={() => send('declined')}>{t('terminal.decline')}</button>
          </div>
        </div>
      </div>
    );
  }
  if (!active) return null;
  return (
    <div className="terminal-sim" role="dialog" aria-label={t('terminal.sim')}>
      <div className="terminal-sim__note"><b>{t('terminal.sim')}</b> · {t('terminal.simNote')}</div>
      <div className="terminal">
        <div className="terminal__screen">
          <div className="terminal__name">{active.name}</div>
          <div className="terminal__amount">{formatMoney(a.amount as Parameters<typeof formatMoney>[0])}</div>
          <div className="terminal__method">{a.methodName}{a.customer ? ` · ${a.customer}` : ''}</div>
          <div className="terminal__nfc" aria-hidden>
            <svg viewBox="0 0 24 24" width="44" height="44" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round">
              <path d="M6 8.5a6 6 0 0 1 0 7M9.5 6a10 10 0 0 1 0 12M13 3.5a14 14 0 0 1 0 17" />
            </svg>
          </div>
          <div className="terminal__hint">{t('terminal.tap')}</div>
        </div>
        <div className="terminal__keys">
          <button className="btn btn--primary" disabled={busy} onClick={() => send('authorised')}>{t('terminal.approve')}</button>
          <button className="btn" disabled={busy} onClick={() => send('declined')}>{t('terminal.decline')}</button>
        </div>
      </div>
    </div>
  );
}
