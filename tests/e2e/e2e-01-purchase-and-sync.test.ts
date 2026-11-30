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
  ApiNetworkError,
  type ApiClientHooks,
  type ChangeReceiptDto,
  type FetchLike,
  type IdempotentResponseDto,
  type PurchaseCommandDto,
  type ShoppingListViewDto
} from '../../src/presentation/web/client/api-client.js';
import { executeUf05Recovery } from '../../src/presentation/web/client/shell.js';
import {
  listStatusLabel,
  periodTypeLabel,
  validateCreateListDraft,
  validatePositiveDecimalInput,
  validateShoppingPeriod
} from '../../src/presentation/web/client/ui-05-lists.js';
import {
  ShoppingListPoller,
  UI_LIST_POLL_INTERVAL_MS
} from '../../src/presentation/web/client/ui-06-list-detail.js';
import {
  PurchaseSubmissionController,
  validatePurchaseDraft
} from '../../src/presentation/web/client/ui-07-purchase-dialog.js';
import {
  lotStateLabel,
  validateManualLotDraft
} from '../../src/presentation/web/client/ui-08-inventory.js';
import {
  validateNonNegativeDecimalInput,
  validateReasonNote
} from '../../src/presentation/web/client/ui-09-stock-change.js';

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

describe('T-17: Giao diện Danh sách, Mua & Kho (UI-05 → UI-09) & E2E-01', () => {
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

  it('serves compiled UI-05..UI-09 client modules and responsive CSS from same-origin Express', async () => {
    const distClientDir = path.resolve(process.cwd(), 'dist/presentation/web/client');
    const expectedModules = [
      'ui-05-lists.js',
      'ui-06-list-detail.js',
      'ui-07-purchase-dialog.js',
      'ui-08-inventory.js',
      'ui-09-stock-change.js',
      'shell.js',
      'api-client.js'
    ];

    for (const fileName of expectedModules) {
      expect(fs.existsSync(path.join(distClientDir, fileName))).toBe(true);
      const res = await request(app).get(`/client/${fileName}`).expect(200);
      expect(res.headers['content-type']).toMatch(/javascript/);
    }

    const cssRes = await request(app).get('/styles.css').expect(200);
    expect(cssRes.text).toContain('@media(max-width:600px)');
    expect(cssRes.text).toContain('min-height:44px');
  });

  it('validates UI-05..UI-09 pure form & boundary helpers (slide 08)', () => {
    // UI-05 period & quantity boundaries
    expect(validateShoppingPeriod('DAY', '2026-11-25', '2026-11-25')).toBeNull();
    expect(validateShoppingPeriod('DAY', '2026-11-25', '2026-11-26')).not.toBeNull();
    expect(validateShoppingPeriod('WEEK', '2026-11-25', '2026-12-01')).toBeNull(); // 7 days
    expect(validateShoppingPeriod('WEEK', '2026-11-25', '2026-12-02')).not.toBeNull(); // 8 days

    expect(validatePositiveDecimalInput('0')).not.toBeNull();
    expect(validatePositiveDecimalInput('-5')).not.toBeNull();
    expect(validatePositiveDecimalInput('1e3')).not.toBeNull();
    expect(validatePositiveDecimalInput('1.1234567890123')).not.toBeNull(); // 13 decimals
    expect(validatePositiveDecimalInput('1.123456789012')).toBeNull(); // 12 decimals

    expect(listStatusLabel('SHOPPING')).toBe('Đang mua');
    expect(periodTypeLabel('WEEK')).toBe('Tuần');
    expect(
      validateCreateListDraft({
        name: ' ',
        periodType: 'DAY',
        startDate: '2026-11-25',
        endDate: '2026-11-25',
        items: []
      }).valid
    ).toBe(false);

    // UI-07 purchase draft
    expect(
      validatePurchaseDraft({
        actualQuantity: '300',
        conversionId: SEED_IDS.conversions.gToG,
        expiryDate: '',
        storageLocation: 'Ngăn mát',
        confirmExcess: false
      }).fieldErrors.expiryDate
    ).toBeDefined();

    // UI-08 manual lot draft & state labels
    expect(
      validateManualLotDraft({
        foodId: '',
        enteredName: 'Cà chua',
        quantity: '500',
        conversionId: SEED_IDS.conversions.gToG,
        expiryDate: '2026-11-30',
        storageLocation: 'Ngăn mát'
      }).fieldErrors.foodId
    ).toBeDefined();
    expect(lotStateLabel('EXPIRING')).toBe('Sắp hết hạn');

    // UI-09 non-negative balance & reason note
    expect(validateNonNegativeDecimalInput('0')).toBeNull();
    expect(validateNonNegativeDecimalInput('-1')).not.toBeNull();
    expect(validateReasonNote('   ')).not.toBeNull();
    expect(validateReasonNote('Kiểm kê thực tế')).toBeNull();
  });

  it('UI-06 ShoppingListPoller: enforces 2000ms default, single in-flight, hidden pause, auth stop (401/403/404), stale mark, and dirty form protection', async () => {
    expect(UI_LIST_POLL_INTERVAL_MS).toBe(2000);

    const makeListView = (version: number): ShoppingListViewDto => ({
      listId: 'list-1',
      scopeId: 'scope-1',
      name: 'Chợ cuối tuần',
      periodType: 'WEEK',
      startDate: '2026-11-25',
      endDate: '2026-11-30',
      status: 'DRAFT',
      version,
      items: [],
      capturedAt: `2026-11-25T05:00:0${version}.000Z`
    });

    // 1. Single in-flight request & hidden tab skip
    let resolvePending!: (v: ShoppingListViewDto) => void;
    let fetchCalls = 0;
    let hidden = false;
    let dirty = false;
    let currentVersion = 1;
    const receivedVersions: number[] = [];
    const conflictVersions: number[] = [];
    let staleCount = 0;
    const stoppedStatuses: number[] = [];

    const poller = new ShoppingListPoller({
      intervalMs: 2000,
      isHidden: () => hidden,
      isFormDirty: () => dirty,
      getCurrentVersion: () => currentVersion,
      fetchList: () => {
        fetchCalls += 1;
        if (fetchCalls === 1) {
          return new Promise<ShoppingListViewDto>((resolve) => {
            resolvePending = resolve;
          });
        }
        if (fetchCalls === 2) {
          return Promise.resolve(makeListView(3));
        }
        if (fetchCalls === 3) {
          return Promise.reject(new ApiNetworkError('Offline'));
        }
        return Promise.reject(
          new ApiHttpError(404, { code: 'NOT_FOUND', message: 'Không tìm thấy.' })
        );
      },
      onData: (l) => {
        currentVersion = l.version;
        receivedVersions.push(l.version);
      },
      onConflictDuringEdit: (incoming) => {
        conflictVersions.push(incoming.version);
      },
      onStale: () => {
        staleCount += 1;
      },
      onStoppedByAuth: (status) => {
        stoppedStatuses.push(status);
      }
    });

    // Start first tick (in-flight), second tick while in-flight must be ignored
    const firstTick = poller.tick();
    expect(poller.isInFlight).toBe(true);
    await poller.tick();
    expect(fetchCalls).toBe(1);

    resolvePending(makeListView(2));
    await firstTick;
    expect(receivedVersions).toEqual([2]);
    expect(currentVersion).toBe(2);

    // Hidden tab must skip tick completely
    hidden = true;
    await poller.tick();
    expect(fetchCalls).toBe(1);
    hidden = false;

    // Dirty form must NOT overwrite data; triggers conflict callback on newer version
    dirty = true;
    await poller.tick();
    expect(fetchCalls).toBe(2);
    expect(receivedVersions).toEqual([2]);
    expect(conflictVersions).toEqual([3]);
    dirty = false;

    // Network error marks stale without permanently stopping
    await poller.tick();
    expect(staleCount).toBe(1);
    expect(poller.isStopped).toBe(false);

    // 404 stops poller permanently; subsequent tick does nothing
    await poller.tick();
    expect(stoppedStatuses).toEqual([404]);
    expect(poller.isStopped).toBe(true);
    await poller.tick();
    expect(fetchCalls).toBe(4);
  });

  it('E2E-01 (DB-T04/05/06 & UF-01): 500 g -> partial purchase 300 g key K -> open 200 g + 1 lot 300 g -> replay K returns 200 same receipt -> changed body returns 409 -> revoked membership returns 404 + UF-05', async () => {
    const leaderTab = createTabClient(app);
    const rejectedEvents: { status: 403 | 404; path: string }[] = [];
    const memberTab = createTabClient(app, {
      onAccessRejected: (status, reqPath) => {
        rejectedEvents.push({ status, path: reqPath });
      }
    });

    await leaderTab.register({
      displayName: 'Trưởng E2E01',
      username: 'leader_e2e01',
      email: 'leader.e2e01@example.invalid',
      password: 'ValidPassword123!',
      confirmPassword: 'ValidPassword123!'
    });
    const memberReg = await memberTab.register({
      displayName: 'Thành viên E2E01',
      username: 'member_e2e01',
      email: 'member.e2e01@example.invalid',
      password: 'ValidPassword123!',
      confirmPassword: 'ValidPassword123!'
    });

    await leaderTab.login({ identifier: 'leader_e2e01', password: 'ValidPassword123!' });
    const memberSession = await memberTab.login({
      identifier: 'member_e2e01',
      password: 'ValidPassword123!'
    });

    // Leader creates group and adds member
    const group = await leaderTab.createGroup({ name: 'Gia đình E2E01' });
    const inv = await leaderTab.inviteMember(group.groupId, {
      recipientIdentifier: 'member_e2e01',
      expectedVersion: group.version
    });
    if (!('invitationId' in inv)) {
      throw new Error('Expected invitation');
    }
    await memberTab.respondInvitation(inv.invitationId, {
      decision: 'ACCEPT',
      expectedVersion: inv.version
    });

    const memberScopes = await memberTab.listScopes();
    await memberTab.switchScope({
      scopeId: group.groupId,
      expectedVersion: memberScopes.profileVersion
    });

    // S03: Create shopping list with 500 g Tomato
    const created = await leaderTab.createShoppingList(group.groupId, {
      name: 'Chợ cuối tuần E2E01',
      periodType: 'WEEK',
      startDate: '2026-11-25',
      endDate: '2026-11-30',
      items: [
        {
          foodId: SEED_IDS.foods.tomato,
          enteredName: 'Cà chua',
          quantity: '500',
          conversionId: SEED_IDS.conversions.gToG
        }
      ]
    });

    const listBefore = await memberTab.getShoppingList(group.groupId, created.listId);
    expect(listBefore.items).toHaveLength(1);
    const tomatoItem = listBefore.items[0]!;

    // S10: Leader assigns item to Member
    await leaderTab.assignShoppingItem(group.groupId, created.listId, tomatoItem.itemId, {
      expectedListVersion: listBefore.version,
      expectedItemVersion: tomatoItem.version,
      assigneeId: memberReg.accountId
    });
    const listAssigned = await memberTab.getShoppingList(group.groupId, created.listId);
    const assignedItem = listAssigned.items[0]!;
    expect(assignedItem.assignedTo).toBe(memberReg.accountId);

    // S11 via PurchaseSubmissionController: simulate lost network response AFTER server commits!
    const fixedKey = 'e2e01-purchase-key-K';
    let firstAttempt = true;
    let firstServerReceipt: IdempotentResponseDto<ChangeReceiptDto> | null = null;

    const flakyConfirmApi: Pick<ApiClient, 'confirmPurchase'> = {
      confirmPurchase: async (sId, lId, cmd, key) => {
        const realRes = await memberTab.confirmPurchase(sId, lId, cmd, key);
        if (firstAttempt) {
          firstAttempt = false;
          firstServerReceipt = realRes;
          // Simulate response lost in transit after commit
          throw new ApiNetworkError('Mất kết nối sau khi máy chủ đã ghi nhận.');
        }
        return realRes;
      }
    };

    const purchaseCtrl = new PurchaseSubmissionController(flakyConfirmApi, () => fixedKey);
    const purchaseCmd: PurchaseCommandDto = {
      expectedListVersion: listAssigned.version,
      itemId: assignedItem.itemId,
      expectedItemVersion: assignedItem.version,
      actualQuantity: '300',
      conversionId: SEED_IDS.conversions.gToG,
      expiryDate: '2026-11-30',
      storageLocation: 'Ngăn mát',
      confirmExcess: false,
      confirmed: true
    };

    // Attempt 1: server committed 201, client sees ambiguous network error & locks key+payload
    const outcome1 = await purchaseCtrl.submit(group.groupId, created.listId, purchaseCmd);
    expect(outcome1.kind).toBe('AMBIGUOUS_NETWORK');
    expect(purchaseCtrl.hasAmbiguousPending).toBe(true);
    expect(purchaseCtrl.currentKey).toBe(fixedKey);
    expect(firstServerReceipt).not.toBeNull();
    expect(firstServerReceipt!.status).toBe(201);
    expect(firstServerReceipt!.replayed).toBe(false);

    // Attempt 2 (retry): sends identical key K + locked payload -> 200 Idempotency-Replayed: true, same receipt!
    const outcome2 = await purchaseCtrl.submit(group.groupId, created.listId, purchaseCmd);
    expect(outcome2.kind).toBe('SUCCESS');
    if (outcome2.kind !== 'SUCCESS') {
      throw new Error('Expected replay success');
    }
    expect(outcome2.result.status).toBe(200);
    expect(outcome2.result.replayed).toBe(true);
    expect(outcome2.result.data).toEqual(firstServerReceipt!.data);

    // Verify S02: open item reduced to 200 g, purchased item 300 g linked to created lot
    const listAfter = await memberTab.getShoppingList(group.groupId, created.listId);
    expect(listAfter.status).toBe('SHOPPING');
    const openItems = listAfter.items.filter((i) => i.purchaseState === 'UNPURCHASED');
    const boughtItems = listAfter.items.filter((i) => i.purchaseState === 'PURCHASED');
    expect(openItems).toHaveLength(1);
    expect(Number(openItems[0]!.quantity)).toBe(200);
    expect(boughtItems).toHaveLength(1);
    expect(Number(boughtItems[0]!.quantity)).toBe(300);

    // Verify I01/I02: exactly 1 lot of 300 g exists in inventory (no duplicate from replay)
    const lotsPage = await memberTab.listLots(group.groupId, { q: 'ca chua' });
    expect(lotsPage.items).toHaveLength(1);
    const createdLot = lotsPage.items[0]!;
    expect(createdLot.lotId).toBe(outcome2.result.data.lines[0]!.lotId);
    expect(Number(createdLot.quantity)).toBe(300);

    // Same key K with changed quantity (250 g) -> 409 IDEMPOTENCY_MISMATCH
    await expect(
      memberTab.confirmPurchase(
        group.groupId,
        created.listId,
        { ...purchaseCmd, actualQuantity: '250' },
        fixedKey
      )
    ).rejects.toMatchObject({ status: 409, code: 'IDEMPOTENCY_MISMATCH' });

    // Revoke membership (A16) BEFORE another retry with key K -> uniform 404 before receipt!
    const latestGroup = await leaderTab.getGroup(group.groupId);
    await leaderTab.removeGroupMember(group.groupId, memberReg.accountId, latestGroup.version);

    rejectedEvents.length = 0;
    await expect(
      memberTab.confirmPurchase(group.groupId, created.listId, purchaseCmd, fixedKey)
    ).rejects.toMatchObject({ status: 404 });
    await expect(
      memberTab.getShoppingList(group.groupId, created.listId)
    ).rejects.toMatchObject({ status: 404 });
    await expect(memberTab.getLot(group.groupId, createdLot.lotId)).rejects.toMatchObject({
      status: 404
    });
    expect(rejectedEvents.length).toBeGreaterThanOrEqual(3);

    // UF-05 recovery switches Member cleanly back to Personal scope
    const uf05 = await executeUf05Recovery(memberTab, {
      account: memberSession.account,
      currentScopeId: group.groupId
    });
    expect(uf05.outcome).toBe('SWITCHED_TO_PERSONAL');
    if (uf05.outcome === 'SWITCHED_TO_PERSONAL') {
      expect(uf05.selection.currentScopeId).toBe(memberReg.personalScopeId);
    }
  });

  it('UI-08 & UI-09 client API integration: I04 manual add, I01–I03, I05 edit, I06→I07 FEFO use, I08 discard, I09 correction, I10–I11', async () => {
    const userTab = createTabClient(app);
    const reg = await userTab.register({
      displayName: 'Người dùng Kho UI08',
      username: 'user_ui08_09',
      email: 'user.ui08@example.invalid',
      password: 'ValidPassword123!',
      confirmPassword: 'ValidPassword123!'
    });
    await userTab.login({ identifier: 'user_ui08_09', password: 'ValidPassword123!' });
    const scopeId = reg.personalScopeId;

    // I04: Add manual lot 500 g Tomato
    const addRes = await userTab.addLot(
      scopeId,
      {
        foodId: SEED_IDS.foods.tomato,
        enteredName: 'Cà chua hữu cơ',
        quantity: '500',
        conversionId: SEED_IDS.conversions.gToG,
        expiryDate: '2026-11-30',
        storageLocation: 'Ngăn mát'
      },
      'ui08-manual-lot-1'
    );
    expect(addRes.status).toBe(201);
    const lotId = addRes.data.lines[0]!.lotId;

    // I01 unaccented search + I02 detail + I03 storage guide (referenceOnly)
    const found = await userTab.listLots(scopeId, { q: 'ca chua huu co' });
    expect(found.items.some((l) => l.lotId === lotId)).toBe(true);

    const detail = await userTab.getLot(scopeId, lotId);
    expect(Number(detail.quantity)).toBe(500);

    const guide = await userTab.getStorageGuide(scopeId, lotId);
    expect(guide.referenceOnly).toBe(true);

    // I05 edit location
    const edited = await userTab.editLot(scopeId, lotId, {
      expectedVersion: detail.version,
      expiryDate: '2026-11-29',
      storageLocation: 'Ngăn rau củ'
    });
    expect(edited.storageLocation).toBe('Ngăn rau củ');
    expect(edited.version).toBe(detail.version + 1);

    // I06 previewUse -> I07 confirmUse (-200 g)
    const proposal = await userTab.previewUse(scopeId, {
      needs: [
        {
          foodId: SEED_IDS.foods.tomato,
          quantity: '200',
          conversionId: SEED_IDS.conversions.gToG
        }
      ]
    });
    expect(proposal.allocations).toHaveLength(1);
    expect(Number(proposal.allocations[0]!.quantity)).toBe(200);

    const useRes = await userTab.confirmUse(
      scopeId,
      {
        allocations: proposal.allocations,
        expectedInventoryVersion: proposal.inventoryVersion,
        confirmed: true
      },
      'ui09-use-1'
    );
    expect(useRes.status).toBe(201);

    // I08 discard (-100 g OTHER_DISCARD)
    const afterUse = await userTab.getLot(scopeId, lotId);
    expect(Number(afterUse.quantity)).toBe(300);

    const discardRes = await userTab.discardLots(
      scopeId,
      {
        allocations: [
          { lotId, expectedLotVersion: afterUse.version, quantity: '100' }
        ],
        reason: 'OTHER_DISCARD',
        reasonNote: 'Dập nát một phần',
        confirmed: true
      },
      'ui09-discard-1'
    );
    expect(discardRes.status).toBe(201);

    // I09 correction (targetBalance = 250 g, i.e., +50 g)
    const afterDiscard = await userTab.getLot(scopeId, lotId);
    expect(Number(afterDiscard.quantity)).toBe(200);

    const corrRes = await userTab.correctLot(
      scopeId,
      {
        lotId,
        expectedVersion: afterDiscard.version,
        targetBalance: '250',
        reasonNote: 'Cân lại thực tế còn 250 g',
        confirmed: true
      },
      'ui09-corr-1'
    );
    expect(corrRes.status).toBe(201);

    // I10 verify receipt + I11 list lot changes
    const verified = await userTab.getStockChange(scopeId, corrRes.data.changeId);
    expect(verified.changeId).toBe(corrRes.data.changeId);

    const history = await userTab.listLotChanges(scopeId, lotId);
    expect(history.total).toBe(4); // MANUAL_IN, USE, OTHER_DISCARD, CORRECTION
    expect(history.items).toHaveLength(4);

    const finalLot = await userTab.getLot(scopeId, lotId);
    expect(Number(finalLot.quantity)).toBe(250);
  });
});
