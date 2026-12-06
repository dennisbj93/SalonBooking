import type { LocationDto } from '@lightbook/contracts';
import { useEffect, useState } from 'react';
import { api } from './api';

const KEY = 'lightbook:location';
const EVENT = 'lightbook:location';

let current: string | null = (() => {
  try {
    return localStorage.getItem(KEY);
  } catch {
    return null;
  }
})();
let list: LocationDto[] | null = null;
let loading: Promise<LocationDto[]> | null = null;

/**
 * The location (afdeling) the admin is working in. Calendar, kasse, terminals and
 * invoices all follow it. Kept per device, like a till that belongs to one shop.
 * Production: the server also checks the user's access to the location.
 */
export function currentLocationId(): string | undefined {
  return current ?? list?.[0]?.id ?? undefined;
}

export function setCurrentLocation(id: string) {
  if (id === currentLocationId()) return;
  current = id;
  try {
    localStorage.setItem(KEY, id);
  } catch {
    /* private mode: keep it for this page only */
  }
  window.dispatchEvent(new Event(EVENT));
}

function loadLocations() {
  loading ??= api.locations().then((r) => {
    list = r.locations;
    // A remembered location that no longer exists falls back to the first.
    if (current && !list.some((l) => l.id === current)) current = null;
    return list;
  });
  return loading;
}

/** All locations plus the current one; re-renders when the user switches. */
export function useLocations(): { locations: LocationDto[]; current: LocationDto | null } {
  const [, force] = useState(0);
  useEffect(() => {
    let alive = true;
    void loadLocations().then(() => alive && force((n) => n + 1));
    const on = () => force((n) => n + 1);
    window.addEventListener(EVENT, on);
    return () => { alive = false; window.removeEventListener(EVENT, on); };
  }, []);
  const locations = list ?? [];
  return { locations, current: locations.find((l) => l.id === currentLocationId()) ?? null };
}
