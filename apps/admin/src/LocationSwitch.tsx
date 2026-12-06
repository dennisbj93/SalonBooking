import { t } from '@lightbook/i18n';
import { Icon } from './Icon';
import { setCurrentLocation, useLocations } from './lib/location';

/**
 * Switches the location (afdeling) the whole admin works in. Hidden for a salon
 * with one location. "sidebar": a compact picker under the salon logo (a native
 * select, so phones and tablets get their own picker). "sheet": a list in the
 * phone menu.
 */
export function LocationSwitch({ variant, onPicked }: { variant: 'sidebar' | 'sheet'; onPicked?: () => void }) {
  const { locations, current } = useLocations();
  if (locations.length < 2 || !current) return null;

  if (variant === 'sheet') {
    return (
      <div className="loc-sheet" role="radiogroup" aria-label={t('location.switch')}>
        <div className="loc-sheet__label">{t('location.label')}</div>
        {locations.map((l) => (
          <button key={l.id} type="button" role="radio" aria-checked={l.id === current.id}
            className={`loc-sheet__item${l.id === current.id ? ' is-on' : ''}`}
            onClick={() => { setCurrentLocation(l.id); onPicked?.(); }}>
            <Icon name="pin" size={18} />
            <span>
              <b>{l.shortName}</b>
              {l.address && <small>{l.address}</small>}
            </span>
          </button>
        ))}
      </div>
    );
  }

  return (
    <label className="loc-switch" title={t('location.switch')}>
      <Icon name="pin" size={16} />
      <span className="loc-switch__text">
        <small>{t('location.label')}</small>
        <b>{current.shortName}</b>
      </span>
      <span className="loc-switch__abbr" aria-hidden>{current.shortName.slice(0, 2)}</span>
      <Icon name="chevronDown" size={14} />
      <select aria-label={t('location.switch')} value={current.id} onChange={(e) => setCurrentLocation(e.target.value)}>
        {locations.map((l) => <option key={l.id} value={l.id}>{l.shortName}{l.address ? ` – ${l.address}` : ''}</option>)}
      </select>
    </label>
  );
}
