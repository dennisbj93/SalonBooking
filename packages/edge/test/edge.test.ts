import { describe, expect, it } from 'vitest';
import { checkBasicAuth, createGateway, isApiPath } from '../src/index';

const fetcher = (name: string) => ({ fetch: async () => new Response(name) }) as unknown as Fetcher;
const env = { ASSETS: fetcher('assets'), API: fetcher('api') };
const call = (path: string, e: object = env, headers: Record<string, string> = {}) =>
  createGateway('LightBook').fetch!(new Request(`https://x.test${path}`, { headers }) as any, e as any, {} as any) as Promise<Response>;

describe('edge gateway', () => {
  it('routes API paths to the api Worker and the rest to static assets', async () => {
    expect(isApiPath('/api/v1/calendar')).toBe(true);
    expect(isApiPath('/public/v1/salons/x')).toBe(true);
    expect(isApiPath('/health')).toBe(true);
    expect(isApiPath('/apiary')).toBe(false);
    expect(await (await call('/api/v1/salon')).text()).toBe('api');
    expect(await (await call('/kalender')).text()).toBe('assets');
  });

  it('asks for the demo password only when DEMO_PASSWORD is set', async () => {
    const locked = { ...env, DEMO_PASSWORD: 'hemmelig' };
    expect((await call('/', locked)).status).toBe(401);
    expect((await call('/', locked, { authorization: `Basic ${btoa('x:forkert')}` })).status).toBe(401);
    expect((await call('/', locked, { authorization: `Basic ${btoa('salon:hemmelig')}` })).status).toBe(200);
    expect(checkBasicAuth('Basic !!!', 'a')).toBe(false);
  });
});
