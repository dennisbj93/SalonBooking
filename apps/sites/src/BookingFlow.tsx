import type { PublicHoldDto, PublicSalonDto, ServiceDto, SlotDto } from '@lightbook/contracts';
import { formatMoney, type Money } from '@lightbook/domain';
import { t } from '@lightbook/i18n';
import { useEffect, useMemo, useState } from 'react';
import { PublicApiError, publicApi } from './api';

type Step = 'service' | 'staff' | 'time' | 'details' | 'done';
const STEP_NO: Record<Step, number> = { service: 1, staff: 2, time: 3, details: 4, done: 4 };

const fmtTime = (iso: string, tz: string) =>
  new Intl.DateTimeFormat('da-DK', { timeZone: tz, hour: '2-digit', minute: '2-digit' }).format(new Date(iso));
const fmtDay = (date: string, opts: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat('da-DK', { ...opts, timeZone: 'UTC' }).format(new Date(`${date}T12:00:00Z`));
const dateOf = (iso: string, tz: string) => new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(new Date(iso));
const localDate = (tz: string, offsetDays = 0) => {
  const d = new Date(new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(new Date()) + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() + offsetDays);
  return d.toISOString().slice(0, 10);
};

export function BookingFlow({ slug }: { slug: string }) {
  const api = useMemo(() => publicApi(slug), [slug]);
  const [salon, setSalon] = useState<PublicSalonDto | null>(null);
  const [step, setStep] = useState<Step>('service');
  const [service, setService] = useState<ServiceDto | null>(null);
  const [staffId, setStaffId] = useState<string | null>(null); // null = first available
  const [hold, setHold] = useState<PublicHoldDto | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => { void api.salon().then(setSalon); }, [api]);
  useEffect(() => { window.scrollTo({ top: 0 }); }, [step]);

  if (!salon) return <div className="page"><div className="loading" /></div>;
  const tz = salon.location.timeZone;
  const staffName = (id: string) => salon.staff.find((s) => s.id === id)?.displayName ?? '';

  const back = () => {
    setNotice(null);
    setStep(step === 'details' ? 'time' : step === 'time' ? 'staff' : 'service');
  };

  return (
    <div className="page">
      <header className="hero">
        <div className="hero__mark">S</div>
        <div>
          <h1 className="hero__name">{salon.name}</h1>
          <p className="hero__tagline">{salon.tagline}</p>
          <p className="hero__address">{salon.location.address}</p>
        </div>
      </header>

      {step !== 'done' && (
        <div className="progress" aria-label={t('online.step', { step: STEP_NO[step] })}>
          {[1, 2, 3, 4].map((n) => <span key={n} className={n <= STEP_NO[step] ? 'is-on' : ''} />)}
        </div>
      )}

      {notice && <div className="notice">{notice}</div>}

      {step === 'service' && (
        <section>
          <h2 className="h2">{t('online.chooseService')}</h2>
          {salon.categories.map((cat) => {
            const services = salon.services.filter((s) => s.categoryId === cat.id);
            if (!services.length) return null;
            return (
              <div key={cat.id} className="group">
                <h3 className="group__title">{cat.name}</h3>
                <ul className="list">
                  {services.map((s) => (
                    <li key={s.id}>
                      <button className="row" onClick={() => { setService(s); setStep('staff'); }}>
                        <span className="row__main">
                          <span className="row__title">{s.name}</span>
                          {s.description && <span className="row__desc">{s.description}</span>}
                          <span className="row__meta">{t('online.duration', { minutes: s.durationMinutes })}</span>
                        </span>
                        <span className="row__price">{formatMoney(s.price as Money)}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            );
          })}
        </section>
      )}

      {step === 'staff' && service && (
        <section>
          <BackLink onClick={back} />
          <h2 className="h2">{t('online.chooseStaff')}</h2>
          <ul className="list">
            <li>
              <button className="row" onClick={() => { setStaffId(null); setStep('time'); }}>
                <span className="avatar avatar--any">★</span>
                <span className="row__main">
                  <span className="row__title">{t('online.anyStaff')}</span>
                  <span className="row__desc">{t('online.anyStaffHint')}</span>
                </span>
              </button>
            </li>
            {salon.staff.filter((s) => s.serviceIds.includes(service.id)).map((s) => (
              <li key={s.id}>
                <button className="row" onClick={() => { setStaffId(s.id); setStep('time'); }}>
                  <span className="avatar" style={{ background: s.color }}>{s.initials}</span>
                  <span className="row__main">
                    <span className="row__title">{s.displayName}</span>
                    <span className="row__desc">{s.title}</span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      {step === 'time' && service && (
        <TimeStep
          api={api}
          tz={tz}
          service={service}
          staffId={staffId}
          onBack={back}
          onHeld={(h) => { setHold(h); setNotice(null); setStep('details'); }}
          onTaken={() => setNotice(t('online.slotTaken'))}
        />
      )}

      {step === 'details' && service && hold && (
        <DetailsStep
          api={api}
          tz={tz}
          service={service}
          hold={hold}
          staffName={staffName(hold.staffId)}
          onBack={back}
          onExpired={() => { setHold(null); setNotice(t('online.holdExpired')); setStep('time'); }}
          onDone={() => setStep('done')}
        />
      )}

      {step === 'done' && service && hold && (
        <section className="done">
          <div className="done__check">✓</div>
          <h2 className="h2">{t('online.thanksTitle')}</h2>
          <div className="summary">
            <div className="summary__title">{service.name}</div>
            <div>{fmtDay(dateOf(hold.start, tz), { weekday: 'long', day: 'numeric', month: 'long' })}, {fmtTime(hold.start, tz)}</div>
            <div className="muted">{t('online.with', { name: staffName(hold.staffId) })}</div>
          </div>
          <button className="btn btn--lg btn--block" onClick={() => { setHold(null); setService(null); setStep('service'); }}>
            {t('online.bookAnother')}
          </button>
        </section>
      )}

      <footer className="foot">
        {t('online.poweredBy')}{' '}
        <span className="wordmark" aria-label={t('app.name')}><b>{t('brand.light')}</b><span>{t('brand.book')}</span></span>
        {' · '}{t('app.demoBadge')}
      </footer>
    </div>
  );
}

function BackLink({ onClick }: { onClick: () => void }) {
  return <button className="back" onClick={onClick}>← {t('online.back')}</button>;
}

interface TimeStepProps {
  api: ReturnType<typeof publicApi>;
  tz: string;
  service: ServiceDto;
  staffId: string | null;
  onBack: () => void;
  onHeld: (h: PublicHoldDto) => void;
  onTaken: () => void;
}

function TimeStep({ api, tz, service, staffId, onBack, onHeld, onTaken }: TimeStepProps) {
  const days = useMemo(() => Array.from({ length: 21 }, (_, i) => localDate(tz, i)), [tz]);
  const [date, setDate] = useState(days[0]!);
  const [slots, setSlots] = useState<SlotDto[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => {
    setSlots(null);
    api.availability(service.id, date, staffId ?? undefined).then((r) => setSlots(r.slots)).catch(() => setSlots([]));
  }, [api, service.id, date, staffId]);

  // Skip forward to the first day with free times on first load.
  const [autoAdvanced, setAutoAdvanced] = useState(false);
  useEffect(() => {
    if (autoAdvanced || slots === null) return;
    if (slots.length === 0 && days.indexOf(date) < 13) setDate(days[days.indexOf(date) + 1]!);
    else setAutoAdvanced(true);
  }, [slots, autoAdvanced, date, days]);

  useEffect(() => {
    document.querySelector('.day.is-active')?.scrollIntoView({ block: 'nearest', inline: 'center' });
  }, [date]);

  async function pick(slot: SlotDto) {
    setBusy(slot.start);
    try {
      const hold = await api.hold({ serviceId: service.id, start: slot.start, ...(staffId ? { staffId } : {}) }, crypto.randomUUID());
      onHeld(hold);
    } catch (err) {
      if (err instanceof PublicApiError && err.status === 409) {
        onTaken();
        const r = await api.availability(service.id, date, staffId ?? undefined);
        setSlots(r.slots);
      }
    } finally {
      setBusy(null);
    }
  }

  const groups = slots ? [
    { label: t('online.morning'), items: slots.filter((s) => Number(fmtTime(s.start, tz).slice(0, 2)) < 12) },
    { label: t('online.afternoon'), items: slots.filter((s) => Number(fmtTime(s.start, tz).slice(0, 2)) >= 12) },
  ] : [];

  return (
    <section>
      <BackLink onClick={onBack} />
      <h2 className="h2">{t('online.chooseTime')}</h2>
      <p className="muted lead">{service.name} · {t('online.duration', { minutes: service.durationMinutes })}</p>
      <div className="days" role="tablist">
        {days.map((d) => (
          <button key={d} role="tab" aria-selected={d === date} className={`day${d === date ? ' is-active' : ''}`} onClick={() => { setAutoAdvanced(true); setDate(d); }}>
            <span className="day__wd">{fmtDay(d, { weekday: 'short' }).replace('.', '')}</span>
            <span className="day__d">{fmtDay(d, { day: 'numeric' }).replace('.', '')}</span>
            <span className="day__m">{fmtDay(d, { month: 'short' }).replace('.', '')}</span>
          </button>
        ))}
      </div>
      {slots === null ? (
        <div className="slots-loading" />
      ) : slots.length === 0 ? (
        <p className="empty">{t('online.noTimes')}</p>
      ) : (
        groups.filter((g) => g.items.length).map((g) => (
          <div key={g.label} className="group">
            <h3 className="group__title">{g.label}</h3>
            <div className="slots">
              {g.items.map((s) => (
                <button key={s.start} className="slot" disabled={busy !== null} onClick={() => pick(s)}>
                  {busy === s.start ? '…' : fmtTime(s.start, tz)}
                </button>
              ))}
            </div>
          </div>
        ))
      )}
    </section>
  );
}

interface DetailsProps {
  api: ReturnType<typeof publicApi>;
  tz: string;
  service: ServiceDto;
  hold: PublicHoldDto;
  staffName: string;
  onBack: () => void;
  onExpired: () => void;
  onDone: () => void;
}

function DetailsStep({ api, tz, service, hold, staffName, onBack, onExpired, onDone }: DetailsProps) {
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [terms, setTerms] = useState(false);
  const [marketing, setMarketing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [left, setLeft] = useState(() => Date.parse(hold.expiresAt) - Date.now());
  // One key per confirmation attempt, reused on retry so a double tap never books twice.
  const [key] = useState(() => crypto.randomUUID());

  useEffect(() => {
    const id = setInterval(() => {
      const ms = Date.parse(hold.expiresAt) - Date.now();
      setLeft(ms);
      if (ms <= 0) onExpired();
    }, 1000);
    return () => clearInterval(id);
  }, [hold.expiresAt, onExpired]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      await api.confirm({
        holdId: hold.holdId, acceptedTerms: true, marketingConsent: marketing,
        customer: { name, phone, ...(email ? { email } : {}) },
      }, key);
      onDone();
    } catch (err) {
      if (err instanceof PublicApiError && err.status === 409) onExpired();
    } finally {
      setBusy(false);
    }
  }

  const mm = Math.max(0, Math.floor(left / 60000));
  const ss = String(Math.max(0, Math.floor((left % 60000) / 1000))).padStart(2, '0');

  return (
    <section>
      <BackLink onClick={onBack} />
      <h2 className="h2">{t('online.yourDetails')}</h2>
      <div className="summary">
        <div className="summary__eyebrow">{t('online.summary')}</div>
        <div className="summary__title">{service.name}</div>
        <div>{fmtDay(dateOf(hold.start, tz), { weekday: 'long', day: 'numeric', month: 'long' })}, {fmtTime(hold.start, tz)}–{fmtTime(hold.end, tz)}</div>
        <div className="muted">{t('online.with', { name: staffName })}</div>
        <div className="summary__price">{formatMoney(service.price as Money)}</div>
        <div className="timer">{t('online.holdExpires', { time: `${mm}:${ss}` })}</div>
      </div>
      <form className="form" onSubmit={submit}>
        <label className="field"><span>{t('booking.customerName')}</span>
          <input className="input input--lg" required autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        <label className="field"><span>{t('booking.phone')}</span>
          <input className="input input--lg" required type="tel" inputMode="tel" autoComplete="tel" minLength={8} value={phone} onChange={(e) => setPhone(e.target.value)} />
        </label>
        <label className="field"><span>{t('booking.email')}</span>
          <input className="input input--lg" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />
        </label>
        <label className="check"><input type="checkbox" required checked={terms} onChange={(e) => setTerms(e.target.checked)} /> <span>{t('online.acceptTerms')}</span></label>
        <label className="check"><input type="checkbox" checked={marketing} onChange={(e) => setMarketing(e.target.checked)} /> <span>{t('online.marketingConsent')}</span></label>
        <button className="btn btn--primary btn--lg btn--block" disabled={busy || !terms}>{t('online.confirm')}</button>
      </form>
    </section>
  );
}
