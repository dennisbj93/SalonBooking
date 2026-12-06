import type { PublicHoldDto, PublicSalonDto, ServiceDto, SlotDto } from '@lightbook/contracts';
import { formatMoney, type Money } from '@lightbook/domain';
import { t } from '@lightbook/i18n';
import { useEffect, useMemo, useState } from 'react';
import { PublicApiError, publicApi } from './api';

type Step = 'location' | 'service' | 'addons' | 'staff' | 'time' | 'details' | 'done';
const STEP_NO: Record<Step, number> = { location: 1, service: 1, addons: 1, staff: 2, time: 3, details: 4, done: 4 };

const fmtTime = (iso: string, tz: string) =>
  new Intl.DateTimeFormat('da-DK', { timeZone: tz, hour: '2-digit', minute: '2-digit' }).format(new Date(iso));
const fmtDay = (date: string, opts: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat('da-DK', { ...opts, timeZone: 'UTC' }).format(new Date(`${date}T12:00:00Z`));
const dateOf = (iso: string, tz: string) => new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(new Date(iso));
/** Selected services in the order they will be performed (colour before cut). */
function inComboOrder(all: ServiceDto[], ids: string[]): ServiceDto[] {
  return ids
    .map((id, i) => ({ s: all.find((x) => x.id === id)!, i }))
    .filter((x) => x.s)
    .sort((a, b) => a.s.comboPosition - b.s.comboPosition || a.i - b.i)
    .map((x) => x.s);
}
const sumMoney = (xs: Money[]): Money => ({ amount: xs.reduce((a, m) => a + m.amount, 0), currency: 'DKK' });
const MAX_ADD_ONS = 4;

const localDate = (tz: string, offsetDays = 0) => {
  const d = new Date(new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(new Date()) + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() + offsetDays);
  return d.toISOString().slice(0, 10);
};

export function BookingFlow({ slug }: { slug: string }) {
  const api = useMemo(() => publicApi(slug), [slug]);
  const [all, setAll] = useState<PublicSalonDto | null>(null);
  const [step, setStep] = useState<Step>('service');
  const [locationId, setLocationId] = useState<string | null>(null);
  const [mainId, setMainId] = useState<string | null>(null);
  const [addOnIds, setAddOnIds] = useState<string[]>([]);
  const [staffId, setStaffId] = useState<string | null>(null); // null = first available
  const [hold, setHold] = useState<PublicHoldDto | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    void api.salon().then((s) => {
      setAll(s);
      // A salon with several locations (afdelinger) asks where first; with one, that step is skipped.
      if (s.locations.length === 1) setLocationId(s.locations[0]!.id);
      else setStep('location');
    });
  }, [api]);
  useEffect(() => { window.scrollTo({ top: 0 }); }, [step]);
  // Only what the chosen location offers: its services and the staff who work there.
  const salon = useMemo(() => all && {
    ...all,
    services: all.services.filter((s) => !locationId || s.locationIds.includes(locationId)),
    staff: all.staff.filter((s) => !locationId || s.locationIds.includes(locationId)),
  }, [all, locationId]);

  if (!salon || !all) return <div className="page"><div className="loading" /></div>;
  const multi = all.locations.length > 1;
  const location = all.locations.find((l) => l.id === locationId) ?? null;
  const tz = (location ?? all.locations[0]!).timeZone;
  const chooseLocation = (id: string) => {
    if (id !== locationId) { setMainId(null); setAddOnIds([]); setStaffId(null); }
    setLocationId(id);
    setStep('service');
  };
  const main = salon.services.find((s) => s.id === mainId) ?? null;
  const chosen = inComboOrder(salon.services, main ? [main.id, ...addOnIds] : []);
  // Add-ons the salon offers for the main service that at least one staff member can do together with it.
  const offeredAddOns = main
    ? main.addOnIds.map((id) => salon.services.find((s) => s.id === id)!).filter((a) =>
        a && salon.staff.some((st) => st.serviceIds.includes(main.id) && st.serviceIds.includes(a.id)))
    : [];
  const totalPrice = sumMoney(chosen.map((s) => s.price as Money));
  const totalMinutes = chosen.reduce((a, s) => a + s.durationMinutes, 0);
  const totalPrepay = sumMoney(chosen.map((s) => s.prepayment.amount as Money));
  const toggleAddOn = (id: string) =>
    setAddOnIds((ids) => (ids.includes(id) ? ids.filter((x) => x !== id) : ids.length < MAX_ADD_ONS ? [...ids, id] : ids));
  const chooseMain = (id: string) => {
    const s = salon.services.find((x) => x.id === id)!;
    setMainId(id);
    setAddOnIds([]);
    const hasAddOns = s.addOnIds.some((a) => salon.staff.some((st) => st.serviceIds.includes(id) && st.serviceIds.includes(a)));
    setStep(hasAddOns ? 'addons' : 'staff');
  };
  const staffName = (id: string) => salon.staff.find((s) => s.id === id)?.displayName ?? '';

  const back = () => {
    setNotice(null);
    setStep(step === 'details' ? 'time' : step === 'time' ? 'staff' : step === 'staff' && offeredAddOns.length ? 'addons'
      : step === 'service' ? 'location' : 'service');
  };

  return (
    <div className="page">
      <header className={`hero${salon.logoUrl ? ' hero--logo' : ''}`}>
        {salon.logoUrl ? <img className="hero__logo" src={salon.logoUrl} alt="" /> : <div className="hero__mark">{salon.name.charAt(0)}</div>}
        <div>
          <h1 className={`hero__name${salon.logoUrl ? ' visually-hidden' : ''}`}>{salon.name}</h1>
          <p className="hero__tagline">{salon.tagline}</p>
          {location?.address && <p className="hero__address">{multi ? `${location.shortName} · ` : ''}{location.address}</p>}
        </div>
      </header>

      {step !== 'done' && (
        <div className="progress" aria-label={t('online.step', { step: STEP_NO[step] })}>
          {[1, 2, 3, 4].map((n) => <span key={n} className={n <= STEP_NO[step] ? 'is-on' : ''} />)}
        </div>
      )}

      {notice && <div className="notice">{notice}</div>}

      {step === 'location' && (
        <section>
          <h2 className="h2">{t('online.chooseLocation')}</h2>
          <p className="muted lead">{t('online.locationHint')}</p>
          <ul className="list">
            {all.locations.map((l) => (
              <li key={l.id}>
                <button className="row row--select" onClick={() => chooseLocation(l.id)}>
                  <span className="loc-pin" aria-hidden>
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round">
                      <path d="M12 21s-7-6.2-7-11.5a7 7 0 0 1 14 0C19 14.8 12 21 12 21ZM12 12.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5Z" />
                    </svg>
                  </span>
                  <span className="row__main">
                    <span className="row__title">{l.shortName}</span>
                    <span className="row__desc">{l.address || l.name}</span>
                  </span>
                  <span className="row__chevron" aria-hidden>›</span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      {step === 'service' && (
        <section>
          {multi && location && (
            <div className="chosen chosen--location">
              <span className="row__main">
                <span className="chosen__label">{t('location.label')}</span>
                <span className="row__title">{location.shortName}</span>
              </span>
              <button className="link" onClick={() => setStep('location')}>{t('online.change')}</button>
            </div>
          )}
          <h2 className="h2">{t('online.chooseService')}</h2>
          {salon.categories.map((cat) => {
            const services = salon.services.filter((s) => s.categoryId === cat.id && !s.addOnOnly);
            if (!services.length) return null;
            return (
              <div key={cat.id} className="group">
                <h3 className="group__title">{cat.name}</h3>
                <ul className="list">
                  {services.map((s) => (
                    <li key={s.id}>
                      <button className="row row--select" onClick={() => chooseMain(s.id)}>
                        <span className="row__main">
                          <span className="row__title">{s.name}</span>
                          {s.description && <span className="row__desc">{s.description}</span>}
                          <ServiceMeta s={s} />
                        </span>
                        <span className="row__price">{formatMoney(s.price as Money)}</span>
                        <span className="row__chevron" aria-hidden>›</span>
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            );
          })}
        </section>
      )}

      {step === 'addons' && main && (
        <section>
          <BackLink onClick={back} />
          <h2 className="h2">{t('online.addOnsTitle')}</h2>
          <div className="chosen">
            <span className="row__main">
              <span className="chosen__label">{t('online.yourChoice')}</span>
              <span className="row__title">{main.name}</span>
              <ServiceMeta s={main} />
            </span>
            <span className="row__price">{formatMoney(main.price as Money)}</span>
            <button className="link" onClick={() => { setMainId(null); setAddOnIds([]); setStep('service'); }}>{t('online.change')}</button>
          </div>
          <h3 className="group__title">{t('online.addOnsHint')}</h3>
          <ul className="list">
            {offeredAddOns.map((s) => {
              const on = addOnIds.includes(s.id);
              return (
                <li key={s.id}>
                  <button className={`row row--select${on ? ' is-on' : ''}`} aria-pressed={on} onClick={() => toggleAddOn(s.id)}>
                    <span className="tick" aria-hidden>{on ? '✓' : '+'}</span>
                    <span className="row__main">
                      <span className="row__title">{s.name}</span>
                      {s.description && <span className="row__desc">{s.description}</span>}
                      <ServiceMeta s={s} />
                    </span>
                    <span className="row__price">+{formatMoney(s.price as Money)}</span>
                  </button>
                </li>
              );
            })}
          </ul>
          <div className="cart" role="region" aria-label={t('online.yourSelection')}>
            <div className="cart__text">
              <strong>{chosen.map((s) => s.name).join(' + ')}</strong>
              <span>{t('online.duration', { minutes: totalMinutes })} · {formatMoney(totalPrice)}</span>
            </div>
            <button className="btn btn--primary btn--lg" onClick={() => setStep('staff')}>
              {addOnIds.length ? t('online.continue') : t('online.continueWithout')}
            </button>
          </div>
        </section>
      )}

      {step === 'staff' && chosen.length > 0 && (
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
            {salon.staff.filter((s) => chosen.every((c) => s.serviceIds.includes(c.id))).map((s) => (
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

      {step === 'time' && chosen.length > 0 && (
        <TimeStep
          api={api}
          tz={tz}
          locationId={locationId!}
          services={chosen}
          totalMinutes={totalMinutes}
          staffId={staffId}
          onBack={back}
          onHeld={(h) => { setHold(h); setNotice(null); setStep('details'); }}
          onTaken={() => setNotice(t('online.slotTaken'))}
        />
      )}

      {step === 'details' && chosen.length > 0 && hold && (
        <DetailsStep
          api={api}
          tz={tz}
          services={chosen}
          hold={hold}
          staffName={staffName(hold.staffId)}
          onBack={back}
          onExpired={() => { setHold(null); setNotice(t('online.holdExpired')); setStep('time'); }}
          onDone={(paid) => { setHold({ ...hold, prepayment: paid }); setStep('done'); }}
        />
      )}

      {step === 'done' && chosen.length > 0 && hold && (
        <section className="done">
          <div className="done__check">✓</div>
          <h2 className="h2">{t('online.thanksTitle')}</h2>
          <div className="summary">
            <div className="summary__title">{chosen.map((s) => s.name).join(' + ')}</div>
            <div>{fmtDay(dateOf(hold.start, tz), { weekday: 'long', day: 'numeric', month: 'long' })}, {fmtTime(hold.start, tz)}</div>
            <div className="muted">{t('online.with', { name: staffName(hold.staffId) })}{multi && location ? ` · ${location.name}` : ''}</div>
            {location?.address && multi && <div className="muted">{location.address}</div>}
            {hold.prepayment.amount > 0 && (
              <div className="summary__price">
                {t('online.paidNow', { amount: formatMoney(hold.prepayment as Money) })}
                {hold.prepayment.amount < hold.total.amount &&
                  ` · ${t('online.payRestInSalon', { amount: formatMoney({ amount: hold.total.amount - hold.prepayment.amount, currency: 'DKK' }) })}`}
              </div>
            )}
          </div>
          <button className="btn btn--lg btn--block" onClick={() => { setHold(null); setMainId(null); setAddOnIds([]); setStep('service'); }}>
            {t('online.bookAnother')}
          </button>
        </section>
      )}

      <footer className="foot">{t('online.poweredBy')}</footer>
    </div>
  );
}

function BackLink({ onClick }: { onClick: () => void }) {
  return <button className="back" onClick={onClick}>← {t('online.back')}</button>;
}

interface TimeStepProps {
  api: ReturnType<typeof publicApi>;
  tz: string;
  locationId: string;
  services: ServiceDto[];
  totalMinutes: number;
  staffId: string | null;
  onBack: () => void;
  onHeld: (h: PublicHoldDto) => void;
  onTaken: () => void;
}

function TimeStep({ api, tz, locationId, services, totalMinutes, staffId, onBack, onHeld, onTaken }: TimeStepProps) {
  const ids = services.map((s) => s.id);
  const idsKey = ids.join(',');
  const days = useMemo(() => Array.from({ length: 21 }, (_, i) => localDate(tz, i)), [tz]);
  const [date, setDate] = useState(days[0]!);
  const [slots, setSlots] = useState<SlotDto[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => {
    setSlots(null);
    api.availability(locationId, ids, date, staffId ?? undefined).then((r) => setSlots(r.slots)).catch(() => setSlots([]));
  }, [api, locationId, idsKey, date, staffId]); // eslint-disable-line react-hooks/exhaustive-deps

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
      const hold = await api.hold({ locationId, serviceIds: ids, start: slot.start, ...(staffId ? { staffId } : {}) }, crypto.randomUUID());
      onHeld(hold);
    } catch (err) {
      if (err instanceof PublicApiError && err.status === 409) {
        onTaken();
        const r = await api.availability(locationId, ids, date, staffId ?? undefined);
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
      <p className="muted lead">{services.map((s) => s.name).join(' + ')} · {t('online.duration', { minutes: totalMinutes })}</p>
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
  services: ServiceDto[];
  hold: PublicHoldDto;
  staffName: string;
  onBack: () => void;
  onExpired: () => void;
  /** With what was actually paid online (the client may have chosen to pay everything). */
  onDone: (paid: Money) => void;
}

function DetailsStep({ api, tz, services, hold, staffName, onBack, onExpired, onDone }: DetailsProps) {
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

  const required = hold.prepayment as Money;
  const total = hold.total as Money;
  // The client may always pay everything now, e.g. a parent booking for a child who comes alone.
  const [payFull, setPayFull] = useState(false);
  const prepay = payFull ? total : required;
  const mustPay = prepay.amount > 0;
  const canChoose = required.amount < total.amount;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const res = await api.confirm({
        holdId: hold.holdId, acceptedTerms: true, marketingConsent: marketing,
        customer: { name, phone, ...(email ? { email } : {}) },
        // Draft: built-in test payment. Production: redirect to the payment provider, confirm on webhook.
        ...(mustPay ? { payment: { method: 'test_card' } } : {}),
        payFull,
      }, key);
      onDone((res as { paid?: Money }).paid ?? prepay);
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
        <div className="summary__title">{services.map((s) => s.name).join(' + ')}</div>
        <div>{fmtDay(dateOf(hold.start, tz), { weekday: 'long', day: 'numeric', month: 'long' })}, {fmtTime(hold.start, tz)}–{fmtTime(hold.end, tz)}</div>
        <div className="muted">{t('online.with', { name: staffName })}</div>
        <div className="summary__price">{t('online.total')}: {formatMoney(total)}</div>
        {!canChoose && <div className="prepay">{t('online.prepayAllNow', { amount: formatMoney(total) })}</div>}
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
        {canChoose && (
          <fieldset className="pay-choice">
            <legend>{t('online.howToPay')}</legend>
            <label className={`pay-option${!payFull ? ' is-on' : ''}`}>
              <input type="radio" name="pay" checked={!payFull} onChange={() => setPayFull(false)} />
              <span>
                <b>{required.amount > 0 ? t('online.payDepositOption', { amount: formatMoney(required) }) : t('online.payInSalonOption')}</b>
                <small>{required.amount > 0
                  ? t('online.payRestInSalonHint', { amount: formatMoney({ amount: total.amount - required.amount, currency: 'DKK' }) })
                  : t('online.payInSalonHint')}</small>
              </span>
            </label>
            <label className={`pay-option${payFull ? ' is-on' : ''}`}>
              <input type="radio" name="pay" checked={payFull} onChange={() => setPayFull(true)} />
              <span>
                <b>{t('online.payFullOption', { amount: formatMoney(total) })}</b>
                <small>{t('online.payFullHint')}</small>
              </span>
            </label>
          </fieldset>
        )}
        <label className="check"><input type="checkbox" required checked={terms} onChange={(e) => setTerms(e.target.checked)} /> <span>{t('online.acceptTerms')}</span></label>
        <label className="check"><input type="checkbox" checked={marketing} onChange={(e) => setMarketing(e.target.checked)} /> <span>{t('online.marketingConsent')}</span></label>
        {mustPay && (
          <div className="card-pay">
            <div className="card-pay__head">{t('online.paymentTitle')}<span className="test-badge">{t('online.testPayment')}</span></div>
            <div className="card-pay__row"><span>{t('online.cardNumber')}</span><span className="mono">4111 1111 1111 1111</span></div>
            <p className="faint card-pay__note">{t('online.testPaymentNote')}</p>
          </div>
        )}
        <button className="btn btn--primary btn--lg btn--block" disabled={busy || !terms}>
          {mustPay ? t('online.payAndConfirm', { amount: formatMoney(prepay) }) : t('online.confirm')}
        </button>
      </form>
    </section>
  );
}

function ServiceMeta({ s }: { s: ServiceDto }) {
  return (
    <span className="row__meta">
      {t('online.duration', { minutes: s.durationMinutes })}
      {s.prepayment.mode === 'full' && ` · ${t('online.prepayFull')}`}
      {s.prepayment.mode === 'deposit' && ` · ${t('online.depositOf', { amount: formatMoney(s.prepayment.amount as Money) })}`}
    </span>
  );
}
