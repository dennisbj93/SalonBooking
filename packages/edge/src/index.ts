/**
 * Front Worker for the static apps (admin, sites). Serves the built SPA from
 * Workers static assets and forwards API calls to the api Worker through a
 * service binding (docs/01, docs/05). The browser only ever talks to its own
 * origin, so no CORS and no API hostname are needed – it works on workers.dev
 * before a domain is chosen.
 *
 * DEMO_PASSWORD (optional secret): while the backend is the open demo
 * (no login yet), set it to put the whole app behind a browser password prompt.
 */
export interface GatewayEnv {
  ASSETS: Fetcher;
  API: Fetcher;
  DEMO_PASSWORD?: string;
}

const API_PREFIXES = ['/api/', '/public/'];
const API_EXACT = ['/health'];

export function isApiPath(pathname: string): boolean {
  return API_EXACT.includes(pathname) || API_PREFIXES.some((p) => pathname.startsWith(p));
}

export function checkBasicAuth(header: string | null, password: string): boolean {
  if (!header?.startsWith('Basic ')) return false;
  let decoded: string;
  try {
    decoded = atob(header.slice(6));
  } catch {
    return false;
  }
  const given = decoded.slice(decoded.indexOf(':') + 1);
  return timingSafeEqual(given, password);
}

function timingSafeEqual(a: string, b: string): boolean {
  const enc = new TextEncoder();
  const x = enc.encode(a);
  const y = enc.encode(b);
  let diff = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) diff |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return diff === 0;
}

export function createGateway(realm: string): ExportedHandler<GatewayEnv> {
  return {
    async fetch(request, env) {
      if (env.DEMO_PASSWORD && !checkBasicAuth(request.headers.get('authorization'), env.DEMO_PASSWORD)) {
        return new Response('Adgangskode påkrævet', {
          status: 401,
          headers: { 'www-authenticate': `Basic realm="${realm}", charset="UTF-8"`, 'cache-control': 'no-store' },
        });
      }
      const { pathname } = new URL(request.url);
      if (isApiPath(pathname)) return env.API.fetch(request);
      return env.ASSETS.fetch(request);
    },
  };
}
