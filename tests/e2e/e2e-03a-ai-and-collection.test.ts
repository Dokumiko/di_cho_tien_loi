import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import type { Pool } from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type {
  AIRecipeProvider,
  ProviderPayload,
  ProviderResult
} from '../../src/contracts/ai-recipes.js';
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
  generateIdempotencyKey,
  type ApiClientHooks,
  type FetchLike
} from '../../src/presentation/web/client/api-client.js';
import {
  parseRouteFromHash,
  resolveRouteForSession
} from '../../src/presentation/web/client/router.js';
import {
  formatCoverageBadge,
  formatIngredientAvailability
} from '../../src/presentation/web/client/ui-13-recipes.js';

const ALLOWED_ORIGIN = 'http://localhost:3000';
const ADMIN_PASSWORD = 'Admin#2026!ValidPassword';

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

  return { fetchImpl };
}

function createTabClient(
  app: ReturnType<typeof createApp>,
  hooks: ApiClientHooks = {}
): ApiClient {
  const bridge = createSupertestFetchBridge(app);
  return new ApiClient({ fetchImpl: bridge.fetchImpl, hooks });
}

class ScriptableAiProvider implements AIRecipeProvider {
  private handler: (payload: ProviderPayload, deadlineMs: number) => Promise<ProviderResult> =
    async () => ({ status: 'TIMEOUT', errorCode: 'PROVIDER_TIMEOUT' });

  setHandler(
    fn: (payload: ProviderPayload, deadlineMs: number) => Promise<ProviderResult>
  ): void {
    this.handler = fn;
  }

  suggest(payload: ProviderPayload, deadlineMs: number): Promise<ProviderResult> {
    return this.handler(payload, deadlineMs);
  }
}

describe('E2E-03a — UI-13/14/15, R1–R7, A27 Grant, Fallback, Mid-Flight Changes & Collection Isolation', () => {
  let pool: Pool;
  let container: AppContainer;
  let app: ReturnType<typeof createApp>;
  let clock: FixedClock;
  let aiProvider: ScriptableAiProvider;

  const roastedTomatoRecipeId = '60000000-0000-4000-8000-000000000101';
  const roastedTomatoVersionId = '60000000-0000-4000-8000-000000000102';
  const peanutSaladRecipeId = '60000000-0000-4000-8000-000000000103';
  const peanutSaladVersionId = '60000000-0000-4000-8000-000000000104';

  beforeAll(async () => {
    const dbUrl = loadTestDatabaseUrl();
    pool = createPgPool({ connectionString: dbUrl });
    await verifyDatabaseUtf8(pool);
    await pool.query('DROP SCHEMA public CASCADE');
    await pool.query('CREATE SCHEMA public');
    await runMigrations(pool);
    const seeded = await seedDatabase(pool, {
      username: 'admin',
      email: 'admin@dichotienloi.local',
      password: ADMIN_PASSWORD
    });

    // Seed two CURATED recipes specifically for E2E-03a:
    // 1) "Cà chua nướng" (500 g Tomato for 2 servings, safe for peanut allergy)
    // 2) "Gỏi đậu phộng" (100 g Peanut for 2 servings, CONTAINS peanut -> must be filtered out)
    await pool.query(
      `INSERT INTO recipe (recipe_id, owner_scope_id, created_by, origin, source_candidate_id, status, version_no)
       VALUES
         ($1, NULL, $3, 'CURATED', NULL, 'ACTIVE', 1),
         ($2, NULL, $3, 'CURATED', NULL, 'ACTIVE', 1)`,
      [roastedTomatoRecipeId, peanutSaladRecipeId, seeded.adminAccountId]
    );

    await pool.query(
      `INSERT INTO recipe_version (recipe_version_id, recipe_id, revision_no, title, base_servings, safety_reviewed)
       VALUES
         ($1, $2, 1, 'Cà chua nướng', 2, TRUE),
         ($3, $4, 1, 'Gỏi đậu phộng', 2, TRUE)`,
      [
        roastedTomatoVersionId,
        roastedTomatoRecipeId,
        peanutSaladVersionId,
        peanutSaladRecipeId
      ]
    );

    await pool.query(
      `INSERT INTO recipe_ingredient (recipe_version_id, ingredient_no, food_id, quantity, conversion_id)
       VALUES
         ($1, 1, $2, 500, $3),
         ($4, 1, $5, 100, $3)`,
      [
        roastedTomatoVersionId,
        SEED_IDS.foods.tomato,
        SEED_IDS.conversions.gToG,
        peanutSaladVersionId,
        SEED_IDS.foods.peanut
      ]
    );

    await pool.query(
      `INSERT INTO recipe_step (recipe_version_id, step_no, instruction)
       VALUES
         ($1, 1, 'Rửa sạch, cắt đôi cà chua.'),
         ($1, 2, 'Nướng chín ở 180 độ C trong 15 phút.'),
         ($2, 1, 'Rang đậu phộng và trộn gỏi.')`,
      [roastedTomatoVersionId, peanutSaladVersionId]
    );

    await pool.query(
      `INSERT INTO recipe_rule (recipe_version_id, rule_id, assessment, evidence_note)
       VALUES
         ($1, $2, 'COMPATIBLE', 'Không chứa đậu phộng'),
         ($3, $2, 'CONTAINS', 'Chứa đậu phộng')`,
      [roastedTomatoVersionId, SEED_IDS.rules.allergyPeanut, peanutSaladVersionId]
    );

    // Business date in Asia/Ho_Chi_Minh = 2026-11-20 (10:04 VN = 03:04 UTC)
    clock = new FixedClock(new Date('2026-11-20T03:04:00.000Z'), 'Asia/Ho_Chi_Minh');
    aiProvider = new ScriptableAiProvider();

    const config = loadConfig({
      PORT: '3000',
      APP_BASE_URL: ALLOWED_ORIGIN,
      APP_TIMEZONE: 'Asia/Ho_Chi_Minh',
      DATABASE_URL: dbUrl,
      TEST_DATABASE_URL: dbUrl,
      BOOTSTRAP_ADMIN_PASSWORD: ADMIN_PASSWORD,
      AI_PROVIDER_MODE: 'mock',
      AI_PROVIDER_TIMEOUT_MS: '500',
      AI_RATE_LIMIT_MAX: '20',
      AI_RATE_LIMIT_WINDOW_SEC: '60'
    });
    container = createContainer(config, {
      pool,
      clock,
      aiProvider
    });
    app = createApp(container);
  });

  afterAll(async () => {
    await container?.close();
    await pool?.end();
  });

  async function registerConfirmAndLogin(
    username: string,
    email: string,
    displayName: string,
    constraints: ReadonlyArray<{ ruleId: string | null; rawValue: string | null; strength: 'HARD' | 'SOFT' }> = []
  ): Promise<{ client: ApiClient; accountId: string; personalScopeId: string }> {
    const client = createTabClient(app);
    const reg = await client.register({
      displayName,
      username,
      email,
      password: 'UserPass#2026!',
      confirmPassword: 'UserPass#2026!'
    });
    await client.login({ identifier: email, password: 'UserPass#2026!' });
    const prof = await client.getProfile();
    await client.updateProfile({
      expectedVersion: prof.version,
      displayName,
      constraints,
      confirmConstraints: true,
      confirmRemoval: false
    });
    return { client, accountId: reg.accountId, personalScopeId: reg.personalScopeId };
  }

  it('serves same-origin UI-13/14/15 assets with security headers and enforces router guards', async () => {
    for (const asset of [
      '/client/ui-13-recipes.js',
      '/client/ui-14-ai-suggest.js',
      '/client/ui-15-collection.js',
      '/client/router.js',
      '/client/shell.js'
    ]) {
      const res = await request(app).get(asset);
      expect(res.status).toBe(200);
      expect(res.headers['x-content-type-options']).toBe('nosniff');
      expect(res.headers['x-frame-options']).toBe('DENY');
    }

    expect(parseRouteFromHash('#/recipes')).toBe('ui-13');
    expect(parseRouteFromHash('#/recipes/suggestions')).toBe('ui-14');
    expect(parseRouteFromHash('#/recipes/collection?tab=POPULAR')).toBe('ui-15');

    // Guest redirected to ui-02
    expect(resolveRouteForSession('#/recipes/suggestions', null)).toBe('ui-02');

    // Admin redirected to ui-18 (T08: admin mặc định vào Kiểm duyệt)
    expect(
      resolveRouteForSession('#/recipes/collection', {
        account: {
          accountId: randomUUID(),
          displayName: 'Admin',
          role: 'ADMIN',
          status: 'ACTIVE'
        },
        expiresAt: '2026-11-21T00:00:00Z',
        csrfToken: 'csrf',
        currentScopeId: null,
        scopes: []
      })
    ).toBe('ui-18');

    // UI-13 pure helpers: UNKNOWN never displays 0
    expect(
      formatIngredientAvailability({
        foodId: SEED_IDS.foods.tomato,
        standardUnitId: SEED_IDS.units.g,
        foodName: 'Cà chua',
        unitLabel: 'g',
        requiredQuantity: '500',
        availableQuantity: null,
        missingQuantity: null,
        availability: 'UNKNOWN'
      })
    ).toBe('Chưa xác minh');
    expect(formatCoverageBadge({ canCookNow: null, coverageRatio: null }).label).toBe(
      'Chưa xác minh kho'
    );
  });

  it('executes full E2E-03a: A27 grant -> R3 fallback 200/500g + HARD filter -> mid-flight +100g -> mid-flight revoke 422 -> R4/R5/R6/R7 across Group A/B', async () => {
    const userA = await registerConfirmAndLogin(
      'e2e03a-a',
      'e2e03a-a@example.invalid',
      'Trưởng nhóm A'
    );
    const userB = await registerConfirmAndLogin(
      'e2e03a-b',
      'e2e03a-b@example.invalid',
      'Thành viên B',
      [{ ruleId: SEED_IDS.rules.allergyPeanut, rawValue: null, strength: 'HARD' }]
    );

    // Create Group A and Group B; invite User B to both and have User B accept
    const groupA = await userA.client.createGroup({ name: 'Gia đình A' });
    const groupB = await userA.client.createGroup({ name: 'Gia đình B' });

    const invA = await userA.client.inviteMember(groupA.groupId, {
      recipientIdentifier: 'e2e03a-b@example.invalid',
      expectedVersion: groupA.version
    });
    if ('alreadyMember' in invA) {
      throw new Error('Expected invitation for Group A');
    }
    await userB.client.respondInvitation(invA.invitationId, {
      decision: 'ACCEPT',
      expectedVersion: invA.version
    });

    const invB = await userA.client.inviteMember(groupB.groupId, {
      recipientIdentifier: 'e2e03a-b@example.invalid',
      expectedVersion: groupB.version
    });
    if ('alreadyMember' in invB) {
      throw new Error('Expected invitation for Group B');
    }
    await userB.client.respondInvitation(invB.invitationId, {
      decision: 'ACCEPT',
      expectedVersion: invB.version
    });

    // Verify A11 projection in Group A exposes ONLY safe member fields (no allergy/constraints)
    const membersA = await userA.client.listGroupMembers(groupA.groupId);
    expect(membersA.items).toHaveLength(2);
    for (const m of membersA.items) {
      expect(Object.keys(m)).not.toContain('constraints');
      expect(Object.keys(m)).not.toContain('allergies');
    }

    // Add 200 g Tomato expiring on cookDate 2026-11-20 in Group A
    await userA.client.addLot(
      groupA.groupId,
      {
        foodId: SEED_IDS.foods.tomato,
        enteredName: 'Cà chua tươi',
        quantity: '200',
        conversionId: SEED_IDS.conversions.gToG,
        expiryDate: '2026-11-20',
        storageLocation: 'Ngăn mát'
      },
      generateIdempotencyKey('e2e03a-lot1')
    );

    // Add an expired 500 g Tomato lot (2026-11-19 < cookDate 2026-11-20) -> MUST NOT be allocated
    await userA.client.addLot(
      groupA.groupId,
      {
        foodId: SEED_IDS.foods.tomato,
        enteredName: 'Cà chua quá hạn',
        quantity: '500',
        conversionId: SEED_IDS.conversions.gToG,
        expiryDate: '2026-11-19',
        storageLocation: 'Ngăn mát',
        confirmExpired: true,
        reasonNote: 'Đối soát tồn quá hạn E2E-03a'
      },
      generateIdempotencyKey('e2e03a-lot-exp')
    );

    // Step 1: Before User B grants consent in Group A -> R3 must fail 422 without leaking details
    let errNoConsent: ApiHttpError | null = null;
    try {
      await userA.client.suggestRecipes(groupA.groupId, {
        dinerIds: [userA.accountId, userB.accountId],
        servings: '2',
        cookDate: '2026-11-20',
        prioritizeExpiry: true
      });
    } catch (e) {
      errNoConsent = e as ApiHttpError;
    }
    expect(errNoConsent).toBeInstanceOf(ApiHttpError);
    expect(errNoConsent?.status).toBe(422);
    expect(errNoConsent?.code).toBe('DINER_CONSTRAINTS_UNAVAILABLE');
    expect(errNoConsent?.message.toLowerCase()).not.toContain('đậu phộng');

    // Step 2: User B voluntarily grants consent in Group A via A27
    const bGrantsBefore = await userB.client.listProfileGrants();
    const grantRes = await userB.client.setProfileGrant(groupA.groupId, {
      granted: true,
      expectedVersion: bGrantsBefore.profileVersion
    });
    expect(grantRes.granted).toBe(true);

    // Step 3: Provider timeout -> R3 falls back to CURATED with same post-validation
    // - 200 g available / 500 g required -> missing 300 g (expired 500 g lot ignored)
    // - Peanut dish ("Gỏi đậu phộng") strictly rejected
    aiProvider.setHandler(async () => ({
      status: 'TIMEOUT',
      errorCode: 'PROVIDER_TIMEOUT'
    }));

    const fallbackView = await userA.client.suggestRecipes(groupA.groupId, {
      dinerIds: [userA.accountId, userB.accountId],
      servings: '2',
      cookDate: '2026-11-20',
      prioritizeExpiry: true
    });
    expect(fallbackView.usedFallback).toBe(true);
    expect(fallbackView.sourceKind).toBe('FALLBACK');
    expect(fallbackView.resultCode).toBe('OK');

    const titles = fallbackView.candidates.map((c) => c.title);
    expect(titles).not.toContain('Gỏi đậu phộng');
    const roastedTomato = fallbackView.candidates.find((c) => c.title === 'Cà chua nướng');
    expect(roastedTomato).toBeDefined();
    expect(roastedTomato!.ingredients[0]).toMatchObject({
      foodId: SEED_IDS.foods.tomato,
      requiredQuantity: '500',
      availableQuantity: '200',
      missingQuantity: '300',
      availability: 'INSUFFICIENT'
    });
    const invVersionBefore = fallbackView.inventoryVersion;

    // Step 4: Mid-flight inventory increase (+100 g Tomato = 300 g total) while provider is waiting
    aiProvider.setHandler(async () => {
      await userA.client.addLot(
        groupA.groupId,
        {
          foodId: SEED_IDS.foods.tomato,
          enteredName: 'Cà chua mới mua',
          quantity: '100',
          conversionId: SEED_IDS.conversions.gToG,
          expiryDate: '2026-11-22',
          storageLocation: 'Ngăn mát'
        },
        generateIdempotencyKey('e2e03a-midflight-lot')
      );
      return {
        status: 'OK',
        candidates: [
          {
            sourceKind: 'AI',
            fallbackRecipeVersionId: null,
            title: 'Cà chua nướng sốt dầu ô liu',
            baseServings: '2',
            ingredients: [{ name: 'Cà chua', quantity: '500', unitCode: 'g' }],
            steps: ['Rửa cà chua.', 'Nướng chín mềm.']
          }
        ]
      };
    });

    const refreshedView = await userA.client.suggestRecipes(groupA.groupId, {
      dinerIds: [userA.accountId, userB.accountId],
      servings: '2',
      cookDate: '2026-11-20',
      prioritizeExpiry: true
    });
    expect(refreshedView.usedFallback).toBe(false);
    expect(refreshedView.sourceKind).toBe('AI');
    expect(refreshedView.resultCode).toBe('OK');
    expect(refreshedView.inventoryVersion).toBeGreaterThan(invVersionBefore);
    expect(refreshedView.candidates).toHaveLength(1);
    const aiCandidate = refreshedView.candidates[0]!;
    expect(aiCandidate.ingredients[0]).toMatchObject({
      foodId: SEED_IDS.foods.tomato,
      requiredQuantity: '500',
      availableQuantity: '300',
      missingQuantity: '200',
      availability: 'INSUFFICIENT'
    });

    // Step 5: Mid-flight grant revocation by User B while provider is waiting -> 422, zero candidates
    aiProvider.setHandler(async () => {
      const latestGrants = await userB.client.listProfileGrants();
      await userB.client.setProfileGrant(groupA.groupId, {
        granted: false,
        expectedVersion: latestGrants.profileVersion
      });
      return {
        status: 'OK',
        candidates: [
          {
            sourceKind: 'AI',
            fallbackRecipeVersionId: null,
            title: 'Món không được phép lộ',
            baseServings: '2',
            ingredients: [{ name: 'Cà chua', quantity: '200', unitCode: 'g' }],
            steps: ['Nấu chín.']
          }
        ]
      };
    });

    let errRevokedMidFlight: ApiHttpError | null = null;
    try {
      await userA.client.suggestRecipes(groupA.groupId, {
        dinerIds: [userA.accountId, userB.accountId],
        servings: '2',
        cookDate: '2026-11-20',
        prioritizeExpiry: true
      });
    } catch (e) {
      errRevokedMidFlight = e as ApiHttpError;
    }
    expect(errRevokedMidFlight).toBeInstanceOf(ApiHttpError);
    expect(errRevokedMidFlight?.status).toBe(422);
    expect(errRevokedMidFlight?.code).toBe('DINER_CONSTRAINTS_UNAVAILABLE');

    // Step 6: Re-grant A27 so R4 saveCandidate can re-validate and save to User A's personal scope
    const grantsForRegrant = await userB.client.listProfileGrants();
    await userB.client.setProfileGrant(groupA.groupId, {
      granted: true,
      expectedVersion: grantsForRegrant.profileVersion
    });

    const saved1 = await userA.client.saveCandidate(groupA.groupId, {
      candidateId: aiCandidate.candidateId,
      confirmed: true
    });
    expect(saved1.scopeId).toBe(userA.personalScopeId);
    expect(saved1.title).toBe('Cà chua nướng sốt dầu ô liu');

    // Idempotent second save returns the exact same personal recipeId
    const saved2 = await userA.client.saveCandidate(groupA.groupId, {
      candidateId: aiCandidate.candidateId,
      confirmed: true
    });
    expect(saved2.recipeId).toBe(saved1.recipeId);

    // Step 7: R5/R6/R7 isolation between Group A and Group B + no favorite duplication across scopes
    const popMarkA = await userA.client.setRecipePopular(groupA.groupId, roastedTomatoRecipeId, {
      marked: true,
      expectedVersion: null
    });
    expect(popMarkA.marked).toBe(true);
    expect(popMarkA.version).toBe(1);

    const popularInA = await userA.client.listRecipeCollection(groupA.groupId, {
      kind: 'POPULAR'
    });
    expect(popularInA.items.map((i) => i.recipeId)).toContain(roastedTomatoRecipeId);

    const popularInB = await userA.client.listRecipeCollection(groupB.groupId, {
      kind: 'POPULAR'
    });
    expect(popularInB.items.map((i) => i.recipeId)).not.toContain(roastedTomatoRecipeId);

    // User A's FAVORITE list is per-account (auto-favorited saved AI recipe) & does not duplicate across scopes
    const favPersonal = await userA.client.listRecipeCollection(userA.personalScopeId, {
      kind: 'FAVORITE'
    });
    const favGroupA = await userA.client.listRecipeCollection(groupA.groupId, {
      kind: 'FAVORITE'
    });
    expect(favPersonal.items.filter((i) => i.recipeId === saved1.recipeId)).toHaveLength(1);
    expect(favGroupA.items.filter((i) => i.recipeId === saved1.recipeId)).toHaveLength(1);

    // User B in Group A must NOT be able to access User A's personal saved recipe (404)
    let errOtherMemberRead: ApiHttpError | null = null;
    try {
      await userB.client.getRecipe(groupA.groupId, saved1.recipeId);
    } catch (e) {
      errOtherMemberRead = e as ApiHttpError;
    }
    expect(errOtherMemberRead?.status).toBe(404);

    // Mark curated recipe favorite and verify it appears once in both Personal and Group A
    const profA = await userA.client.getProfile();
    const favFlag = await userA.client.setRecipeFavorite(groupA.groupId, roastedTomatoRecipeId, {
      marked: true,
      expectedVersion: profA.version
    });
    expect(favFlag.marked).toBe(true);

    // Stale expectedVersion on R6 returns 409 VERSION_CONFLICT
    let errStaleFav: ApiHttpError | null = null;
    try {
      await userA.client.setRecipeFavorite(groupA.groupId, roastedTomatoRecipeId, {
        marked: false,
        expectedVersion: profA.version // stale!
      });
    } catch (e) {
      errStaleFav = e as ApiHttpError;
    }
    expect(errStaleFav?.status).toBe(409);
    expect(errStaleFav?.code).toBe('VERSION_CONFLICT');

    // Step 8: UI-13 R1/R2 search & servings scaling + read-only I06 previewUse (no ledger write)
    const searchA = await userA.client.searchRecipes(groupA.groupId, {
      q: 'Cà chua nướng',
      useInventory: true,
      servings: '2',
      cookDate: '2026-11-20'
    });
    expect(searchA.inventoryCheckStatus).toBe('COMPLETED');
    expect(searchA.items.some((r) => r.recipeId === roastedTomatoRecipeId)).toBe(true);

    const detailScaled = await userA.client.getRecipe(groupA.groupId, roastedTomatoRecipeId, {
      servings: '4',
      cookDate: '2026-11-20'
    });
    expect(detailScaled.servings).toBe('4');
    expect(detailScaled.ingredients[0]).toMatchObject({
      foodId: SEED_IDS.foods.tomato,
      requiredQuantity: '1000',
      availableQuantity: '300',
      missingQuantity: '700'
    });

    const usePreview = await userA.client.previewUse(groupA.groupId, {
      needs: [
        {
          foodId: SEED_IDS.foods.tomato,
          quantity: '250',
          conversionId: SEED_IDS.conversions.gToG
        }
      ]
    });
    expect(usePreview.allocations.length).toBeGreaterThanOrEqual(2);
    // Confirm read-only: no stock change recorded
    const afterPreviewLots = await userA.client.listLots(groupA.groupId);
    const nonExpiredTotal = afterPreviewLots.items
      .filter((l) => l.state !== 'EXPIRED')
      .reduce((acc, l) => acc + Number(l.quantity), 0);
    expect(nonExpiredTotal).toBe(300);
  });
});
