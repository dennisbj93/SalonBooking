import type { MemoryStore } from './store/memory';

export interface Env {
  DATA_BACKEND: 'memory' | 'postgres';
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
