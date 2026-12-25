import fs from 'node:fs';
import type { Pool } from 'pg';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createPgPool } from '../../../src/adapters/sql/pool.js';

function loadTestDatabaseUrl(): string {
  if (!process.env.TEST_DATABASE_URL && fs.existsSync('.env')) {
    process.loadEnvFile('.env');
  }
  const url = process.env.TEST_DATABASE_URL;
  if (!url || !new URL(url).pathname.endsWith('_test')) {
    throw new Error('TEST_DATABASE_URL must point to a *_test database.');
  }
  return url;
}

const backendPid = `SELECT pg_backend_pid() AS pid`;

/** Mất kết nối DB (Postgres khởi động lại) không được làm sập tiến trình; pool tự nối lại. */
describe('createPgPool: mất kết nối tới Postgres', () => {
  let pool: Pool;
  let admin: Pool;

  beforeEach(() => {
    const connectionString = loadTestDatabaseUrl();
    pool = createPgPool({ connectionString, max: 1 });
    admin = createPgPool({ connectionString, max: 1 });
  });

  afterEach(async () => {
    await pool.end();
    await admin.end();
  });

  it('kết nối đang rảnh bị ngắt: tiến trình sống, truy vấn sau vẫn chạy', async () => {
    const before = (await pool.query<{ pid: number }>(backendPid)).rows[0]!.pid;
    await admin.query('SELECT pg_terminate_backend($1)', [before]);
    await expect.poll(() => pool.totalCount).toBe(0);

    const after = (await pool.query<{ pid: number }>(backendPid)).rows[0]!.pid;
    expect(after).not.toBe(before);
  });

  it('kết nối đang được mượn bị ngắt: truy vấn báo lỗi thay vì sập, rồi pool dùng lại được', async () => {
    const client = await pool.connect();
    const pid = (await client.query<{ pid: number }>(backendPid)).rows[0]!.pid;
    const ended = new Promise<void>((resolve) => client.once('end', () => resolve()));
    await admin.query('SELECT pg_terminate_backend($1)', [pid]);
    await ended;

    await expect(client.query('SELECT 1')).rejects.toThrow();
    client.release(true);
    expect((await pool.query<{ ok: number }>('SELECT 1 AS ok')).rows[0]!.ok).toBe(1);
  });
});
