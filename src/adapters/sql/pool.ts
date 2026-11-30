import pg, { type Pool, type PoolConfig } from 'pg';

const { Pool: PgPool, types } = pg;

let typeParsersConfigured = false;

/**
 * Configure PostgreSQL type parsers so DATE (OID 1082) stays YYYY-MM-DD
 * without local-timezone Date conversion drift, while NUMERIC remains string.
 */
export function configurePgTypeParsers(): void {
  if (typeParsersConfigured) {
    return;
  }
  // OID 1082 = DATE
  types.setTypeParser(1082, (value: string) => value);
  typeParsersConfigured = true;
}

export interface CreatePoolOptions extends Omit<PoolConfig, 'connectionString'> {
  readonly connectionString: string;
}

export function createPgPool(options: CreatePoolOptions): Pool {
  configurePgTypeParsers();
  return new PgPool({
    max: 10,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 5_000,
    ...options
  });
}

export async function verifyDatabaseUtf8(pool: Pool): Promise<string> {
  const result = await pool.query<{ encoding: string }>(
    `SELECT pg_encoding_to_char(encoding) AS encoding
     FROM pg_database
     WHERE datname = current_database()`
  );
  const encoding = result.rows[0]?.encoding ?? 'UNKNOWN';
  if (encoding.toUpperCase() !== 'UTF8') {
    throw new Error(`Database encoding must be UTF8, got ${encoding}`);
  }
  return encoding;
}
