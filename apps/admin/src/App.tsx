import { t, type MessageKey } from '@lightbook/i18n';
import { CalendarPage } from './calendar/CalendarPage';
import { Icon, type IconName } from './Icon';

const NAV: Array<{ key: MessageKey; icon: IconName; active?: boolean }> = [
  { key: 'nav.calendar', icon: 'calendar', active: true },
  { key: 'nav.customers', icon: 'users' },
  { key: 'nav.pos', icon: 'register' },
  { key: 'nav.services', icon: 'scissors' },
  { key: 'nav.staff', icon: 'staff' },
  { key: 'nav.reports', icon: 'chart' },
];

export function App() {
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
              className={`nav__item${item.active ? ' is-active' : ''}`}
              aria-current={item.active ? 'page' : undefined}
              aria-disabled={!item.active}
              title={item.active ? undefined : t('nav.comingSoon')}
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
        <CalendarPage />
      </main>
    </div>
  );
}
