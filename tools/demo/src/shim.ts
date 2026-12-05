import app from '@lightbook/api';

type Requester = { request: (path: string, init?: RequestInit) => Response | Promise<Response> };

/**
 * Demo only: routes the apps' fetch('/api/…') and fetch('/public/…') calls to the
 * real Hono API running inside the page. The shell page owns the single API
 * instance, so a booking made in the online flow shows up in the calendar.
 */
export function installInBrowserApi(): void {
  let host: Requester = app;
  try {
    const parentApi = (window.parent as Window & { __lightbookApi?: Requester }).__lightbookApi;
    if (window.parent !== window && parentApi) host = parentApi;
  } catch {
    // Cross-origin parent: keep a local API instance.
  }
  (window as Window & { __lightbookApi?: Requester }).__lightbookApi = host;
  const original = window.fetch.bind(window);
  window.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
    const raw = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (raw.startsWith('/api/') || raw.startsWith('/public/')) {
      return Promise.resolve(host.request(raw, init));
    }
    return original(input, init);
  };
}
