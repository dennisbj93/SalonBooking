import { useEffect, useState } from 'react';

/** Phones get one staff column at a time, a bottom tab bar and full-screen panels. */
export const PHONE_QUERY = '(max-width: 700px)';

export function useMedia(query: string): boolean {
  const [matches, setMatches] = useState(() => typeof window !== 'undefined' && window.matchMedia(query).matches);
  useEffect(() => {
    const mq = window.matchMedia(query);
    const on = () => setMatches(mq.matches);
    on();
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, [query]);
  return matches;
}
