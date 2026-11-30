import express from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { AppError } from '../../../src/contracts/errors.js';
import {
  correlationMiddleware,
  noStoreMiddleware
} from '../../../src/presentation/web/middleware/correlation.js';
import { createOriginAndCsrfMiddleware } from '../../../src/presentation/web/middleware/csrf.js';
import { errorHandler } from '../../../src/presentation/web/middleware/error-handler.js';
import {
  buildPage,
  parsePageQuery,
  parseUuidParam
} from '../../../src/presentation/web/middleware/pagination.js';

const ALLOWED_ORIGIN = 'http://localhost:3000';

function createTestApp() {
  const app = express();
  app.use(correlationMiddleware);
  app.use(noStoreMiddleware);
  app.use(express.json());

  // Attach mock caller when test header x-test-auth=1 is present
  app.use((req, _res, next) => {
    if (req.header('x-test-auth') === '1') {
      req.caller = {
        accountId: '20000000-0000-4000-8000-000000000002',
        sessionRef: '20000000-0000-4000-8000-000000000010',
        role: 'USER',
        csrfToken: 'valid-csrf-token-123'
      };
    }
    next();
  });

  app.use(createOriginAndCsrfMiddleware({ allowedOrigin: ALLOWED_ORIGIN }));

  app.get('/api/v1/items', (req, res) => {
    const pq = parsePageQuery(req.query as Record<string, unknown>);
    res.status(200).json(buildPage(['a'], pq, 1, '2026-11-20T03:00:00.000Z'));
  });

  app.get('/api/v1/items/:id', (req, res) => {
    const id = parseUuidParam(req.params.id, 'id');
    res.status(200).json({ id });
  });

  app.post('/api/v1/mutate', (req, res) => {
    res.status(200).json({ ok: true, body: req.body });
  });

  app.get('/api/v1/validation-error', () => {
    throw AppError.validationFailed('Số lượng phải lớn hơn 0.', [
      { field: 'items[0].quantity', code: 'POSITIVE_REQUIRED', message: 'Nhập số lượng dương.' }
    ]);
  });

  app.get('/api/v1/rate-limited', () => {
    throw AppError.rateLimited(45);
  });

  app.get('/api/v1/unexpected', () => {
    throw new Error('Sensitive DB stack detail');
  });

  app.use(errorHandler);
  return app;
}

describe('presentation/web/middleware (H5 HTTP standards)', () => {
  const app = createTestApp();

  it('sets X-Correlation-Id and Cache-Control: no-store on responses', async () => {
    const res = await request(app).get('/api/v1/items').set('X-Correlation-Id', 'demo-01');
    expect(res.status).toBe(200);
    expect(res.headers['x-correlation-id']).toBe('demo-01');
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.body).toEqual({
      items: ['a'],
      page: 1,
      pageSize: 20,
      total: 1,
      capturedAt: '2026-11-20T03:00:00.000Z'
    });
  });

  it('maps malformed JSON body to 400 MALFORMED_REQUEST with flat ErrorPayload', async () => {
    const res = await request(app)
      .post('/api/v1/mutate')
      .set('Origin', ALLOWED_ORIGIN)
      .set('Content-Type', 'application/json')
      .set('X-Correlation-Id', 'bad-json-1')
      .send('{"broken":');

    expect(res.status).toBe(400);
    expect(res.body).toEqual({
      code: 'MALFORMED_REQUEST',
      message: 'Dữ liệu JSON gửi lên không đúng cú pháp.',
      correlationId: 'bad-json-1'
    });
  });

  it('enforces Origin check on mutating requests (missing or cross-origin -> 403)', async () => {
    const missingOrigin = await request(app).post('/api/v1/mutate').send({});
    expect(missingOrigin.status).toBe(403);
    expect(missingOrigin.body.code).toBe('FORBIDDEN');

    const crossOrigin = await request(app)
      .post('/api/v1/mutate')
      .set('Origin', 'https://evil.example')
      .send({});
    expect(crossOrigin.status).toBe(403);
    expect(crossOrigin.body.code).toBe('FORBIDDEN');
  });

  it('allows unauthenticated same-origin POST (e.g., login/register)', async () => {
    const res = await request(app)
      .post('/api/v1/mutate')
      .set('Origin', ALLOWED_ORIGIN)
      .send({ hello: 'world' });
    expect(res.status).toBe(200);
    expect(res.body.ok).toBe(true);
  });

  it('enforces X-CSRF-Token on authenticated mutating requests', async () => {
    const missingCsrf = await request(app)
      .post('/api/v1/mutate')
      .set('Origin', ALLOWED_ORIGIN)
      .set('x-test-auth', '1')
      .send({});
    expect(missingCsrf.status).toBe(403);

    const wrongCsrf = await request(app)
      .post('/api/v1/mutate')
      .set('Origin', ALLOWED_ORIGIN)
      .set('x-test-auth', '1')
      .set('X-CSRF-Token', 'wrong-token')
      .send({});
    expect(wrongCsrf.status).toBe(403);

    const validCsrf = await request(app)
      .post('/api/v1/mutate')
      .set('Origin', ALLOWED_ORIGIN)
      .set('x-test-auth', '1')
      .set('X-CSRF-Token', 'valid-csrf-token-123')
      .send({ a: 1 });
    expect(validCsrf.status).toBe(200);
  });

  it('formats AppError 422, 429 (with Retry-After), and masks 500 errors', async () => {
    const res422 = await request(app)
      .get('/api/v1/validation-error')
      .set('X-Correlation-Id', 'corr-422');
    expect(res422.status).toBe(422);
    expect(res422.body).toEqual({
      code: 'VALIDATION_FAILED',
      message: 'Số lượng phải lớn hơn 0.',
      fieldErrors: [
        { field: 'items[0].quantity', code: 'POSITIVE_REQUIRED', message: 'Nhập số lượng dương.' }
      ],
      correlationId: 'corr-422'
    });

    const res429 = await request(app).get('/api/v1/rate-limited');
    expect(res429.status).toBe(429);
    expect(res429.headers['retry-after']).toBe('45');
    expect(res429.body.code).toBe('RATE_LIMITED');

    const res500 = await request(app).get('/api/v1/unexpected');
    expect(res500.status).toBe(500);
    expect(res500.body.code).toBe('INTERNAL_SERVER_ERROR');
    expect(res500.body.message).not.toContain('Sensitive DB stack detail');
  });

  it('validates pagination boundaries (page >= 1, pageSize 1..100) and UUID params', async () => {
    const minValid = await request(app).get('/api/v1/items?page=1&pageSize=1');
    expect(minValid.status).toBe(200);
    expect(minValid.body.pageSize).toBe(1);

    const maxValid = await request(app).get('/api/v1/items?page=2&pageSize=100');
    expect(maxValid.status).toBe(200);
    expect(maxValid.body.page).toBe(2);
    expect(maxValid.body.pageSize).toBe(100);

    for (const qs of ['page=0', 'page=-1', 'page=abc', 'pageSize=0', 'pageSize=101']) {
      const bad = await request(app).get(`/api/v1/items?${qs}`);
      expect(bad.status).toBe(400);
      expect(bad.body.code).toBe('MALFORMED_REQUEST');
    }

    const validUuid = await request(app).get('/api/v1/items/20000000-0000-4000-8000-000000000001');
    expect(validUuid.status).toBe(200);

    const badUuid = await request(app).get('/api/v1/items/not-a-uuid');
    expect(badUuid.status).toBe(400);
    expect(badUuid.body.code).toBe('MALFORMED_REQUEST');
  });
});
