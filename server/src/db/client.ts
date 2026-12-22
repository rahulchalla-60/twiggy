import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import * as schema from "./schema.js";

export type Database = NodePgDatabase<typeof schema>;

export interface DbHandle {
  pool: Pool;
  db: Database;
  close: () => Promise<void>;
}

export function createDb(databaseUrl: string): DbHandle {
  // Small pool fits Neon/Supabase pooled connection strings cleanly and avoids exhausting limits.
  const pool = new Pool({
    connectionString: databaseUrl,
    max: 10,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 10_000,
  });

  const db = drizzle(pool, { schema });

  return {
    pool,
    db,
    close: async (): Promise<void> => {
      await pool.end();
    },
  };
}
