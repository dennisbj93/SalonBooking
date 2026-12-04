import { da, type MessageKey } from './da';

export type { MessageKey };
export type Locale = 'da-DK';

const catalogs: Record<Locale, Record<MessageKey, string>> = { 'da-DK': da };

/** Minimal ICU-style interpolation: `{name}`. Replace with @formatjs/intl when plurals are needed. */
export function createT(locale: Locale = 'da-DK') {
  const catalog = catalogs[locale];
  return (key: MessageKey, params?: Record<string, string | number>): string => {
    const template = catalog[key] ?? key;
    if (!params) return template;
    return template.replace(/\{(\w+)\}/g, (_, p: string) => String(params[p] ?? `{${p}}`));
  };
}

export const t = createT('da-DK');
