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
  const pool = new PgPool({
    max: 10,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 5_000,
    ...options
  });
  // Mất kết nối (Postgres khởi động lại) phát sự kiện 'error'; không ai nghe thì Node tắt cả tiến trình.
  // pool 'error' chỉ có khi kết nối đang rảnh, nên gắn thêm trên từng client cho lúc đang được mượn:
  // khi đó truy vấn tự báo lỗi cho nơi gọi. Pool bỏ kết nối hỏng và tự mở kết nối mới.
  pool.on('error', (error) => {
    process.stderr.write(`[db] Mất một kết nối đang rảnh, sẽ tự nối lại: ${error.message}\n`);
  });
  pool.on('connect', (client) => {
    client.on('error', () => undefined);
  });
  return pool;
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
