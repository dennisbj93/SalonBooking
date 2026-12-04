import type { Context } from 'hono';
import { createMiddleware } from 'hono/factory';
import type { AppEnv } from '../env';

async function sha256(text: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * Rule 4 in CLAUDE.md: mutating calls that touch bookings or money require an
 * Idempotency-Key. A repeated key with the same request returns the stored
 * response; the same key with a different request is rejected.
 * Production: stored in `idempotency_keys` inside the same transaction.
 */
export const idempotency = (scope: (c: Context<AppEnv>) => string) =>
  createMiddleware<AppEnv>(async (c, next) => {
    const key = c.req.header('idempotency-key');
    if (!key || key.length < 8 || key.length > 128) {
      return c.json({ error: 'idempotency_key_required' }, 400);
    }
    const store = c.get('store');
    const storeKey = `${scope(c)}:${key}`;
    const hash = await sha256(`${c.req.method} ${c.req.path}\n${await c.req.text()}`);
    const existing = store.idempotency.get(storeKey);
    if (existing) {
      if (existing.hash !== hash) return c.json({ error: 'idempotency_key_reused' }, 422);
      c.header('idempotent-replay', 'true');
      return c.json(existing.body as object, existing.status as 200);
    }
    await next();
    if (c.res.status < 500) {
      const body = await c.res.clone().json().catch(() => null);
      store.idempotency.set(storeKey, { hash, status: c.res.status, body });
    }
  });
