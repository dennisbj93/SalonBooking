import type { MemoryStore } from './store/memory';

/**
 * Structural subset of Cloudflare's DurableObjectNamespace, so this file needs no
 * Cloudflare types (the browser demo in tools/demo imports it too).
 */
export interface DemoBackendNamespace {
  idFromName(name: string): unknown;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  get(id: any): { fetch(request: Request): Promise<Response> };
}

export interface Env {
  DATA_BACKEND: 'memory' | 'postgres';
  /** Holds the in-memory demo store (DATA_BACKEND=memory), see src/worker.ts. */
  DEMO_BACKEND?: DemoBackendNamespace;
  /** Human-readable environment name: development | staging | production. */
  ENVIRONMENT?: string;
}

export interface Session {
  tenantId: string;
  userId: string;
  permissions: readonly string[];
}

export type AppEnv = {
  Bindings: Env;
  Variables: {
    requestId: string;
    store: MemoryStore;
    session: Session;
    /** Tenant resolved for public endpoints (from hostname/slug, never from the body). */
    publicTenantId: string;
  };
};
