import { t, type MessageKey } from '@lightbook/i18n';
import { useEffect, useState } from 'react';
import { CalendarPage } from './calendar/CalendarPage';
import { Icon, type IconName } from './Icon';
import { PosPage } from './pos/PosPage';
import { TerminalSimulator } from './pos/TerminalSimulator';

type Page = 'calendar' | 'kasse';
const NAV: Array<{ key: MessageKey; icon: IconName; page?: Page }> = [
  { key: 'nav.calendar', icon: 'calendar', page: 'calendar' },
  { key: 'nav.customers', icon: 'users' },
  { key: 'nav.pos', icon: 'register', page: 'kasse' },
  { key: 'nav.services', icon: 'scissors' },
  { key: 'nav.staff', icon: 'staff' },
  { key: 'nav.reports', icon: 'chart' },
];

const pageFromHash = (): Page => (window.location.hash === '#kasse' ? 'kasse' : 'calendar');

export function App() {
  const [page, setPage] = useState<Page>(pageFromHash);
  useEffect(() => {
    const onHash = () => setPage(pageFromHash());
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  return (
    <div className="shell">
      <aside className="sidebar">
        <div className="brand">
          <span className="brand__mark">S</span>
          <span className="brand__name">Salon Nord</span>
        </div>
        <nav className="nav">
          {NAV.map((item) => (
            <a
              key={item.key}
              href={item.page ? `#${item.page === 'kasse' ? 'kasse' : ''}` : undefined}
              onClick={item.page ? () => setPage(item.page!) : undefined}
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
          <div className="product wordmark" aria-label={t('app.name')}>
            <b>{t('brand.light')}</b><span>{t('brand.book')}</span>
            <small className="wordmark__tagline">{t('brand.tagline')}</small>
          </div>
        </div>
      </aside>
      <main className="main">
        {page === 'calendar' ? <CalendarPage /> : <PosPage />}
      </main>
      <TerminalSimulator />
    </div>
  );
}
