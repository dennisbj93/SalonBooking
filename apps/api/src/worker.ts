import { DurableObject } from 'cloudflare:workers';
import type { Env } from './env';
import app from './index';

/**
 * Worker entry (wrangler `main`). The Hono app itself lives in ./index so tests
 * and the browser demo can import it without Cloudflare runtime modules.
 *
 * DATA_BACKEND=memory: every request is handled inside ONE Durable Object, so
 * admin and online booking always see the same seeded demo data. A plain Worker
 * would keep a separate in-memory store per isolate. The demo data resets when
 * the object is evicted (after some idle time) – fine for a demo, never for
 * real data. DATA_BACKEND=postgres (next step): handled directly by the Worker
 * via Hyperdrive, and this object is no longer used.
 */
export class DemoBackend extends DurableObject<Env> {
  override fetch(request: Request): Response | Promise<Response> {
    return app.fetch(request, this.env);
  }
}

export default {
  fetch(request, env, ctx) {
    if (env.DATA_BACKEND === 'memory' && env.DEMO_BACKEND) {
      return env.DEMO_BACKEND.get(env.DEMO_BACKEND.idFromName('demo')).fetch(request);
    }
    return app.fetch(request, env, ctx);
  },
} satisfies ExportedHandler<Env>;
