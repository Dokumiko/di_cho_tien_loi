import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Pool, PoolClient } from 'pg';

const MIGRATION_ADVISORY_LOCK_KEY = 420_261_124;

export interface MigrationRecord {
  readonly id: string;
  readonly checksum: string;
  readonly appliedAt: Date;
}

export interface MigrationResult {
  readonly applied: readonly string[];
  readonly skipped: readonly string[];
}

export interface MigratorOptions {
  readonly migrationsDir?: string;
}

export function resolveDefaultMigrationsDir(): string {
  const localDir = path.resolve(import.meta.dirname, 'migrations');
  if (fs.existsSync(localDir)) {
    return localDir;
  }
  // Fallback when running compiled code from dist/adapters/sql/
  return path.resolve(import.meta.dirname, '../../../src/adapters/sql/migrations');
}

function sha256Hex(content: string): string {
  return createHash('sha256').update(content, 'utf8').digest('hex');
}

/**
 * Checksum không phụ thuộc kiểu xuống dòng: Git trên Windows (core.autocrlf) có thể checkout
 * file .sql với CRLF trong khi DB đã ghi checksum lúc file còn LF (hoặc ngược lại).
 */
export function migrationChecksum(sql: string): string {
  return sha256Hex(sql.replace(/\r\n/g, '\n'));
}

/** Khớp checksum đã lưu: bản chuẩn hóa LF, hoặc bản cũ tính trên nguyên văn file LF/CRLF. */
export function migrationChecksumMatches(stored: string, sql: string): boolean {
  const lf = sql.replace(/\r\n/g, '\n');
  return stored === sha256Hex(lf) || stored === sha256Hex(lf.replace(/\n/g, '\r\n'));
}

async function ensureSchemaMigrationsTable(client: PoolClient): Promise<void> {
  await client.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      id VARCHAR(200) PRIMARY KEY,
      checksum VARCHAR(64) NOT NULL,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
}

export async function listAppliedMigrations(pool: Pool): Promise<MigrationRecord[]> {
  const exists = await pool.query<{ reg: string | null }>(
    `SELECT to_regclass('public.schema_migrations')::text AS reg`
  );
  if (!exists.rows[0]?.reg) {
    return [];
  }

  const res = await pool.query<{ id: string; checksum: string; applied_at: Date }>(
    `SELECT id, checksum, applied_at FROM schema_migrations ORDER BY id ASC`
  );
  return res.rows.map((row) => ({
    id: row.id,
    checksum: row.checksum,
    appliedAt: row.applied_at
  }));
}

export async function runMigrations(
  pool: Pool,
  options: MigratorOptions = {}
): Promise<MigrationResult> {
  const migrationsDir = options.migrationsDir ?? resolveDefaultMigrationsDir();
  if (!fs.existsSync(migrationsDir)) {
    throw new Error(`Migrations directory does not exist: ${migrationsDir}`);
  }

  const files = fs
    .readdirSync(migrationsDir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith('.sql'))
    .map((entry) => entry.name)
    .sort((a, b) => a.localeCompare(b, 'en'));

  const client = await pool.connect();
  const applied: string[] = [];
  const skipped: string[] = [];

  try {
    await client.query('SELECT pg_advisory_lock($1)', [MIGRATION_ADVISORY_LOCK_KEY]);
    await ensureSchemaMigrationsTable(client);

    const existingRes = await client.query<{ id: string; checksum: string }>(
      'SELECT id, checksum FROM schema_migrations'
    );
    const existing = new Map(existingRes.rows.map((row) => [row.id, row.checksum]));

    for (const fileName of files) {
      const fullPath = path.join(migrationsDir, fileName);
      const sql = fs.readFileSync(fullPath, 'utf8');
      const checksum = migrationChecksum(sql);
      const previousChecksum = existing.get(fileName);

      if (previousChecksum !== undefined) {
        if (!migrationChecksumMatches(previousChecksum, sql)) {
          throw new Error(
            `Migration checksum mismatch for ${fileName}: expected ${previousChecksum}, got ${checksum}`
          );
        }
        skipped.push(fileName);
        continue;
      }

      await client.query('BEGIN');
      try {
        await client.query(sql);
        await client.query(
          'INSERT INTO schema_migrations (id, checksum) VALUES ($1, $2)',
          [fileName, checksum]
        );
        await client.query('COMMIT');
        applied.push(fileName);
      } catch (error) {
        await client.query('ROLLBACK');
        throw error;
      }
    }

    return { applied, skipped };
  } finally {
    try {
      await client.query('SELECT pg_advisory_unlock($1)', [MIGRATION_ADVISORY_LOCK_KEY]);
    } catch {
      // Ignore unlock failure if connection already closed
    }
    client.release();
  }
}
