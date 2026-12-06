import { t, type MessageKey } from '@lightbook/i18n';
import logoUrl from '@lightbook/ui/assets/lightbook-logo.png';
import { useEffect, useState } from 'react';
import { CalendarPage } from './calendar/CalendarPage';
import { Icon, type IconName } from './Icon';
import { InvoicesPage } from './invoices/InvoicesPage';
import { PosPage } from './pos/PosPage';
import { TerminalSimulator } from './pos/TerminalSimulator';
import { useSalon } from './lib/useSalon';

type Page = 'calendar' | 'kasse' | 'fakturaer';
const NAV: Array<{ key: MessageKey; icon: IconName; page?: Page }> = [
  { key: 'nav.calendar', icon: 'calendar', page: 'calendar' },
  { key: 'nav.customers', icon: 'users' },
  { key: 'nav.pos', icon: 'register', page: 'kasse' },
  { key: 'nav.invoices', icon: 'invoice', page: 'fakturaer' },
  { key: 'nav.services', icon: 'scissors' },
  { key: 'nav.staff', icon: 'staff' },
  { key: 'nav.reports', icon: 'chart' },
];

/** Routes: #kasse, #fakturaer and #fakturaer/<id>; everything else is the calendar. */
function route(): { page: Page; invoiceId: string | null } {
  const [head, id] = window.location.hash.slice(1).split('/');
  if (head === 'kasse') return { page: 'kasse', invoiceId: null };
  if (head === 'fakturaer') return { page: 'fakturaer', invoiceId: id || null };
  return { page: 'calendar', invoiceId: null };
}

export function App() {
  const [{ page, invoiceId }, setRoute] = useState(route);
  const salon = useSalon();
  const go = (hash: string) => {
    window.history.pushState(null, '', hash || window.location.pathname + window.location.search);
    setRoute(route());
    document.querySelector('.main')?.scrollTo(0, 0);
  };
  useEffect(() => {
    const onHash = () => setRoute(route());
    window.addEventListener('hashchange', onHash);
    window.addEventListener('popstate', onHash);
    return () => { window.removeEventListener('hashchange', onHash); window.removeEventListener('popstate', onHash); };
  }, []);

  return (
    <div className="shell">
      <aside className="sidebar no-print">
        <div className="brand">
          {salon?.logoUrl ? (
            <>
              <img className="brand__logo" src={salon.logoUrl} alt={salon.name} />
              {salon.markUrl && <img className="brand__markimg" src={salon.markUrl} alt={salon.name} />}
            </>
          ) : (
            <>
              <span className="brand__mark">{salon?.name.charAt(0) ?? ''}</span>
              <span className="brand__name">{salon?.name ?? ''}</span>
            </>
          )}
        </div>
        <nav className="nav">
          {NAV.map((item) => (
            <a
              key={item.key}
              href={item.page ? `#${item.page === 'calendar' ? '' : item.page}` : undefined}
              onClick={item.page ? (e) => { e.preventDefault(); go(item.page === 'calendar' ? '' : `#${item.page}`); } : undefined}
              className={`nav__item${item.page === page ? ' is-active' : ''}`}
              aria-current={item.page === page ? 'page' : undefined}
              aria-disabled={!item.page}
              title={item.page ? undefined : t('nav.comingSoon')}
            >
              <Icon name={item.icon} />
              <span>{t(item.key)}</span>
            </a>
          ))}
        </nav>
        <div className="nav nav--bottom">
          <a className="nav__item" aria-disabled title={t('nav.comingSoon')}>
            <Icon name="settings" />
            <span>{t('nav.settings')}</span>
          </a>
          <div className="user">
            <span className="avatar" style={{ background: '#5f7d6b' }}>DB</span>
            <div>
              <div className="user__name">Dennis</div>
              <div className="user__role">Ejer · <span className="demo-badge">{t('app.demoBadge')}</span></div>
            </div>
          </div>
          <div className="product logo-block">
            <img className="logo" src={logoUrl} alt={t('app.name')} />
            <small className="wordmark__tagline">{t('brand.tagline')}</small>
          </div>
        </div>
      </aside>
      <main className="main">
        {page === 'calendar' && <CalendarPage />}
        {page === 'kasse' && <PosPage onOpenInvoice={(id) => go(`#fakturaer/${id}`)} />}
        {page === 'fakturaer' && <InvoicesPage openId={invoiceId} onOpen={(id) => go(id ? `#fakturaer/${id}` : '#fakturaer')} />}
      </main>
      <TerminalSimulator />
    </div>
  );
}
