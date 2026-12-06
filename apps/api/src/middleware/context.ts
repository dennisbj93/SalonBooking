import { createMiddleware } from 'hono/factory';
import type { AppEnv } from '../env';
import { MemoryStore } from '../store/memory';
import { createDemoStore, DEMO_TENANT_ID } from '../store/seed';

let store: MemoryStore | null = null;

/** Request id + data store. The store is created lazily: Date.now() is frozen at global scope in Workers. */
export const requestContext = createMiddleware<AppEnv>(async (c, next) => {
  const requestId = c.req.header('cf-ray') ?? crypto.randomUUID();
  c.set('requestId', requestId);
  store ??= createDemoStore(Date.now());
  c.set('store', store);
  await next();
  c.header('x-request-id', requestId);
});

/**
 * DEMO ONLY: every admin request acts as the owner of the demo tenant.
 * Replaced by Better Auth sessions (docs/04): tenant comes from the session's
 * active membership, never from request input.
 */
export const demoSession = createMiddleware<AppEnv>(async (c, next) => {
  c.set('session', {
    tenantId: DEMO_TENANT_ID,
    userId: 'demo-owner',
    permissions: ['calendar.view_all', 'calendar.edit_all', 'calendar.override'],
  });
  await next();
});

/**
 * Public endpoints resolve the tenant from the salon slug in the path. In
 * production this is the hostname → KV lookup (salon.platform.dk / custom domain).
 */
export const publicTenant = createMiddleware<AppEnv>(async (c, next) => {
  const tenant = c.get('store').tenantBySlug(c.req.param('slug') ?? '');
  if (!tenant) return c.json({ error: 'salon_not_found' }, 404);
  c.set('publicTenantId', tenant.id);
  await next();
});

export function resetStoreForTests(now: number) {
  store = createDemoStore(now);
}
