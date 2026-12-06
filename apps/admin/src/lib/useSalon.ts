import type { SalonBrandDto } from '@lightbook/contracts';
import { useEffect, useState } from 'react';
import { api } from './api';

let cached: Promise<SalonBrandDto> | null = null;

/** The salon's name and logo, fetched once per page load. */
export function useSalon(): SalonBrandDto | null {
  const [salon, setSalon] = useState<SalonBrandDto | null>(null);
  useEffect(() => {
    cached ??= api.salon();
    let alive = true;
    void cached.then((s) => alive && setSalon(s));
    return () => { alive = false; };
  }, []);
  return salon;
}
