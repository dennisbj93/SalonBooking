import { sql } from 'drizzle-orm';
import { drizzle, type PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import * as schema from './schema';

export type Db = PostgresJsDatabase<typeof schema>;
export type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

/**
 * Creates a database handle for one request. In Workers the connection string
 * comes from the Hyperdrive binding of the tenant's cell (env.HYPERDRIVE_CELL_1 …).
 * Only this package may create database connections (enforced by lint).
 */
export function createDb(connectionString: string): Db {
  const client = postgres(connectionString, { max: 5, fetch_types: false, prepare: true });
  return drizzle(client, { schema });
}

/**
 * The only way to touch tenant data. Runs `fn` in a transaction where
 * `app.tenant_id` (and `app.user_id`) are set locally, so Row Level Security
 * restricts every statement to the tenant. tenantId must come from the
 * authenticated session, never from the request.
 */
export async function withTenant<T>(
  db: Db,
  ctx: { tenantId: string; userId?: string },
  fn: (tx: Tx) => Promise<T>,
): Promise<T> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`select set_config('app.tenant_id', ${ctx.tenantId}, true)`);
    if (ctx.userId) await tx.execute(sql`select set_config('app.user_id', ${ctx.userId}, true)`);
    return fn(tx);
  });
}
