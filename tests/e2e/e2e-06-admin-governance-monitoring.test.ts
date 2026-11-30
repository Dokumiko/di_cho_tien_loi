import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Pool } from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runMigrations } from '../../src/adapters/sql/migrator.js';
import { createPgPool, verifyDatabaseUtf8 } from '../../src/adapters/sql/pool.js';
import { SEED_IDS, seedDatabase } from '../../src/adapters/sql/seed.js';
import { createApp } from '../../src/bootstrap/app.js';
import { loadConfig } from '../../src/bootstrap/config.js';
import { createContainer, type AppContainer } from '../../src/bootstrap/container.js';
import { FixedClock } from '../helpers/fixed-clock.js';
import {
  ApiClient,
  ApiHttpError,
  type ApiClientHooks,
  type FetchLike
} from '../../src/presentation/web/client/api-client.js';
import {
  catalogStatusLabel,
  validateConversionDraft,
  validateLibraryRecipeDraft
} from '../../src/presentation/web/client/ui-17-catalog-admin.js';
import {
  moderationStatusLabel,
  moderationTargetTypeLabel,
  validateModerationDecisionInput
} from '../../src/presentation/web/client/ui-18-moderation.js';
import {
  UI_MONITOR_POLL_INTERVAL_MS,
  alertStatusLabel,
  formatMetricDisplay,
  validateAlertActionInput,
  validateMonitoringRange
} from '../../src/presentation/web/client/ui-20-monitoring.js';

const ALLOWED_ORIGIN = 'http://localhost:3000';
const ADMIN_PASSWORD = 'Admin#2026!ValidPassword';
const USER_PASSWORD = 'User#2026!ValidPassword';

function loadTestDatabaseUrl(): string {
  if (!process.env.TEST_DATABASE_URL && fs.existsSync('.env')) {
    process.loadEnvFile('.env');
  }
  const url = process.env.TEST_DATABASE_URL;
  if (!url) {
    throw new Error('TEST_DATABASE_URL must be configured for DB E2E tests.');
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

function createSupertestFetchBridge(app: ReturnType<typeof createApp>): {
  readonly fetchImpl: FetchLike;
  readonly clearCookies: () => void;
} {
  let cookieJar: string | null = null;

  const fetchImpl: FetchLike = async (input, init) => {
    const method = (init?.method ?? 'GET').toUpperCase();
    const supertestReq =
      method === 'GET'
        ? request(app).get(input)
        : method === 'POST'
          ? request(app).post(input)
          : method === 'PUT'
            ? request(app).put(input)
            : method === 'PATCH'
              ? request(app).patch(input)
              : request(app).delete(input);

    if (method !== 'GET') {
      supertestReq.set('Origin', ALLOWED_ORIGIN);
    }
    if (cookieJar) {
      supertestReq.set('Cookie', cookieJar);
    }

    const rawHeaders = (init?.headers ?? {}) as Record<string, string>;
    for (const [k, v] of Object.entries(rawHeaders)) {
      supertestReq.set(k, v);
    }

    if (typeof init?.body === 'string') {
      supertestReq.send(init.body);
    }

    const res = await supertestReq;

    const setCookies = res.headers['set-cookie'];
    const cookieList = Array.isArray(setCookies)
      ? setCookies
      : typeof setCookies === 'string'
        ? [setCookies]
        : [];
    for (const rawCookie of cookieList) {
      if (rawCookie.startsWith('dctl_sid=')) {
        const pair = rawCookie.split(';')[0]!;
        cookieJar = pair === 'dctl_sid=' ? null : pair;
      }
    }

    const responseHeaders = new Headers();
    for (const [k, v] of Object.entries(res.headers as Record<string, unknown>)) {
      if (typeof v === 'string') {
        responseHeaders.set(k, v);
      } else if (Array.isArray(v)) {
        responseHeaders.set(k, v.map(String).join(', '));
      }
    }

    const bodyText = res.status === 204 ? null : res.text;
    return new Response(bodyText, {
      status: res.status,
      headers: responseHeaders
    });
  };

  return {
    fetchImpl,
    clearCookies: () => {
      cookieJar = null;
    }
  };
}

function createTabClient(
  app: ReturnType<typeof createApp>,
  hooks: ApiClientHooks = {}
): ApiClient {
  const bridge = createSupertestFetchBridge(app);
  return new ApiClient({ fetchImpl: bridge.fetchImpl, hooks });
}

describe('T-29: UI-17 Dữ liệu nền, UI-18 Kiểm duyệt, UI-20 Giám sát & E2E-06', () => {
  let pool: Pool;
  let testDbUrl: string;
  let clock: FixedClock;
  let container: AppContainer;
  let app: ReturnType<typeof createApp>;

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

    clock = new FixedClock('2026-11-25T05:00:00.000Z');
    const config = loadConfig({
      PORT: '3000',
      APP_BASE_URL: ALLOWED_ORIGIN,
      APP_TIMEZONE: 'Asia/Ho_Chi_Minh',
      DATABASE_URL: testDbUrl,
      TEST_DATABASE_URL: testDbUrl,
      BOOTSTRAP_ADMIN_PASSWORD: ADMIN_PASSWORD
    });
    container = createContainer(config, { pool, clock });
    app = createApp(container);
  });

  afterAll(async () => {
    await container?.close();
    await pool?.end();
  });

  it('serves compiled UI-17, UI-18, UI-20 client modules from same-origin Express', async () => {
    const distClientDir = path.resolve(process.cwd(), 'dist/presentation/web/client');
    for (const fileName of [
      'ui-17-catalog-admin.js',
      'ui-18-moderation.js',
      'ui-20-monitoring.js',
      'shell.js',
      'api-client.js'
    ]) {
      expect(fs.existsSync(path.join(distClientDir, fileName))).toBe(true);
      const res = await request(app).get(`/client/${fileName}`).expect(200);
      expect(res.headers['content-type']).toMatch(/javascript/);
    }
  });

  it('validates UI-17, UI-18, UI-20 pure helpers (no fake 0%, 31-day range, decision guards)', () => {
    // UI-17
    expect(catalogStatusLabel('ACTIVE')).toBe('Đang sử dụng');
    expect(catalogStatusLabel('INACTIVE')).toBe('Đã ngừng');
    expect(
      Object.keys(
        validateConversionDraft({
          fromUnitId: SEED_IDS.units.g,
          toUnitId: SEED_IDS.units.g,
          factor: '0'
        })
      ).length
    ).toBeGreaterThan(0);
    expect(
      validateConversionDraft({
        fromUnitId: SEED_IDS.units.kg,
        toUnitId: SEED_IDS.units.g,
        factor: '1000'
      })
    ).toEqual({});
    expect(
      Object.keys(
        validateLibraryRecipeDraft({
          title: '',
          baseServings: '0',
          ingredients: [],
          steps: [],
          ruleTags: []
        })
      ).length
    ).toBe(4);

    // UI-18
    expect(moderationTargetTypeLabel('SHOPPING_ITEM')).toBe('Mặt hàng danh sách');
    expect(moderationStatusLabel('PENDING')).toBe('Chờ kiểm duyệt');
    expect(
      validateModerationDecisionInput({
        decision: 'STANDARDIZED',
        standardType: 'FOOD',
        standardId: '',
        reason: ''
      })
    ).not.toBeNull();
    expect(
      validateModerationDecisionInput({
        decision: 'REJECTED',
        standardType: '',
        standardId: '',
        reason: '   '
      })
    ).not.toBeNull();
    expect(
      validateModerationDecisionInput({
        decision: 'APPROVED',
        standardType: '',
        standardId: '',
        reason: ''
      })
    ).toBeNull();

    // UI-20
    expect(UI_MONITOR_POLL_INTERVAL_MS).toBe(60_000);
    expect(alertStatusLabel('OPEN')).toBe('Đang mở');
    expect(
      formatMetricDisplay({
        code: 'API_ERROR_RATE',
        value: null,
        unit: 'ratio',
        status: 'MISSING',
        lastCollectedAt: '2026-11-25T04:00:00.000Z',
        source: 'OPERATION_SAMPLE'
      })
    ).toEqual({
      statusLabel: 'Thiếu nguồn (mốc cuối: 2026-11-25T04:00:00.000Z)',
      valueLabel: '—'
    });
    expect(
      formatMetricDisplay({
        code: 'API_P95',
        value: null,
        unit: 'ms',
        status: 'EMPTY',
        lastCollectedAt: null,
        source: 'OPERATION_SAMPLE'
      })
    ).toEqual({
      statusLabel: 'Chưa có mẫu',
      valueLabel: '—'
    });
    expect(
      formatMetricDisplay({
        code: 'API_ERROR_RATE',
        value: '0.025',
        unit: 'ratio',
        status: 'AVAILABLE',
        lastCollectedAt: '2026-11-25T05:00:00.000Z',
        source: 'OPERATION_SAMPLE'
      })
    ).toEqual({
      statusLabel: 'Khả dụng',
      valueLabel: '2.50%'
    });

    expect(
      validateMonitoringRange('2026-10-01T00:00:00.000Z', '2026-11-25T00:00:00.000Z')
    ).not.toBeNull();
    expect(
      validateMonitoringRange('2026-11-20T00:00:00.000Z', '2026-11-25T00:00:00.000Z')
    ).toBeNull();
    expect(
      validateAlertActionInput({
        note: 'Đã nhận xử lý',
        newStatus: 'RESOLVED',
        verificationEvidence: '   '
      })
    ).not.toBeNull();
    expect(
      validateAlertActionInput({
        note: 'Chỉ ghi chú theo dõi',
        newStatus: null,
        verificationEvidence: ''
      })
    ).toBeNull();
  });

  it('E2E-06: C13 deactivates referenced recipe while D3 preserves historical revision; C12 rechecks deactivated food', async () => {
    const adminTab = createTabClient(app);
    await adminTab.login({ identifier: 'admin', password: ADMIN_PASSWORD });

    const userTab = createTabClient(app);
    const suffix = randomUUID().slice(0, 8);
    await userTab.register({
      displayName: 'E2E06 User',
      username: `u06_${suffix}`,
      email: `u06_${suffix}@example.com`,
      password: USER_PASSWORD,
      confirmPassword: USER_PASSWORD
    });
    const userSession = await userTab.login({
      identifier: `u06_${suffix}`,
      password: USER_PASSWORD
    });
    const scopeId = userSession.currentScopeId!;

    // Admin creates a temporary food & curated recipe
    const tempFood = await adminTab.createAdminCatalogRecord('food', {
      code: `TMP_${suffix}`,
      name: `Thực phẩm tạm ${suffix}`,
      categoryId: SEED_IDS.categories.vegetables,
      safetyReviewed: true
    });

    const preview = await adminTab.previewAdminRecipe({
      title: `Canh cà chua ${suffix}`,
      baseServings: '2',
      ingredients: [
        {
          foodId: SEED_IDS.foods.tomato,
          quantity: '200',
          conversionId: SEED_IDS.conversions.gToG
        }
      ],
      steps: [{ stepNo: 1, instruction: 'Nấu chín cà chua.' }],
      ruleTags: []
    });
    expect(preview.valid).toBe(true);

    const createdRecipe = await adminTab.publishAdminRecipe({
      title: `Canh cà chua ${suffix}`,
      baseServings: '2',
      ingredients: [
        {
          foodId: SEED_IDS.foods.tomato,
          quantity: '200',
          conversionId: SEED_IDS.conversions.gToG
        }
      ],
      steps: [{ stepNo: 1, instruction: 'Nấu chín cà chua.' }],
      ruleTags: []
    });

    // User creates a meal plan referencing revision 1
    const plan = await userTab.createMealPlan(scopeId, {
      planType: 'DAY',
      startDate: '2026-11-26',
      endDate: '2026-11-26',
      slots: [
        {
          mealDate: '2026-11-26',
          mealType: 'LUNCH',
          dishes: [
            {
              recipeVersionId: createdRecipe.currentRevisionId,
              candidateId: null,
              servings: '2'
            }
          ]
        }
      ]
    });

    // Admin tries C14 delete -> 409 REFERENCED, then C13 deactivate -> 200
    await expect(
      adminTab.deleteAdminRecipe(createdRecipe.recipeId, createdRecipe.version)
    ).rejects.toMatchObject({ status: 409 });

    const deactivated = await adminTab.deactivateAdminRecipe(createdRecipe.recipeId, {
      expectedVersion: createdRecipe.version,
      reason: 'Ngừng công thức cũ sau khi đã dùng trong kế hoạch'
    });
    expect(deactivated.status).toBe('INACTIVE');

    // User D3 still reads historical revision intact
    const loadedPlan = await userTab.getMealPlan(scopeId, plan.planId);
    const dish = loadedPlan.slots[0]?.dishes[0];
    expect(dish?.recipeVersionId).toBe(createdRecipe.currentRevisionId);
    expect(dish?.title).toBe(`Canh cà chua ${suffix}`);

    // Admin creates a second active recipe, previews revision with tempFood, then deactivates tempFood -> C12 must fail 422
    const recipe2 = await adminTab.publishAdminRecipe({
      title: `Salad ${suffix}`,
      baseServings: '1',
      ingredients: [
        {
          foodId: tempFood.ref.id,
          quantity: '100',
          conversionId: SEED_IDS.conversions.gToG
        }
      ],
      steps: [{ stepNo: 1, instruction: 'Trộn đều.' }],
      ruleTags: []
    });

    await adminTab.deactivateAdminCatalogRecord('food', tempFood.ref.id, {
      expectedVersion: tempFood.version,
      reason: 'Ngừng thực phẩm tạm trước khi publish revision'
    });

    await expect(
      adminTab.publishAdminRecipeRevision(recipe2.recipeId, {
        expectedVersion: recipe2.version,
        title: `Salad v2 ${suffix}`,
        baseServings: '1',
        ingredients: [
          {
            foodId: tempFood.ref.id,
            quantity: '100',
            conversionId: SEED_IDS.conversions.gToG
          }
        ],
        steps: [{ stepNo: 1, instruction: 'Trộn đều.' }],
        ruleTags: []
      })
    ).rejects.toMatchObject({ status: 422 });
  });

  it('E2E-06 (DB-T16): A23 lock revokes session without transferring leader; A29/A25 transfers leader atomically', async () => {
    const adminTab = createTabClient(app);
    await adminTab.login({ identifier: 'admin', password: ADMIN_PASSWORD });

    const suffix = randomUUID().slice(0, 8);
    const leaderTab = createTabClient(app);
    const leaderReg = await leaderTab.register({
      displayName: 'Leader A',
      username: `la_${suffix}`,
      email: `la_${suffix}@example.com`,
      password: USER_PASSWORD,
      confirmPassword: USER_PASSWORD
    });
    await leaderTab.login({ identifier: `la_${suffix}`, password: USER_PASSWORD });

    const memberTab = createTabClient(app);
    const memberReg = await memberTab.register({
      displayName: 'Member B',
      username: `mb_${suffix}`,
      email: `mb_${suffix}@example.com`,
      password: USER_PASSWORD,
      confirmPassword: USER_PASSWORD
    });
    await memberTab.login({ identifier: `mb_${suffix}`, password: USER_PASSWORD });

    const group = await leaderTab.createGroup({ name: `Nhóm E2E06 ${suffix}` });
    const leaderScopes = await leaderTab.listScopes();
    const groupScope = leaderScopes.scopes.find((s) => s.type === 'GROUP')!;
    const inv = await leaderTab.inviteMember(groupScope.scopeId, {
      recipientIdentifier: `mb_${suffix}`,
      expectedVersion: group.version
    });
    if (!('invitationId' in inv)) {
      throw new Error('Expected pending invitationId');
    }
    await memberTab.respondInvitation(inv.invitationId, {
      decision: 'ACCEPT',
      expectedVersion: inv.version
    });

    const leaderDetail1 = await adminTab.getAdminAccount(leaderReg.accountId);
    const lockRes = await adminTab.lockAdminAccount(leaderReg.accountId, {
      expectedVersion: leaderDetail1.version,
      reason: 'Khóa tạm thời để kiểm tra'
    });
    expect(lockRes.status).toBe('LOCKED');

    // Leader session is revoked (401), but leader was NOT transferred
    await expect(leaderTab.getProfile()).rejects.toMatchObject({ status: 401 });
    const membersAfterLock = await memberTab.listGroupMembers(groupScope.scopeId);
    const leaderStill = membersAfterLock.items.find((m) => m.accountId === leaderReg.accountId);
    expect(leaderStill?.isLeader).toBe(true);

    // Unlock, then A29 preview + A25 deactivate transfers leader to Member B
    const unlockRes = await adminTab.unlockAdminAccount(leaderReg.accountId, {
      expectedVersion: lockRes.version
    });
    const impact = await adminTab.previewAdminAccountDeactivation(leaderReg.accountId);
    expect(impact.groupActions.length).toBe(1);
    expect(impact.groupActions[0]?.action).toBe('TRANSFER_LEADER');
    expect(impact.groupActions[0]?.successorAccountId).toBe(memberReg.accountId);

    const deactRes = await adminTab.deactivateAdminAccount(leaderReg.accountId, {
      expectedVersion: unlockRes.version,
      reason: 'Nghỉ dùng hệ thống',
      confirmGroupImpact: true,
      impactFingerprint: impact.impactFingerprint
    });
    expect(deactRes.status).toBe('DEACTIVATED');

    const membersAfterDeact = await memberTab.listGroupMembers(groupScope.scopeId);
    const memberNowLeader = membersAfterDeact.items.find(
      (m) => m.accountId === memberReg.accountId
    );
    expect(memberNowLeader?.isLeader).toBe(true);
  });

  it('E2E-06 (DB-T18): M01-M03 moderation rejects INACTIVE target (422) and blocks stale second admin tab (409)', async () => {
    const adminTab1 = createTabClient(app);
    const adminTab2 = createTabClient(app);
    await adminTab1.login({ identifier: 'admin', password: ADMIN_PASSWORD });
    await adminTab2.login({ identifier: 'admin', password: ADMIN_PASSWORD });

    const suffix = randomUUID().slice(0, 8);
    const userTab = createTabClient(app);
    await userTab.register({
      displayName: 'Moderation User',
      username: `modu_${suffix}`,
      email: `modu_${suffix}@example.com`,
      password: USER_PASSWORD,
      confirmPassword: USER_PASSWORD
    });
    const userSess = await userTab.login({
      identifier: `modu_${suffix}`,
      password: USER_PASSWORD
    });
    const scopeId = userSess.currentScopeId!;

    const list = await userTab.createShoppingList(scopeId, {
      name: `Chợ ${suffix}`,
      periodType: 'DAY',
      startDate: '2026-11-25',
      endDate: '2026-11-25',
      items: [
        {
          foodId: SEED_IDS.foods.whiteRice,
          enteredName: 'Gạo trắng',
          quantity: '1',
          conversionId: SEED_IDS.conversions.kgToG
        }
      ]
    });
    const xssName = `<script>alert("xss-${suffix}")</script> Cà chua`;
    const added = await userTab.addShoppingItem(scopeId, list.listId, {
      expectedListVersion: list.version,
      foodId: null,
      enteredName: xssName,
      categoryOverrideId: SEED_IDS.categories.vegetables,
      quantity: '1',
      conversionId: SEED_IDS.conversions.kgToG
    });

    // M01 + M02
    const queue = await adminTab1.listModerationCases({
      status: 'PENDING',
      targetType: 'SHOPPING_ITEM',
      pageSize: 50
    });
    const targetCase = queue.items.find((c) => c.rawValue === xssName);
    expect(targetCase).toBeDefined();

    const detailTab1 = await adminTab1.getModerationCase(targetCase!.caseId);
    const detailTab2 = await adminTab2.getModerationCase(targetCase!.caseId);
    expect(detailTab1.snippet).toContain(xssName);

    // Create an INACTIVE food -> M03 STANDARDIZED must fail 422 and keep case PENDING
    const inactiveFood = await adminTab1.createAdminCatalogRecord('food', {
      code: `INACT_${suffix}`,
      name: `Inactive ${suffix}`,
      categoryId: SEED_IDS.categories.vegetables,
      safetyReviewed: true
    });
    await adminTab1.deactivateAdminCatalogRecord('food', inactiveFood.ref.id, {
      expectedVersion: inactiveFood.version,
      reason: 'Ngừng để test M03'
    });

    await expect(
      adminTab1.decideModerationCase(detailTab1.caseId, {
        expectedVersion: detailTab1.version,
        decision: 'STANDARDIZED',
        standard: { type: 'FOOD', id: inactiveFood.ref.id }
      })
    ).rejects.toMatchObject({ status: 422 });

    // Tab 1 standardizes onto ACTIVE tomato -> 200; Tab 2 with stale version -> 409
    const decided = await adminTab1.decideModerationCase(detailTab1.caseId, {
      expectedVersion: detailTab1.version,
      decision: 'STANDARDIZED',
      standard: { type: 'FOOD', id: SEED_IDS.foods.tomato }
    });
    expect(decided.status).toBe('STANDARDIZED');
    expect(decided.version).toBe(detailTab1.version + 1);

    await expect(
      adminTab2.decideModerationCase(detailTab2.caseId, {
        expectedVersion: detailTab2.version,
        decision: 'REJECTED',
        reason: 'Tab 2 stale'
      })
    ).rejects.toMatchObject({ status: 409 });

    // Shopping item now points to standard tomato
    const listView = await userTab.getShoppingList(scopeId, list.listId);
    const updatedItem = listView.items.find((i) => i.itemId === added.itemId);
    expect(updatedItem?.foodId).toBe(SEED_IDS.foods.tomato);
  });

  it('E2E-06 (DB-T19): O01 empty/missing metrics never fake 0%; O02 read-only; O03 note-only keeps OPEN & second tab gets 409 without extra action/audit', async () => {
    const adminTab1 = createTabClient(app);
    const adminTab2 = createTabClient(app);
    await adminTab1.login({ identifier: 'admin', password: ADMIN_PASSWORD });
    await adminTab2.login({ identifier: 'admin', password: ADMIN_PASSWORD });

    // Clear operation samples so O01 reports EMPTY (value: null), not fake 0%
    await pool.query('DELETE FROM operation_sample');
    const dash = await adminTab1.getMonitoringDashboard({
      from: '2026-11-24T05:00:00.000Z',
      to: '2026-11-25T05:00:00.000Z'
    });
    const p95 = dash.metrics.find((m) => m.code === 'API_P95');
    const errRate = dash.metrics.find((m) => m.code === 'API_ERROR_RATE');
    expect(p95?.status).toBe('EMPTY');
    expect(p95?.value).toBeNull();
    expect(errRate?.status).toBe('EMPTY');
    expect(errRate?.value).toBeNull();

    const alertId = await container.monitoringSink.raiseAlert({
      subsystem: 'reminder',
      severity: 'ERROR',
      summary: 'Test alert E2E-06',
      correlationId: `corr-${randomUUID()}`
    });
    expect(alertId).toBeTruthy();

    // O02 read-only does not alter status or version
    const tab1Alert = await adminTab1.getMonitoringAlert(alertId!);
    const tab2Alert = await adminTab2.getMonitoringAlert(alertId!);
    expect(tab1Alert.alert.status).toBe('OPEN');
    expect(tab1Alert.alert.version).toBe(1);

    // O03 RESOLVED without verificationEvidence -> 422
    await expect(
      adminTab1.recordMonitoringAlertAction(alertId!, {
        expectedVersion: 1,
        note: 'Thử giải quyết thiếu bằng chứng',
        newStatus: 'RESOLVED',
        verificationEvidence: null
      })
    ).rejects.toMatchObject({ status: 422 });

    // Tab 1 note-only keeps OPEN and increments version to 2
    const afterNote = await adminTab1.recordMonitoringAlertAction(alertId!, {
      expectedVersion: tab1Alert.alert.version,
      note: 'Đã đối chiếu lượt chạy, tiếp tục theo dõi.',
      newStatus: null,
      verificationEvidence: null
    });
    expect(afterNote.alert.status).toBe('OPEN');
    expect(afterNote.alert.version).toBe(2);
    expect(afterNote.actions.length).toBe(1);

    const actionsBeforeConflict = await pool.query<{ cnt: string }>(
      'SELECT COUNT(*)::text AS cnt FROM alert_action WHERE alert_id = $1',
      [alertId]
    );
    const auditsBeforeConflict = await pool.query<{ cnt: string }>(
      "SELECT COUNT(*)::text AS cnt FROM audit_event WHERE target_id = $1 AND action_code = 'ALERT_ACTION'",
      [alertId]
    );

    // Tab 2 with stale expectedVersion=1 -> 409, no extra action/audit inserted
    await expect(
      adminTab2.recordMonitoringAlertAction(alertId!, {
        expectedVersion: tab2Alert.alert.version,
        note: 'Tab 2 ghi nhận trễ',
        newStatus: 'ACKNOWLEDGED',
        verificationEvidence: null
      })
    ).rejects.toMatchObject({ status: 409 });

    const actionsAfterConflict = await pool.query<{ cnt: string }>(
      'SELECT COUNT(*)::text AS cnt FROM alert_action WHERE alert_id = $1',
      [alertId]
    );
    const auditsAfterConflict = await pool.query<{ cnt: string }>(
      "SELECT COUNT(*)::text AS cnt FROM audit_event WHERE target_id = $1 AND action_code = 'ALERT_ACTION'",
      [alertId]
    );
    expect(actionsAfterConflict.rows[0]?.cnt).toBe(actionsBeforeConflict.rows[0]?.cnt);
    expect(auditsAfterConflict.rows[0]?.cnt).toBe(auditsBeforeConflict.rows[0]?.cnt);
  });
});
