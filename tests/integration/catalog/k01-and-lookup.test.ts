import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import type { Pool } from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runMigrations } from '../../../src/adapters/sql/migrator.js';
import { createPgPool, verifyDatabaseUtf8 } from '../../../src/adapters/sql/pool.js';
import { SEED_IDS, seedDatabase } from '../../../src/adapters/sql/seed.js';
import { createApp } from '../../../src/bootstrap/app.js';
import { loadConfig } from '../../../src/bootstrap/config.js';
import { createContainer, type AppContainer } from '../../../src/bootstrap/container.js';
import { AppError } from '../../../src/contracts/errors.js';
import { FixedClock } from '../../helpers/fixed-clock.js';

const ALLOWED_ORIGIN = 'http://localhost:3000';
const ADMIN_PASSWORD = 'Admin#2026!ValidPassword';

function loadTestDatabaseUrl(): string {
  if (!process.env.TEST_DATABASE_URL && fs.existsSync('.env')) {
    process.loadEnvFile('.env');
  }
  const url = process.env.TEST_DATABASE_URL;
  if (!url) {
    throw new Error('TEST_DATABASE_URL must be configured for DB integration tests.');
  }
  const parsed = new URL(url);
  const dbName = parsed.pathname.replace(/^\//, '');
  if (!dbName.endsWith('_test')) {
    throw new Error(
      `Refusing to run destructive DB test setup against non-test database: ${dbName}`
    );
  }
  return url;
}

function extractCookiePair(setCookieHeaders: string[] | string | undefined, name: string): string {
  const list = Array.isArray(setCookieHeaders)
    ? setCookieHeaders
    : setCookieHeaders
      ? [setCookieHeaders]
      : [];
  const match = list.find((header) => header.startsWith(`${name}=`));
  if (!match) {
    throw new Error(`Expected Set-Cookie header for ${name}, got: ${JSON.stringify(list)}`);
  }
  return match.split(';')[0]!;
}

describe('T-06: CatalogLookup (H2 / DB-T10) & K01 GET /api/v1/catalog/options ([BT-R03])', () => {
  let pool: Pool;
  let testDbUrl: string;
  let clock: FixedClock;
  let container: AppContainer;
  let userCookie: string;
  let adminCookie: string;

  beforeAll(async () => {
    testDbUrl = loadTestDatabaseUrl();
    pool = createPgPool({ connectionString: testDbUrl });
    await verifyDatabaseUtf8(pool);

    await pool.query('DROP SCHEMA public CASCADE');
    await pool.query('CREATE SCHEMA public');
    await runMigrations(pool);

    await seedDatabase(pool, {
      username: 'admin',
      email: 'admin@dichotienloi.local',
      password: ADMIN_PASSWORD
    });

    clock = new FixedClock('2026-11-25T03:00:00.000Z');
    const config = loadConfig({
      PORT: '3000',
      APP_BASE_URL: ALLOWED_ORIGIN,
      APP_TIMEZONE: 'Asia/Ho_Chi_Minh',
      DATABASE_URL: testDbUrl,
      TEST_DATABASE_URL: testDbUrl,
      BOOTSTRAP_ADMIN_PASSWORD: ADMIN_PASSWORD
    });
    container = createContainer(config, { pool, clock });
    const app = createApp(container);

    // Register & login a regular USER for K01 tests
    await request(app)
      .post('/api/v1/auth/register')
      .set('Origin', ALLOWED_ORIGIN)
      .set('Content-Type', 'application/json')
      .send({
        displayName: 'Người dùng K01',
        username: 'user_k01',
        email: 'user_k01@example.invalid',
        password: 'ValidPassword123!',
        confirmPassword: 'ValidPassword123!'
      })
      .expect(201);

    const userLogin = await request(app)
      .post('/api/v1/auth/login')
      .set('Origin', ALLOWED_ORIGIN)
      .set('Content-Type', 'application/json')
      .send({
        identifier: 'user_k01',
        password: 'ValidPassword123!'
      })
      .expect(200);
    userCookie = extractCookiePair(userLogin.headers['set-cookie'], 'dctl_sid');

    const adminLogin = await request(app)
      .post('/api/v1/auth/login')
      .set('Origin', ALLOWED_ORIGIN)
      .set('Content-Type', 'application/json')
      .send({
        identifier: 'admin',
        password: ADMIN_PASSWORD
      })
      .expect(200);
    adminCookie = extractCookiePair(adminLogin.headers['set-cookie'], 'dctl_sid');
  });

  afterAll(async () => {
    await container.close();
    await pool.end();
  });

  describe('CatalogLookup.toStandardQuantity (DB-T10)', () => {
    it('converts active kg->g, l->ml, and count identity in NEW mode', async () => {
      const kgResult = await container.catalogLookup.toStandardQuantity(
        SEED_IDS.foods.tomato,
        '0.5',
        SEED_IDS.conversions.kgToG,
        'NEW'
      );
      expect(kgResult).toEqual({
        value: '500',
        standardUnitId: SEED_IDS.units.g,
        fromUnitId: SEED_IDS.units.kg,
        conversionId: SEED_IDS.conversions.kgToG,
        revisionNo: 1,
        dimensionCode: 'MASS'
      });

      const literResult = await container.catalogLookup.toStandardQuantity(
        null,
        '1.5',
        SEED_IDS.conversions.lToMl,
        'NEW'
      );
      expect(literResult.value).toBe('1500');
      expect(literResult.standardUnitId).toBe(SEED_IDS.units.ml);

      const packResult = await container.catalogLookup.toStandardQuantity(
        null,
        '2',
        SEED_IDS.conversions.packToPack,
        'NEW'
      );
      expect(packResult.value).toBe('2');
      expect(packResult.dimensionCode).toBe('COUNT_PACK');
    });

    it('rejects disabled revision in NEW mode while reading exact old revision in HISTORICAL mode (DB-T10)', async () => {
      const customUnitId = randomUUID();
      const rev1Id = randomUUID();
      const rev2Id = randomUUID();

      await pool.query(
        `INSERT INTO measurement_unit (unit_id, code, name, dimension_code, status, version_no)
         VALUES ($1, 'lang', 'Lạng', 'MASS', 'ACTIVE', 1)`,
        [customUnitId]
      );
      await pool.query(
        `INSERT INTO unit_conversion (conversion_id, from_unit_id, to_unit_id, revision_no, factor, enabled, version_no)
         VALUES
           ($1, $3, $4, 1, 100.000000000000, FALSE, 1),
           ($2, $3, $4, 2, 105.000000000000, TRUE, 1)`,
        [rev1Id, rev2Id, customUnitId, SEED_IDS.units.g]
      );

      // NEW rejects disabled revision 1
      await expect(
        container.catalogLookup.toStandardQuantity(SEED_IDS.foods.porkBelly, '2', rev1Id, 'NEW')
      ).rejects.toMatchObject({
        statusCode: 422,
        code: 'CONVERSION_UNAVAILABLE'
      });

      // NEW accepts enabled revision 2
      const newRes = await container.catalogLookup.toStandardQuantity(
        SEED_IDS.foods.porkBelly,
        '2',
        rev2Id,
        'NEW'
      );
      expect(newRes.value).toBe('210');
      expect(newRes.revisionNo).toBe(2);

      // HISTORICAL reads immutable revision 1 with factor=100
      const histRes = await container.catalogLookup.toStandardQuantity(
        SEED_IDS.foods.porkBelly,
        '2',
        rev1Id,
        'HISTORICAL'
      );
      expect(histRes.value).toBe('200');
      expect(histRes.revisionNo).toBe(1);
    });

    it('rejects INACTIVE food in NEW mode, allows in HISTORICAL mode, and rejects rounded-to-zero', async () => {
      const inactiveFoodId = randomUUID();
      await pool.query(
        `INSERT INTO standard_food (food_id, category_id, code, name, storage_guide, safety_reviewed, status, version_no)
         VALUES ($1, $2, 'OLD_FISH', 'Cá cũ', NULL, TRUE, 'INACTIVE', 1)`,
        [inactiveFoodId, SEED_IDS.categories.meatSeafood]
      );

      await expect(
        container.catalogLookup.toStandardQuantity(
          inactiveFoodId,
          '200',
          SEED_IDS.conversions.gToG,
          'NEW'
        )
      ).rejects.toMatchObject({
        statusCode: 422,
        code: 'CONVERSION_UNAVAILABLE'
      });

      const hist = await container.catalogLookup.toStandardQuantity(
        inactiveFoodId,
        '200',
        SEED_IDS.conversions.gToG,
        'HISTORICAL'
      );
      expect(hist.value).toBe('200');

      await expect(
        container.catalogLookup.toStandardQuantity(
          SEED_IDS.foods.tomato,
          '0.0000004',
          SEED_IDS.conversions.gToG,
          'NEW'
        )
      ).rejects.toMatchObject({
        statusCode: 422,
        code: 'VALIDATION_FAILED'
      });
    });
  });

  describe('CatalogLookup.normalize, storageGuide, validateRecipeDraft, checkRuleEvidence, validateStandard', () => {
    it('normalizes standard food vs free-text food without guessing aliases', async () => {
      const std = await container.catalogLookup.normalize({
        foodId: SEED_IDS.foods.tomato,
        enteredName: '  Cà chua bi  ',
        quantity: '0.25',
        conversionId: SEED_IDS.conversions.kgToG
      });
      expect(std.foodId).toBe(SEED_IDS.foods.tomato);
      expect(std.enteredName).toBe('Cà chua bi');
      expect(std.canonicalName).toBe('Cà chua');
      expect(std.categoryId).toBe(SEED_IDS.categories.vegetables);
      expect(std.standardQuantity.value).toBe('250');
      expect(std.isFreeText).toBe(false);
      expect(std.needsModerationFlag).toBe(false);

      const freeText = await container.catalogLookup.normalize({
        foodId: null,
        enteredName: 'Nước mắm nhà làm',
        quantity: '500',
        conversionId: SEED_IDS.conversions.mlToMl
      });
      expect(freeText.foodId).toBeNull();
      expect(freeText.categoryId).toBe(SEED_IDS.categories.other);
      expect(freeText.isFreeText).toBe(true);
      expect(freeText.needsModerationFlag).toBe(true);
    });

    it('resolves storageGuide with FOOD -> CATEGORY -> NONE priority', async () => {
      const fromFood = await container.catalogLookup.storageGuide(
        SEED_IDS.foods.tomato,
        null
      );
      expect(fromFood.source).toBe('FOOD');
      expect(fromFood.referenceOnly).toBe(true);
      expect(fromFood.text).toContain('6–10°C');

      const noGuideFoodId = randomUUID();
      await pool.query(
        `INSERT INTO standard_food (food_id, category_id, code, name, storage_guide, safety_reviewed, status, version_no)
         VALUES ($1, $2, 'NO_GUIDE_VEG', 'Rau không hướng dẫn', NULL, TRUE, 'ACTIVE', 1)`,
        [noGuideFoodId, SEED_IDS.categories.vegetables]
      );
      const fromCat = await container.catalogLookup.storageGuide(noGuideFoodId, null);
      expect(fromCat.source).toBe('CATEGORY');
      expect(fromCat.text).toContain('4–8°C');

      const emptyCatId = randomUUID();
      await pool.query(
        `INSERT INTO food_category (category_id, code, name, storage_guide, status, version_no)
         VALUES ($1, 'EMPTY_GUIDE_CAT', 'Nhóm trống hướng dẫn', NULL, 'ACTIVE', 1)`,
        [emptyCatId]
      );
      const noneGuide = await container.catalogLookup.storageGuide(null, emptyCatId);
      expect(noneGuide).toEqual({ text: null, source: 'NONE', referenceOnly: true });
    });

    it('validates recipe drafts and checks rule evidence (missing FOOD_RULE -> UNKNOWN)', async () => {
      const validDraft = await container.catalogLookup.validateRecipeDraft({
        title: 'Trứng chiên cà chua',
        baseServings: '2',
        ingredients: [
          {
            foodId: SEED_IDS.foods.chickenEgg,
            quantity: '3',
            conversionId: SEED_IDS.conversions.pieceToPiece
          },
          {
            foodId: SEED_IDS.foods.tomato,
            quantity: '0.2',
            conversionId: SEED_IDS.conversions.kgToG
          }
        ],
        steps: ['Đánh trứng.', 'Xào cà chua rồi đổ trứng vào.'],
        ruleIds: [SEED_IDS.rules.dietVegetarian]
      });
      expect(validDraft.valid).toBe(true);
      expect(validDraft.normalizedIngredients).toHaveLength(2);
      expect(validDraft.normalizedIngredients[1]?.standardQuantity.value).toBe('200');

      const invalidDraft = await container.catalogLookup.validateRecipeDraft({
        title: '   ',
        baseServings: '0',
        ingredients: [],
        steps: ['']
      });
      expect(invalidDraft.valid).toBe(false);
      expect(invalidDraft.errors.length).toBeGreaterThanOrEqual(3);

      // Evidence check: seeded pairs vs unassessed new food (must be UNKNOWN!)
      const unassessedFoodId = randomUUID();
      await pool.query(
        `INSERT INTO standard_food (food_id, category_id, code, name, storage_guide, safety_reviewed, status, version_no)
         VALUES ($1, $2, 'UNASSESSED_FOOD', 'Món chưa đánh giá', NULL, FALSE, 'ACTIVE', 1)`,
        [unassessedFoodId, SEED_IDS.categories.dryGoods]
      );

      const evidence = await container.catalogLookup.checkRuleEvidence(
        [SEED_IDS.foods.shrimp, SEED_IDS.foods.tomato, unassessedFoodId],
        [SEED_IDS.rules.allergyShellfish, SEED_IDS.rules.dietVegetarian]
      );

      const findVerdict = (fId: string, rId: string) =>
        evidence.entries.find((e) => e.foodId === fId && e.ruleId === rId)?.verdict;

      expect(findVerdict(SEED_IDS.foods.shrimp, SEED_IDS.rules.allergyShellfish)).toBe('CONTAINS');
      expect(findVerdict(SEED_IDS.foods.tomato, SEED_IDS.rules.allergyShellfish)).toBe('COMPATIBLE');
      expect(findVerdict(SEED_IDS.foods.shrimp, SEED_IDS.rules.dietVegetarian)).toBe('INCOMPATIBLE');
      expect(findVerdict(unassessedFoodId, SEED_IDS.rules.allergyShellfish)).toBe('UNKNOWN');
      expect(findVerdict(unassessedFoodId, SEED_IDS.rules.dietVegetarian)).toBe('UNKNOWN');
    });

    it('validates catalog references via validateStandard', async () => {
      const activeFood = await container.catalogLookup.validateStandard({
        kind: 'FOOD',
        id: SEED_IDS.foods.tomato
      });
      expect(activeFood.valid).toBe(true);
      expect(activeFood.status).toBe('ACTIVE');

      const missingRule = await container.catalogLookup.validateStandard({
        kind: 'DIETARY_RULE',
        id: randomUUID()
      });
      expect(missingRule).toEqual({ valid: false, reasonCode: 'NOT_FOUND' });
    });
  });

  describe('K01 HTTP API: GET /api/v1/catalog/options ([BT-R03])', () => {
    it('returns 401 when unauthenticated and 403 for ADMIN', async () => {
      const app = createApp(container);

      const unauth = await request(app).get('/api/v1/catalog/options?kind=FOOD').expect(401);
      expect(unauth.body.code).toBe('UNAUTHENTICATED');
      expect(unauth.headers['cache-control']).toBe('no-store');

      const adminRes = await request(app)
        .get('/api/v1/catalog/options?kind=FOOD')
        .set('Cookie', adminCookie)
        .expect(403);
      expect(adminRes.body.code).toBe('FORBIDDEN');
    });

    it('returns 422 for missing/invalid kind or invalid foodId, and 400 for unknown query param', async () => {
      const app = createApp(container);

      const missingKind = await request(app)
        .get('/api/v1/catalog/options')
        .set('Cookie', userCookie)
        .expect(422);
      expect(missingKind.body.code).toBe('VALIDATION_FAILED');
      expect(missingKind.body.fieldErrors[0]?.field).toBe('kind');

      const badKind = await request(app)
        .get('/api/v1/catalog/options?kind=UNKNOWN_KIND')
        .set('Cookie', userCookie)
        .expect(422);
      expect(badKind.body.fieldErrors[0]?.field).toBe('kind');

      const unknownFood = await request(app)
        .get(`/api/v1/catalog/options?kind=CONVERSION&foodId=${randomUUID()}`)
        .set('Cookie', userCookie)
        .expect(422);
      expect(unknownFood.body.fieldErrors[0]?.field).toBe('foodId');

      const unknownParam = await request(app)
        .get('/api/v1/catalog/options?kind=FOOD&extra=1')
        .set('Cookie', userCookie)
        .expect(400);
      expect(unknownParam.body.code).toBe('MALFORMED_REQUEST');
    });

    it('returns accent-insensitive Page<CatalogOption> for FOOD, CATEGORY, CONVERSION, DIETARY_RULE', async () => {
      const app = createApp(container);

      // FOOD with Vietnamese accent-insensitive search (?kind=FOOD&q=ca)
      const foodRes = await request(app)
        .get('/api/v1/catalog/options')
        .query({ kind: 'FOOD', q: 'ca' })
        .set('Cookie', userCookie)
        .expect(200);

      expect(foodRes.body.page).toBe(1);
      expect(foodRes.body.pageSize).toBe(20);
      expect(foodRes.body.capturedAt).toBe('2026-11-25T03:00:00.000Z');
      const tomato = foodRes.body.items.find(
        (item: { id: string }) => item.id === SEED_IDS.foods.tomato
      );
      expect(tomato).toEqual({
        id: SEED_IDS.foods.tomato,
        label: 'Cà chua',
        categoryId: SEED_IDS.categories.vegetables
      });
      // Inactive food must NOT appear
      expect(
        foodRes.body.items.some((item: { label: string }) => item.label === 'Cá cũ')
      ).toBe(false);

      // FOOD filtered by categoryId + pagination
      const vegRes = await request(app)
        .get('/api/v1/catalog/options')
        .query({
          kind: 'FOOD',
          categoryId: SEED_IDS.categories.vegetables,
          page: '1',
          pageSize: '1'
        })
        .set('Cookie', userCookie)
        .expect(200);
      expect(vegRes.body.items).toHaveLength(1);
      expect(vegRes.body.total).toBeGreaterThanOrEqual(2);

      // CATEGORY
      const catRes = await request(app)
        .get('/api/v1/catalog/options')
        .query({ kind: 'CATEGORY', q: 'rau' })
        .set('Cookie', userCookie)
        .expect(200);
      expect(
        catRes.body.items.some((item: { id: string }) => item.id === SEED_IDS.categories.vegetables)
      ).toBe(true);

      // CONVERSION with active foodId filter (only enabled standard-target conversions)
      const convRes = await request(app)
        .get('/api/v1/catalog/options')
        .query({ kind: 'CONVERSION', foodId: SEED_IDS.foods.tomato })
        .set('Cookie', userCookie)
        .expect(200);
      expect(convRes.body.items.length).toBeGreaterThanOrEqual(6);
      const kgOpt = convRes.body.items.find(
        (item: { id: string }) => item.id === SEED_IDS.conversions.kgToG
      );
      expect(kgOpt).toMatchObject({
        id: SEED_IDS.conversions.kgToG,
        fromUnitId: SEED_IDS.units.kg,
        standardUnitId: SEED_IDS.units.g,
        dimensionCode: 'MASS'
      });

      // DIETARY_RULE
      const ruleRes = await request(app)
        .get('/api/v1/catalog/options')
        .query({ kind: 'DIETARY_RULE', q: 'dau phong' })
        .set('Cookie', userCookie)
        .expect(200);
      expect(ruleRes.body.items).toEqual([
        {
          id: SEED_IDS.rules.allergyPeanut,
          label: 'Dị ứng đậu phộng',
          ruleKind: 'ALLERGEN'
        }
      ]);
    });

    it('maps unexpected catalog source errors to 503 CATALOG_SOURCE_UNAVAILABLE', async () => {
      const brokenContainer = createContainer(container.config, {
        pool,
        clock,
        catalogLookup: {
          ...container.catalogLookup,
          async listActiveOptions() {
            throw AppError.serviceUnavailable(
              'CATALOG_SOURCE_UNAVAILABLE',
              'Nguồn dữ liệu danh mục tạm thời không khả dụng.'
            );
          }
        }
      });
      const app = createApp(brokenContainer);

      const res = await request(app)
        .get('/api/v1/catalog/options?kind=FOOD')
        .set('Cookie', userCookie)
        .expect(503);
      expect(res.body.code).toBe('CATALOG_SOURCE_UNAVAILABLE');
    });
  });
});
