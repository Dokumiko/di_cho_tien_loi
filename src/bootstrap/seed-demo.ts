import fs from 'node:fs';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import argon2 from 'argon2';
import type { Pool, PoolClient } from 'pg';
import { runMigrations } from '../adapters/sql/migrator.js';
import { createPgPool, verifyDatabaseUtf8 } from '../adapters/sql/pool.js';
import { SEED_IDS, seedDatabase } from '../adapters/sql/seed.js';
import { loadConfig } from './config.js';

/**
 * Standalone, idempotent demo data seeder for local development (`dichotienloi_dev`).
 * NEVER called automatically by `seedDatabase()` or the test suite.
 * Refuses to run against any `*_test` database.
 */

// ponytail: mật khẩu dễ nhớ = tên đăng nhập + "123", chỉ dùng cho DB dev (đã chặn DB *_test).
export const DEMO_ADMIN_PASSWORD = 'admin123';
export const demoPassword = (username: string): string => `${username}123`;

export const DEMO_IDS = Object.freeze({
  accounts: {
    minhAnh: 'd1000000-0000-4000-8000-000000000001',
    quocBao: 'd1000000-0000-4000-8000-000000000002',
    lanPhuong: 'd1000000-0000-4000-8000-000000000003'
  },
  scopes: {
    minhAnhPersonal: 'd2000000-0000-4000-8000-000000000001',
    quocBaoPersonal: 'd2000000-0000-4000-8000-000000000002',
    lanPhuongPersonal: 'd2000000-0000-4000-8000-000000000003',
    familyGroup: 'd2000000-0000-4000-8000-000000000010'
  },
  invitations: {
    lanPhuongPending: 'd3000000-0000-4000-8000-000000000001'
  },
  constraints: {
    minhAnhShellfish: 'd4000000-0000-4000-8000-000000000001',
    minhAnhNoSpicy: 'd4000000-0000-4000-8000-000000000002',
    quocBaoPeanut: 'd4000000-0000-4000-8000-000000000003',
    lanPhuongVegetarian: 'd4000000-0000-4000-8000-000000000004',
    lanPhuongFreeText: 'd4000000-0000-4000-8000-000000000005'
  },
  lists: {
    familyWeekendShopping: 'd5000000-0000-4000-8000-000000000001',
    familyNextWeekDraft: 'd5000000-0000-4000-8000-000000000002',
    familyEarlyWeekDone: 'd5000000-0000-4000-8000-000000000003',
    personalBreakfastShopping: 'd5000000-0000-4000-8000-000000000004'
  },
  items: {
    wkBeef: 'd5100000-0000-4000-8000-000000000001',
    wkBroccoli: 'd5100000-0000-4000-8000-000000000002',
    wkTofu: 'd5100000-0000-4000-8000-000000000003',
    wkPorkRibsBought: 'd5100000-0000-4000-8000-000000000004',
    wkFreeTextMamRuoc: 'd5100000-0000-4000-8000-000000000005',
    draftSalmon: 'd5100000-0000-4000-8000-000000000006',
    draftCarrot: 'd5100000-0000-4000-8000-000000000007',
    donePorkBelly: 'd5100000-0000-4000-8000-000000000008',
    doneTomato: 'd5100000-0000-4000-8000-000000000009',
    persMilk: 'd5100000-0000-4000-8000-000000000010',
    persEgg: 'd5100000-0000-4000-8000-000000000011'
  },
  lots: {
    famPorkBellyValid: 'd6000000-0000-4000-8000-000000000001',
    famPorkRibsValid: 'd6000000-0000-4000-8000-000000000002',
    famTomatoExpiring: 'd6000000-0000-4000-8000-000000000003',
    famEggExpiring: 'd6000000-0000-4000-8000-000000000004',
    famSpinachExpired: 'd6000000-0000-4000-8000-000000000005',
    famSalmonDiscarded: 'd6000000-0000-4000-8000-000000000006',
    famTofuUsedUp: 'd6000000-0000-4000-8000-000000000007',
    famRiceValid: 'd6000000-0000-4000-8000-000000000008',
    persMilkExpiring: 'd6000000-0000-4000-8000-000000000009',
    persCarrotValid: 'd6000000-0000-4000-8000-000000000010',
    persMushroomExpired: 'd6000000-0000-4000-8000-000000000011',
    persEggValid: 'd6000000-0000-4000-8000-000000000012'
  },
  changes: {
    famPurchaseEarlyWeek: 'd7000000-0000-4000-8000-000000000001',
    famPurchasePorkRibs: 'd7000000-0000-4000-8000-000000000002',
    famManualStockIn: 'd7000000-0000-4000-8000-000000000003',
    famUseDinner1: 'd7000000-0000-4000-8000-000000000004',
    famUseLunch2: 'd7000000-0000-4000-8000-000000000005',
    famDiscardExpiredSalmon: 'd7000000-0000-4000-8000-000000000006',
    famUseTofuAll: 'd7000000-0000-4000-8000-000000000007',
    persManualStockIn: 'd7000000-0000-4000-8000-000000000008',
    persUseMilk: 'd7000000-0000-4000-8000-000000000009',
    persDiscardOtherCarrot: 'd7000000-0000-4000-8000-000000000010'
  },
  plans: {
    familyWeekConfirmed: 'd8000000-0000-4000-8000-000000000001',
    personalDayDraft: 'd8000000-0000-4000-8000-000000000002'
  },
  slots: {
    famTodayLunch: 'd8100000-0000-4000-8000-000000000001',
    famTodayDinner: 'd8100000-0000-4000-8000-000000000002',
    famTomorrowLunch: 'd8100000-0000-4000-8000-000000000003',
    persTomorrowLunch: 'd8100000-0000-4000-8000-000000000004'
  },
  dishes: {
    famDish1: 'd8200000-0000-4000-8000-000000000001',
    famDish2: 'd8200000-0000-4000-8000-000000000002',
    famDish3: 'd8200000-0000-4000-8000-000000000003',
    persDish1: 'd8200000-0000-4000-8000-000000000004'
  },
  notifications: {
    invitationLanPhuong: 'd9000000-0000-4000-8000-000000000001',
    assignmentQuocBao: 'd9000000-0000-4000-8000-000000000002',
    expiryFamilyTomato: 'd9000000-0000-4000-8000-000000000003'
  },
  moderation: {
    freeTextShoppingItem: 'da000000-0000-4000-8000-000000000001',
    freeTextConstraint: 'da000000-0000-4000-8000-000000000002'
  }
});

function demoRequestHash(seedKey: string): string {
  return createHash('sha256').update(`demo-seed:${seedKey}`).digest('hex');
}

function getVnDateString(offsetDays: number): string {
  const now = new Date();
  const vnParts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Ho_Chi_Minh',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).formatToParts(now);

  const year = Number(vnParts.find((p) => p.type === 'year')?.value ?? '2026');
  const month = Number(vnParts.find((p) => p.type === 'month')?.value ?? '1');
  const day = Number(vnParts.find((p) => p.type === 'day')?.value ?? '1');

  const d = new Date(Date.UTC(year, month - 1, day + offsetDays));
  return d.toISOString().slice(0, 10);
}

function getIsoOffsetDays(offsetDays: number, hourUtc = 3): string {
  const now = new Date();
  const d = new Date(now.getTime() + offsetDays * 86_400_000);
  d.setUTCHours(hourUtc, 0, 0, 0);
  return d.toISOString();
}

export function assertNotTestDatabase(databaseUrl: string): string {
  const parsed = new URL(databaseUrl);
  const dbName = parsed.pathname.replace(/^\//, '');
  if (!dbName) {
    throw new Error('DATABASE_URL không chứa tên cơ sở dữ liệu hợp lệ.');
  }
  if (dbName.toLowerCase().endsWith('_test')) {
    throw new Error(
      `Từ chối chạy script seed demo trên cơ sở dữ liệu kiểm thử "${dbName}". Chỉ chạy trên DB phát triển (ví dụ: dichotienloi_dev).`
    );
  }
  return dbName;
}

async function seedDemoInClient(client: PoolClient): Promise<void> {

  const today = getVnDateString(0);
  const plus1 = getVnDateString(1);
  const plus2 = getVnDateString(2);
  const plus5 = getVnDateString(5);
  const plus6 = getVnDateString(6);
  const plus7 = getVnDateString(7);
  const plus8 = getVnDateString(8);
  const plus10 = getVnDateString(10);
  const plus13 = getVnDateString(13);
  const plus60 = getVnDateString(60);
  const minus1 = getVnDateString(-1);
  const minus2 = getVnDateString(-2);
  const minus3 = getVnDateString(-3);

  // 1. Demo USER accounts + personal DATA_SCOPE + USER_PROFILE
  const users: ReadonlyArray<{
    accountId: string;
    scopeId: string;
    username: string;
    email: string;
    displayName: string;
    lastScopeId: string;
  }> = [
    {
      accountId: DEMO_IDS.accounts.minhAnh,
      scopeId: DEMO_IDS.scopes.minhAnhPersonal,
      username: 'truongnhom',
      email: 'truongnhom@dichotienloi.local',
      displayName: 'Nguyễn Minh Anh',
      lastScopeId: DEMO_IDS.scopes.familyGroup
    },
    {
      accountId: DEMO_IDS.accounts.quocBao,
      scopeId: DEMO_IDS.scopes.quocBaoPersonal,
      username: 'thanhvien',
      email: 'thanhvien@dichotienloi.local',
      displayName: 'Trần Quốc Bảo',
      lastScopeId: DEMO_IDS.scopes.familyGroup
    },
    {
      accountId: DEMO_IDS.accounts.lanPhuong,
      scopeId: DEMO_IDS.scopes.lanPhuongPersonal,
      username: 'canhan',
      email: 'canhan@dichotienloi.local',
      displayName: 'Lê Lan Phương',
      lastScopeId: DEMO_IDS.scopes.lanPhuongPersonal
    }
  ];

  for (const u of users) {
    const passwordHash = await argon2.hash(demoPassword(u.username), { type: argon2.argon2id });
    // Cập nhật cả DB demo cũ (tên/mật khẩu trước đây) sang tài khoản dễ nhớ.
    await client.query(
      `INSERT INTO account (
         account_id, username, email, password_hash, system_role, status, version_no
       ) VALUES ($1, $2, $3, $4, 'USER', 'ACTIVE', 1)
       ON CONFLICT (account_id) DO UPDATE
         SET username = EXCLUDED.username, email = EXCLUDED.email, password_hash = EXCLUDED.password_hash`,
      [u.accountId, u.username, u.email, passwordHash]
    );

    await client.query(
      `INSERT INTO data_scope (scope_id, scope_type, personal_owner_id, inventory_version, version_no)
       VALUES ($1, 'PERSONAL', $2, 1, 1)
       ON CONFLICT (scope_id) DO NOTHING`,
      [u.scopeId, u.accountId]
    );
  }

  // 2. Family group scope + family_group + group_member + pending invitation
  await client.query(
    `INSERT INTO data_scope (scope_id, scope_type, personal_owner_id, inventory_version, version_no)
     VALUES ($1, 'GROUP', NULL, 1, 1)
     ON CONFLICT (scope_id) DO NOTHING`,
    [DEMO_IDS.scopes.familyGroup]
  );

  await client.query(
    `INSERT INTO family_group (group_id, name, description, status, created_by, version_no)
     VALUES ($1, 'Gia đình Minh Anh', 'Nhóm đi chợ, quản lý tủ lạnh và thực đơn hằng tuần của gia đình.', 'ACTIVE', $2, 1)
     ON CONFLICT (group_id) DO NOTHING`,
    [DEMO_IDS.scopes.familyGroup, DEMO_IDS.accounts.minhAnh]
  );

  await client.query(
    `INSERT INTO group_member (group_id, account_id, membership_status, is_leader, version_no)
     VALUES
       ($1, $2, 'ACTIVE', TRUE, 1),
       ($1, $3, 'ACTIVE', FALSE, 1)
     ON CONFLICT (group_id, account_id) DO NOTHING`,
    [DEMO_IDS.scopes.familyGroup, DEMO_IDS.accounts.minhAnh, DEMO_IDS.accounts.quocBao]
  );

  // User profiles (inserted after familyGroup scope exists so last_scope_id FK succeeds)
  for (const u of users) {
    await client.query(
      `INSERT INTO user_profile (
         account_id, display_name, last_scope_id, constraints_confirmed_at, version_no
       ) VALUES ($1, $2, $3, NOW(), 1)
       ON CONFLICT (account_id) DO NOTHING`,
      [u.accountId, u.displayName, u.lastScopeId]
    );
  }

  await client.query(
    `INSERT INTO group_invitation (
       invitation_id, group_id, recipient_id, invited_by, status, sent_at, expires_at, version_no
     ) VALUES ($1, $2, $3, $4, 'PENDING', $5::timestamptz, $6::timestamptz, 1)
     ON CONFLICT (invitation_id) DO NOTHING`,
    [
      DEMO_IDS.invitations.lanPhuongPending,
      DEMO_IDS.scopes.familyGroup,
      DEMO_IDS.accounts.lanPhuong,
      DEMO_IDS.accounts.minhAnh,
      getIsoOffsetDays(-1, 2),
      getIsoOffsetDays(6, 2)
    ]
  );

  // 3. Dietary/allergy constraints + PROFILE_SCOPE_GRANT ([BT-R01])
  const userConstraints: ReadonlyArray<
    readonly [string, string, string | null, string | null, 'HARD' | 'SOFT']
  > = [
    [DEMO_IDS.constraints.minhAnhShellfish, DEMO_IDS.accounts.minhAnh, SEED_IDS.rules.allergyShellfish, null, 'HARD'],
    [DEMO_IDS.constraints.minhAnhNoSpicy, DEMO_IDS.accounts.minhAnh, SEED_IDS.rules.tasteNoSpicy, null, 'SOFT'],
    [DEMO_IDS.constraints.quocBaoPeanut, DEMO_IDS.accounts.quocBao, SEED_IDS.rules.allergyPeanut, null, 'HARD'],
    [DEMO_IDS.constraints.lanPhuongVegetarian, DEMO_IDS.accounts.lanPhuong, SEED_IDS.rules.dietVegetarian, null, 'HARD'],
    [DEMO_IDS.constraints.lanPhuongFreeText, DEMO_IDS.accounts.lanPhuong, null, 'Không ăn hành tỏi ngũ vị tân', 'SOFT']
  ];

  for (const [id, accountId, ruleId, rawText, strength] of userConstraints) {
    await client.query(
      `INSERT INTO user_constraint (constraint_id, account_id, rule_id, raw_text, strength, version_no)
       VALUES ($1, $2, $3, $4, $5, 1)
       ON CONFLICT (constraint_id) DO NOTHING`,
      [id, accountId, ruleId, rawText, strength]
    );
  }

  // Both active family members explicitly grant group access to their dietary profile ([BT-R01])
  await client.query(
    `INSERT INTO profile_scope_grant (account_id, scope_id, granted_at, revoked_at, version_no)
     VALUES
       ($1, $3, NOW(), NULL, 1),
       ($2, $3, NOW(), NULL, 1)
     ON CONFLICT (account_id, scope_id) DO NOTHING`,
    [DEMO_IDS.accounts.minhAnh, DEMO_IDS.accounts.quocBao, DEMO_IDS.scopes.familyGroup]
  );

  // 4. Shopping lists (DRAFT, SHOPPING with assignments, COMPLETED)
  const shoppingLists: ReadonlyArray<
    readonly [string, string, string, string, 'DAY' | 'WEEK', string, string, 'DRAFT' | 'SHOPPING' | 'COMPLETED']
  > = [
    [
      DEMO_IDS.lists.familyWeekendShopping,
      DEMO_IDS.scopes.familyGroup,
      DEMO_IDS.accounts.minhAnh,
      'Đi chợ cuối tuần nhà Minh Anh',
      'WEEK',
      today,
      plus6,
      'SHOPPING'
    ],
    [
      DEMO_IDS.lists.familyNextWeekDraft,
      DEMO_IDS.scopes.familyGroup,
      DEMO_IDS.accounts.quocBao,
      'Dự trù tuần tới',
      'WEEK',
      plus7,
      plus13,
      'DRAFT'
    ],
    [
      DEMO_IDS.lists.familyEarlyWeekDone,
      DEMO_IDS.scopes.familyGroup,
      DEMO_IDS.accounts.minhAnh,
      'Đi chợ đầu tuần',
      'DAY',
      minus3,
      minus3,
      'COMPLETED'
    ],
    [
      DEMO_IDS.lists.personalBreakfastShopping,
      DEMO_IDS.scopes.minhAnhPersonal,
      DEMO_IDS.accounts.minhAnh,
      'Đồ ăn sáng cá nhân',
      'WEEK',
      today,
      plus6,
      'SHOPPING'
    ]
  ];

  for (const [id, scopeId, createdBy, name, periodType, startDate, endDate, status] of shoppingLists) {
    await client.query(
      `INSERT INTO shopping_list (
         list_id, scope_id, created_by, name, period_type, start_date, end_date, status, is_hidden, version_no
       ) VALUES ($1, $2, $3, $4, $5, $6::date, $7::date, $8, FALSE, 1)
       ON CONFLICT (list_id) DO NOTHING`,
      [id, scopeId, createdBy, name, periodType, startDate, endDate, status]
    );
  }

  const shoppingItems: ReadonlyArray<{
    itemId: string;
    listId: string;
    foodId: string | null;
    enteredName: string;
    categoryOverrideId: string | null;
    quantity: string;
    conversionId: string;
    assignedTo: string | null;
  }> = [
    // Family SHOPPING list
    {
      itemId: DEMO_IDS.items.wkBeef,
      listId: DEMO_IDS.lists.familyWeekendShopping,
      foodId: SEED_IDS.foods.beef,
      enteredName: 'Thịt bò thăn',
      categoryOverrideId: null,
      quantity: '500.000000',
      conversionId: SEED_IDS.conversions.gToG,
      assignedTo: DEMO_IDS.accounts.quocBao
    },
    {
      itemId: DEMO_IDS.items.wkBroccoli,
      listId: DEMO_IDS.lists.familyWeekendShopping,
      foodId: SEED_IDS.foods.broccoli,
      enteredName: 'Bông cải xanh',
      categoryOverrideId: null,
      quantity: '400.000000',
      conversionId: SEED_IDS.conversions.gToG,
      assignedTo: DEMO_IDS.accounts.minhAnh
    },
    {
      itemId: DEMO_IDS.items.wkTofu,
      listId: DEMO_IDS.lists.familyWeekendShopping,
      foodId: SEED_IDS.foods.tofu,
      enteredName: 'Đậu phụ non',
      categoryOverrideId: null,
      quantity: '300.000000',
      conversionId: SEED_IDS.conversions.gToG,
      assignedTo: null
    },
    {
      itemId: DEMO_IDS.items.wkPorkRibsBought,
      listId: DEMO_IDS.lists.familyWeekendShopping,
      foodId: SEED_IDS.foods.porkRibs,
      enteredName: 'Sườn heo non',
      categoryOverrideId: null,
      quantity: '500.000000',
      conversionId: SEED_IDS.conversions.gToG,
      assignedTo: DEMO_IDS.accounts.minhAnh
    },
    {
      itemId: DEMO_IDS.items.wkFreeTextMamRuoc,
      listId: DEMO_IDS.lists.familyWeekendShopping,
      foodId: null,
      enteredName: 'Mắm ruốc Huế nhà làm',
      categoryOverrideId: SEED_IDS.categories.other,
      quantity: '1.000000',
      conversionId: SEED_IDS.conversions.packToPack,
      assignedTo: DEMO_IDS.accounts.quocBao
    },
    // Family DRAFT list
    {
      itemId: DEMO_IDS.items.draftSalmon,
      listId: DEMO_IDS.lists.familyNextWeekDraft,
      foodId: SEED_IDS.foods.salmon,
      enteredName: 'Cá hồi phi lê',
      categoryOverrideId: null,
      quantity: '300.000000',
      conversionId: SEED_IDS.conversions.gToG,
      assignedTo: null
    },
    {
      itemId: DEMO_IDS.items.draftCarrot,
      listId: DEMO_IDS.lists.familyNextWeekDraft,
      foodId: SEED_IDS.foods.carrot,
      enteredName: 'Cà rốt Đà Lạt',
      categoryOverrideId: null,
      quantity: '500.000000',
      conversionId: SEED_IDS.conversions.gToG,
      assignedTo: null
    },
    // Family COMPLETED list (both bought -> linked to purchase_line below)
    {
      itemId: DEMO_IDS.items.donePorkBelly,
      listId: DEMO_IDS.lists.familyEarlyWeekDone,
      foodId: SEED_IDS.foods.porkBelly,
      enteredName: 'Thịt ba chỉ',
      categoryOverrideId: null,
      quantity: '800.000000',
      conversionId: SEED_IDS.conversions.gToG,
      assignedTo: DEMO_IDS.accounts.minhAnh
    },
    {
      itemId: DEMO_IDS.items.doneTomato,
      listId: DEMO_IDS.lists.familyEarlyWeekDone,
      foodId: SEED_IDS.foods.tomato,
      enteredName: 'Cà chua chín',
      categoryOverrideId: null,
      quantity: '500.000000',
      conversionId: SEED_IDS.conversions.gToG,
      assignedTo: DEMO_IDS.accounts.minhAnh
    },
    // Personal SHOPPING list
    {
      itemId: DEMO_IDS.items.persMilk,
      listId: DEMO_IDS.lists.personalBreakfastShopping,
      foodId: SEED_IDS.foods.freshMilk,
      enteredName: 'Sữa tươi không đường',
      categoryOverrideId: null,
      quantity: '1.000000',
      conversionId: SEED_IDS.conversions.lToMl,
      assignedTo: null
    },
    {
      itemId: DEMO_IDS.items.persEgg,
      listId: DEMO_IDS.lists.personalBreakfastShopping,
      foodId: SEED_IDS.foods.chickenEgg,
      enteredName: 'Trứng gà ta',
      categoryOverrideId: null,
      quantity: '6.000000',
      conversionId: SEED_IDS.conversions.pieceToPiece,
      assignedTo: null
    }
  ];

  for (const item of shoppingItems) {
    await client.query(
      `INSERT INTO shopping_item (
         item_id, list_id, food_id, entered_name, category_override_id,
         quantity, conversion_id, source_plan_id, need_date, assigned_to, is_hidden, version_no
       ) VALUES ($1, $2, $3, $4, $5, $6::numeric, $7, NULL, NULL, $8, FALSE, 1)
       ON CONFLICT (item_id) DO NOTHING`,
      [
        item.itemId,
        item.listId,
        item.foodId,
        item.enteredName,
        item.categoryOverrideId,
        item.quantity,
        item.conversionId,
        item.assignedTo
      ]
    );
  }

  // 5. Inventory lots (VALID, EXPIRING 1-2d, EXPIRED >0 balance, USED_UP, DISCARDED)
  const lots: ReadonlyArray<{
    lotId: string;
    scopeId: string;
    foodId: string;
    enteredName: string;
    categoryId: string;
    conversionId: string;
    expiryDate: string;
    storageLocation: string;
    createdBy: string;
    createdAt: string;
    versionNo: number;
  }> = [
    // Family scope lots
    {
      lotId: DEMO_IDS.lots.famPorkBellyValid,
      scopeId: DEMO_IDS.scopes.familyGroup,
      foodId: SEED_IDS.foods.porkBelly,
      enteredName: 'Thịt ba chỉ',
      categoryId: SEED_IDS.categories.meatSeafood,
      conversionId: SEED_IDS.conversions.gToG,
      expiryDate: plus7,
      storageLocation: 'Ngăn đông mềm',
      createdBy: DEMO_IDS.accounts.minhAnh,
      createdAt: getIsoOffsetDays(-3, 3),
      versionNo: 2
    },
    {
      lotId: DEMO_IDS.lots.famPorkRibsValid,
      scopeId: DEMO_IDS.scopes.familyGroup,
      foodId: SEED_IDS.foods.porkRibs,
      enteredName: 'Sườn heo non',
      categoryId: SEED_IDS.categories.meatSeafood,
      conversionId: SEED_IDS.conversions.gToG,
      expiryDate: plus5,
      storageLocation: 'Ngăn đông tủ lạnh',
      createdBy: DEMO_IDS.accounts.minhAnh,
      createdAt: getIsoOffsetDays(-1, 4),
      versionNo: 1
    },
    {
      lotId: DEMO_IDS.lots.famTomatoExpiring,
      scopeId: DEMO_IDS.scopes.familyGroup,
      foodId: SEED_IDS.foods.tomato,
      enteredName: 'Cà chua chín',
      categoryId: SEED_IDS.categories.vegetables,
      conversionId: SEED_IDS.conversions.gToG,
      expiryDate: plus2,
      storageLocation: 'Ngăn rau củ',
      createdBy: DEMO_IDS.accounts.minhAnh,
      createdAt: getIsoOffsetDays(-3, 3),
      versionNo: 2
    },
    {
      lotId: DEMO_IDS.lots.famEggExpiring,
      scopeId: DEMO_IDS.scopes.familyGroup,
      foodId: SEED_IDS.foods.chickenEgg,
      enteredName: 'Trứng gà ta',
      categoryId: SEED_IDS.categories.eggsDairy,
      conversionId: SEED_IDS.conversions.pieceToPiece,
      expiryDate: plus1,
      storageLocation: 'Cánh tủ lạnh',
      createdBy: DEMO_IDS.accounts.quocBao,
      createdAt: getIsoOffsetDays(-5, 2),
      versionNo: 2
    },
    {
      lotId: DEMO_IDS.lots.famSpinachExpired,
      scopeId: DEMO_IDS.scopes.familyGroup,
      foodId: SEED_IDS.foods.waterSpinach,
      enteredName: 'Rau muống',
      categoryId: SEED_IDS.categories.vegetables,
      conversionId: SEED_IDS.conversions.gToG,
      expiryDate: minus2,
      storageLocation: 'Ngăn rau củ',
      createdBy: DEMO_IDS.accounts.quocBao,
      createdAt: getIsoOffsetDays(-5, 2),
      versionNo: 2
    },
    {
      lotId: DEMO_IDS.lots.famSalmonDiscarded,
      scopeId: DEMO_IDS.scopes.familyGroup,
      foodId: SEED_IDS.foods.salmon,
      enteredName: 'Cá hồi phi lê',
      categoryId: SEED_IDS.categories.meatSeafood,
      conversionId: SEED_IDS.conversions.gToG,
      expiryDate: minus2,
      storageLocation: 'Ngăn mát',
      createdBy: DEMO_IDS.accounts.minhAnh,
      createdAt: getIsoOffsetDays(-5, 2),
      versionNo: 2
    },
    {
      lotId: DEMO_IDS.lots.famTofuUsedUp,
      scopeId: DEMO_IDS.scopes.familyGroup,
      foodId: SEED_IDS.foods.tofu,
      enteredName: 'Đậu phụ trắng',
      categoryId: SEED_IDS.categories.eggsDairy,
      conversionId: SEED_IDS.conversions.gToG,
      expiryDate: plus1,
      storageLocation: 'Ngăn mát',
      createdBy: DEMO_IDS.accounts.minhAnh,
      createdAt: getIsoOffsetDays(-5, 2),
      versionNo: 2
    },
    {
      lotId: DEMO_IDS.lots.famRiceValid,
      scopeId: DEMO_IDS.scopes.familyGroup,
      foodId: SEED_IDS.foods.whiteRice,
      enteredName: 'Gạo trắng ST25',
      categoryId: SEED_IDS.categories.dryGoods,
      conversionId: SEED_IDS.conversions.kgToG,
      expiryDate: plus60,
      storageLocation: 'Tủ đồ khô',
      createdBy: DEMO_IDS.accounts.quocBao,
      createdAt: getIsoOffsetDays(-5, 2),
      versionNo: 1
    },
    // Personal scope lots (truongnhom)
    {
      lotId: DEMO_IDS.lots.persMilkExpiring,
      scopeId: DEMO_IDS.scopes.minhAnhPersonal,
      foodId: SEED_IDS.foods.freshMilk,
      enteredName: 'Sữa tươi thanh trùng',
      categoryId: SEED_IDS.categories.eggsDairy,
      conversionId: SEED_IDS.conversions.mlToMl,
      expiryDate: plus2,
      storageLocation: 'Ngăn mát',
      createdBy: DEMO_IDS.accounts.minhAnh,
      createdAt: getIsoOffsetDays(-4, 2),
      versionNo: 2
    },
    {
      lotId: DEMO_IDS.lots.persCarrotValid,
      scopeId: DEMO_IDS.scopes.minhAnhPersonal,
      foodId: SEED_IDS.foods.carrot,
      enteredName: 'Cà rốt hữu cơ',
      categoryId: SEED_IDS.categories.vegetables,
      conversionId: SEED_IDS.conversions.gToG,
      expiryDate: plus8,
      storageLocation: 'Ngăn rau củ',
      createdBy: DEMO_IDS.accounts.minhAnh,
      createdAt: getIsoOffsetDays(-4, 2),
      versionNo: 2
    },
    {
      lotId: DEMO_IDS.lots.persMushroomExpired,
      scopeId: DEMO_IDS.scopes.minhAnhPersonal,
      foodId: SEED_IDS.foods.shiitakeMushroom,
      enteredName: 'Nấm hương tươi',
      categoryId: SEED_IDS.categories.vegetables,
      conversionId: SEED_IDS.conversions.gToG,
      expiryDate: minus1,
      storageLocation: 'Ngăn mát',
      createdBy: DEMO_IDS.accounts.minhAnh,
      createdAt: getIsoOffsetDays(-4, 2),
      versionNo: 1
    },
    {
      lotId: DEMO_IDS.lots.persEggValid,
      scopeId: DEMO_IDS.scopes.minhAnhPersonal,
      foodId: SEED_IDS.foods.chickenEgg,
      enteredName: 'Trứng gà sạch',
      categoryId: SEED_IDS.categories.eggsDairy,
      conversionId: SEED_IDS.conversions.pieceToPiece,
      expiryDate: plus10,
      storageLocation: 'Cánh tủ lạnh',
      createdBy: DEMO_IDS.accounts.minhAnh,
      createdAt: getIsoOffsetDays(-4, 2),
      versionNo: 1
    }
  ];

  for (const lot of lots) {
    await client.query(
      `INSERT INTO inventory_lot (
         lot_id, scope_id, food_id, entered_name, category_at_entry_id,
         reporting_conversion_id, expiry_date, storage_location, created_by, created_at, version_no
       ) VALUES ($1, $2, $3, $4, $5, $6, $7::date, $8, $9, $10::timestamptz, $11)
       ON CONFLICT (lot_id) DO NOTHING`,
      [
        lot.lotId,
        lot.scopeId,
        lot.foodId,
        lot.enteredName,
        lot.categoryId,
        lot.conversionId,
        lot.expiryDate,
        lot.storageLocation,
        lot.createdBy,
        lot.createdAt,
        lot.versionNo
      ]
    );
  }

  // 6. Stock changes, purchase transactions, inventory movements & purchase lines (for FEFO + UI-16 charts)
  const stockChanges: ReadonlyArray<{
    changeId: string;
    scopeId: string;
    actorId: string;
    changeType: 'PURCHASE_IN' | 'MANUAL_IN' | 'USE' | 'EXPIRED_DISCARD' | 'OTHER_DISCARD';
    idemKey: string;
    reasonNote: string;
    occurredAt: string;
  }> = [
    {
      changeId: DEMO_IDS.changes.famPurchaseEarlyWeek,
      scopeId: DEMO_IDS.scopes.familyGroup,
      actorId: DEMO_IDS.accounts.minhAnh,
      changeType: 'PURCHASE_IN',
      idemKey: 'demo-fam-purchase-early-week',
      reasonNote: 'Xác nhận mua danh sách Đi chợ đầu tuần',
      occurredAt: getIsoOffsetDays(-3, 3)
    },
    {
      changeId: DEMO_IDS.changes.famPurchasePorkRibs,
      scopeId: DEMO_IDS.scopes.familyGroup,
      actorId: DEMO_IDS.accounts.minhAnh,
      changeType: 'PURCHASE_IN',
      idemKey: 'demo-fam-purchase-pork-ribs',
      reasonNote: 'Mua trước sườn heo cho cuối tuần',
      occurredAt: getIsoOffsetDays(-1, 4)
    },
    {
      changeId: DEMO_IDS.changes.famManualStockIn,
      scopeId: DEMO_IDS.scopes.familyGroup,
      actorId: DEMO_IDS.accounts.quocBao,
      changeType: 'MANUAL_IN',
      idemKey: 'demo-fam-manual-stock-in',
      reasonNote: 'Nhập kho ban đầu gia đình',
      occurredAt: getIsoOffsetDays(-5, 2)
    },
    {
      changeId: DEMO_IDS.changes.famUseDinner1,
      scopeId: DEMO_IDS.scopes.familyGroup,
      actorId: DEMO_IDS.accounts.minhAnh,
      changeType: 'USE',
      idemKey: 'demo-fam-use-dinner-1',
      reasonNote: 'Nấu bữa tối: Trứng sốt cà chua & rau muống xào',
      occurredAt: getIsoOffsetDays(-2, 11)
    },
    {
      changeId: DEMO_IDS.changes.famUseLunch2,
      scopeId: DEMO_IDS.scopes.familyGroup,
      actorId: DEMO_IDS.accounts.quocBao,
      changeType: 'USE',
      idemKey: 'demo-fam-use-lunch-2',
      reasonNote: 'Nấu bữa trưa thịt ba chỉ kho',
      occurredAt: getIsoOffsetDays(-1, 5)
    },
    {
      changeId: DEMO_IDS.changes.famDiscardExpiredSalmon,
      scopeId: DEMO_IDS.scopes.familyGroup,
      actorId: DEMO_IDS.accounts.minhAnh,
      changeType: 'EXPIRED_DISCARD',
      idemKey: 'demo-fam-discard-expired-salmon',
      reasonNote: 'Loại bỏ cá hồi quá hạn sử dụng',
      occurredAt: getIsoOffsetDays(-1, 12)
    },
    {
      changeId: DEMO_IDS.changes.famUseTofuAll,
      scopeId: DEMO_IDS.scopes.familyGroup,
      actorId: DEMO_IDS.accounts.minhAnh,
      changeType: 'USE',
      idemKey: 'demo-fam-use-tofu-all',
      reasonNote: 'Dùng hết lô đậu phụ cho bữa tối',
      occurredAt: getIsoOffsetDays(-2, 12)
    },
    {
      changeId: DEMO_IDS.changes.persManualStockIn,
      scopeId: DEMO_IDS.scopes.minhAnhPersonal,
      actorId: DEMO_IDS.accounts.minhAnh,
      changeType: 'MANUAL_IN',
      idemKey: 'demo-pers-manual-stock-in',
      reasonNote: 'Nhập đồ ăn cá nhân',
      occurredAt: getIsoOffsetDays(-4, 2)
    },
    {
      changeId: DEMO_IDS.changes.persUseMilk,
      scopeId: DEMO_IDS.scopes.minhAnhPersonal,
      actorId: DEMO_IDS.accounts.minhAnh,
      changeType: 'USE',
      idemKey: 'demo-pers-use-milk',
      reasonNote: 'Pha cà phê và ăn sáng',
      occurredAt: getIsoOffsetDays(-2, 1)
    },
    {
      changeId: DEMO_IDS.changes.persDiscardOtherCarrot,
      scopeId: DEMO_IDS.scopes.minhAnhPersonal,
      actorId: DEMO_IDS.accounts.minhAnh,
      changeType: 'OTHER_DISCARD',
      idemKey: 'demo-pers-discard-carrot',
      reasonNote: 'Bỏ phần cà rốt bị dập nhẹ',
      occurredAt: getIsoOffsetDays(-1, 2)
    }
  ];

  for (const ch of stockChanges) {
    await client.query(
      `INSERT INTO stock_change (
         change_id, scope_id, actor_id, change_type, idempotency_key, request_hash, reason_note, occurred_at
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8::timestamptz)
       ON CONFLICT (change_id) DO NOTHING`,
      [
        ch.changeId,
        ch.scopeId,
        ch.actorId,
        ch.changeType,
        ch.idemKey,
        demoRequestHash(ch.idemKey),
        ch.reasonNote,
        ch.occurredAt
      ]
    );
  }

  await client.query(
    `INSERT INTO purchase_transaction (change_id, list_id)
     VALUES
       ($1, $2),
       ($3, $4)
     ON CONFLICT (change_id) DO NOTHING`,
    [
      DEMO_IDS.changes.famPurchaseEarlyWeek,
      DEMO_IDS.lists.familyEarlyWeekDone,
      DEMO_IDS.changes.famPurchasePorkRibs,
      DEMO_IDS.lists.familyWeekendShopping
    ]
  );

  const movements: ReadonlyArray<readonly [string, string, string, number]> = [
    // Family PURCHASE_IN
    [DEMO_IDS.changes.famPurchaseEarlyWeek, DEMO_IDS.lots.famPorkBellyValid, '800.000000', 1],
    [DEMO_IDS.changes.famPurchaseEarlyWeek, DEMO_IDS.lots.famTomatoExpiring, '500.000000', 1],
    [DEMO_IDS.changes.famPurchasePorkRibs, DEMO_IDS.lots.famPorkRibsValid, '500.000000', 1],
    // Family MANUAL_IN
    [DEMO_IDS.changes.famManualStockIn, DEMO_IDS.lots.famEggExpiring, '10.000000', 1],
    [DEMO_IDS.changes.famManualStockIn, DEMO_IDS.lots.famSpinachExpired, '400.000000', 1],
    [DEMO_IDS.changes.famManualStockIn, DEMO_IDS.lots.famSalmonDiscarded, '300.000000', 1],
    [DEMO_IDS.changes.famManualStockIn, DEMO_IDS.lots.famTofuUsedUp, '300.000000', 1],
    [DEMO_IDS.changes.famManualStockIn, DEMO_IDS.lots.famRiceValid, '5.000000', 1],
    // Family USE & EXPIRED_DISCARD
    [DEMO_IDS.changes.famUseDinner1, DEMO_IDS.lots.famTomatoExpiring, '-150.000000', 2],
    [DEMO_IDS.changes.famUseDinner1, DEMO_IDS.lots.famEggExpiring, '-4.000000', 2],
    [DEMO_IDS.changes.famUseDinner1, DEMO_IDS.lots.famSpinachExpired, '-200.000000', 2],
    [DEMO_IDS.changes.famUseLunch2, DEMO_IDS.lots.famPorkBellyValid, '-200.000000', 2],
    [DEMO_IDS.changes.famDiscardExpiredSalmon, DEMO_IDS.lots.famSalmonDiscarded, '-300.000000', 2],
    [DEMO_IDS.changes.famUseTofuAll, DEMO_IDS.lots.famTofuUsedUp, '-300.000000', 2],
    // Personal MANUAL_IN, USE & OTHER_DISCARD
    [DEMO_IDS.changes.persManualStockIn, DEMO_IDS.lots.persMilkExpiring, '1000.000000', 1],
    [DEMO_IDS.changes.persManualStockIn, DEMO_IDS.lots.persCarrotValid, '500.000000', 1],
    [DEMO_IDS.changes.persManualStockIn, DEMO_IDS.lots.persMushroomExpired, '150.000000', 1],
    [DEMO_IDS.changes.persManualStockIn, DEMO_IDS.lots.persEggValid, '4.000000', 1],
    [DEMO_IDS.changes.persUseMilk, DEMO_IDS.lots.persMilkExpiring, '-500.000000', 2],
    [DEMO_IDS.changes.persDiscardOtherCarrot, DEMO_IDS.lots.persCarrotValid, '-100.000000', 2]
  ];

  for (const [changeId, lotId, qtyDelta, lotVersionAfter] of movements) {
    await client.query(
      `INSERT INTO inventory_movement (change_id, lot_id, quantity_delta, lot_version_after)
       VALUES ($1, $2, $3::numeric, $4)
       ON CONFLICT (change_id, lot_id) DO NOTHING`,
      [changeId, lotId, qtyDelta, lotVersionAfter]
    );
  }

  const purchaseLines: ReadonlyArray<readonly [string, string, string]> = [
    [DEMO_IDS.items.donePorkBelly, DEMO_IDS.changes.famPurchaseEarlyWeek, DEMO_IDS.lots.famPorkBellyValid],
    [DEMO_IDS.items.doneTomato, DEMO_IDS.changes.famPurchaseEarlyWeek, DEMO_IDS.lots.famTomatoExpiring],
    [DEMO_IDS.items.wkPorkRibsBought, DEMO_IDS.changes.famPurchasePorkRibs, DEMO_IDS.lots.famPorkRibsValid]
  ];

  for (const [itemId, changeId, lotId] of purchaseLines) {
    await client.query(
      `INSERT INTO purchase_line (item_id, change_id, lot_id)
       VALUES ($1, $2, $3)
       ON CONFLICT (item_id) DO NOTHING`,
      [itemId, changeId, lotId]
    );
  }

  // 7. Meal plans (UI-11): Family CONFIRMED week plan + Personal DRAFT day plan
  await client.query(
    `INSERT INTO meal_plan (plan_id, scope_id, created_by, plan_type, start_date, end_date, status, is_hidden, version_no)
     VALUES
       ($1, $2, $3, 'WEEK', $4::date, $5::date, 'CONFIRMED', FALSE, 1),
       ($6, $7, $3, 'DAY', $8::date, $8::date, 'DRAFT', FALSE, 1)
     ON CONFLICT (plan_id) DO NOTHING`,
    [
      DEMO_IDS.plans.familyWeekConfirmed,
      DEMO_IDS.scopes.familyGroup,
      DEMO_IDS.accounts.minhAnh,
      today,
      plus6,
      DEMO_IDS.plans.personalDayDraft,
      DEMO_IDS.scopes.minhAnhPersonal,
      plus1
    ]
  );

  const mealSlots: ReadonlyArray<readonly [string, string, string, 'LUNCH' | 'DINNER']> = [
    [DEMO_IDS.slots.famTodayLunch, DEMO_IDS.plans.familyWeekConfirmed, today, 'LUNCH'],
    [DEMO_IDS.slots.famTodayDinner, DEMO_IDS.plans.familyWeekConfirmed, today, 'DINNER'],
    [DEMO_IDS.slots.famTomorrowLunch, DEMO_IDS.plans.familyWeekConfirmed, plus1, 'LUNCH'],
    [DEMO_IDS.slots.persTomorrowLunch, DEMO_IDS.plans.personalDayDraft, plus1, 'LUNCH']
  ];

  for (const [slotId, planId, mealDate, mealType] of mealSlots) {
    await client.query(
      `INSERT INTO meal_slot (slot_id, plan_id, meal_date, meal_type)
       VALUES ($1, $2, $3::date, $4)
       ON CONFLICT (slot_id) DO NOTHING`,
      [slotId, planId, mealDate, mealType]
    );
  }

  const mealDishes: ReadonlyArray<readonly [string, string, string, string]> = [
    [DEMO_IDS.dishes.famDish1, DEMO_IDS.slots.famTodayLunch, SEED_IDS.recipes.tomatoEggV1, '3.000000'],
    [DEMO_IDS.dishes.famDish2, DEMO_IDS.slots.famTodayDinner, SEED_IDS.recipes.beefStirFryBroccoliV1, '3.000000'],
    [DEMO_IDS.dishes.famDish3, DEMO_IDS.slots.famTomorrowLunch, SEED_IDS.recipes.porkRibsCarrotSoupV1, '4.000000'],
    [DEMO_IDS.dishes.persDish1, DEMO_IDS.slots.persTomorrowLunch, SEED_IDS.recipes.tofuMushroomBraiseV1, '1.000000']
  ];

  for (const [dishId, slotId, recipeVersionId, servings] of mealDishes) {
    await client.query(
      `INSERT INTO meal_dish (dish_id, slot_id, recipe_version_id, candidate_id, servings)
       VALUES ($1, $2, $3, NULL, $4::numeric)
       ON CONFLICT (dish_id) DO NOTHING`,
      [dishId, slotId, recipeVersionId, servings]
    );
  }

  // 8. Favorite & Popular recipes (UI-15)
  const favorites: ReadonlyArray<readonly [string, string]> = [
    [DEMO_IDS.accounts.minhAnh, SEED_IDS.recipes.tomatoEgg],
    [DEMO_IDS.accounts.minhAnh, SEED_IDS.recipes.tofuMushroomBraise],
    [DEMO_IDS.accounts.minhAnh, SEED_IDS.recipes.porkRibsCarrotSoup],
    [DEMO_IDS.accounts.quocBao, SEED_IDS.recipes.beefStirFryBroccoli],
    [DEMO_IDS.accounts.quocBao, SEED_IDS.recipes.panSearedSalmon]
  ];

  for (const [accountId, recipeId] of favorites) {
    await client.query(
      `INSERT INTO recipe_favorite (account_id, recipe_id)
       VALUES ($1, $2)
       ON CONFLICT (account_id, recipe_id) DO NOTHING`,
      [accountId, recipeId]
    );
  }

  const popularMarks: ReadonlyArray<readonly [string, string, string]> = [
    [DEMO_IDS.scopes.familyGroup, SEED_IDS.recipes.tomatoEgg, DEMO_IDS.accounts.minhAnh],
    [DEMO_IDS.scopes.familyGroup, SEED_IDS.recipes.porkRibsCarrotSoup, DEMO_IDS.accounts.minhAnh],
    [DEMO_IDS.scopes.familyGroup, SEED_IDS.recipes.beefStirFryBroccoli, DEMO_IDS.accounts.quocBao]
  ];

  for (const [scopeId, recipeId, markedBy] of popularMarks) {
    await client.query(
      `INSERT INTO recipe_popular_mark (scope_id, recipe_id, is_marked, marked_by, version_no)
       VALUES ($1, $2, TRUE, $3, 1)
       ON CONFLICT (scope_id, recipe_id) DO NOTHING`,
      [scopeId, recipeId, markedBy]
    );
  }

  // 9. Sample notifications (UI-10): INVITATION, ASSIGNMENT, EXPIRY
  await client.query(
    `INSERT INTO notification (
       notification_id, notification_type, title, body, invitation_id, item_id, item_version, created_at
     ) VALUES (
       $1, 'INVITATION',
       'Lời mời tham gia nhóm Gia đình Minh Anh',
       'Nguyễn Minh Anh mời bạn tham gia nhóm Gia đình Minh Anh để dùng chung danh sách mua sắm và kho thực phẩm.',
       $2, NULL, NULL, $3::timestamptz
     ) ON CONFLICT (notification_id) DO NOTHING`,
    [
      DEMO_IDS.notifications.invitationLanPhuong,
      DEMO_IDS.invitations.lanPhuongPending,
      getIsoOffsetDays(-1, 2)
    ]
  );

  await client.query(
    `INSERT INTO notification (
       notification_id, notification_type, title, body, invitation_id, item_id, item_version, created_at
     ) VALUES (
       $1, 'ASSIGNMENT',
       'Bạn được phân công mua: Thịt bò thăn',
       'Mục "Thịt bò thăn" (500 g) trong danh sách "Đi chợ cuối tuần nhà Minh Anh" đã được giao cho bạn.',
       NULL, $2, 1, $3::timestamptz
     ) ON CONFLICT (notification_id) DO NOTHING`,
    [
      DEMO_IDS.notifications.assignmentQuocBao,
      DEMO_IDS.items.wkBeef,
      getIsoOffsetDays(0, 1)
    ]
  );

  await client.query(
    `INSERT INTO notification (
       notification_id, notification_type, title, body, invitation_id, item_id, item_version, created_at
     ) VALUES (
       $1, 'EXPIRY',
       'Sắp hết hạn: Cà chua chín (còn 2 ngày)',
       'Lô Cà chua chín (còn 350 g tại Ngăn rau củ) trong nhóm Gia đình Minh Anh sắp đến hạn sử dụng.',
       NULL, NULL, NULL, $2::timestamptz
     ) ON CONFLICT (notification_id) DO NOTHING`,
    [DEMO_IDS.notifications.expiryFamilyTomato, getIsoOffsetDays(0, 1)]
  );

  await client.query(
    `INSERT INTO expiry_reminder (notification_id, lot_id, expiry_date)
     VALUES ($1, $2, $3::date)
     ON CONFLICT DO NOTHING`,
    [DEMO_IDS.notifications.expiryFamilyTomato, DEMO_IDS.lots.famTomatoExpiring, plus2]
  );

  await client.query(
    `INSERT INTO notification_recipient (notification_id, account_id, delivered_at, read_at)
     VALUES
       ($1, $4, $7::timestamptz, NULL),
       ($2, $5, $8::timestamptz, NULL),
       ($3, $6, $8::timestamptz, NULL),
       ($3, $5, $8::timestamptz, $9::timestamptz)
     ON CONFLICT (notification_id, account_id) DO NOTHING`,
    [
      DEMO_IDS.notifications.invitationLanPhuong,
      DEMO_IDS.notifications.assignmentQuocBao,
      DEMO_IDS.notifications.expiryFamilyTomato,
      DEMO_IDS.accounts.lanPhuong,
      DEMO_IDS.accounts.quocBao,
      DEMO_IDS.accounts.minhAnh,
      getIsoOffsetDays(-1, 2),
      getIsoOffsetDays(0, 1),
      getIsoOffsetDays(0, 2)
    ]
  );

  // 10. Pending moderation cases (UI-18): 2 free-text entries awaiting admin review
  await client.query(
    `INSERT INTO moderation_case (
       case_id, submitted_by, scope_id, target_type, target_id, target_version,
       raw_value, status, version_no
     ) VALUES
       ($1, $3, $4, 'SHOPPING_ITEM', $5, 1, 'Mắm ruốc Huế nhà làm', 'PENDING', 1),
       ($2, $6, $7, 'USER_CONSTRAINT', $8, 1, 'Không ăn hành tỏi ngũ vị tân', 'PENDING', 1)
     ON CONFLICT (case_id) DO NOTHING`,
    [
      DEMO_IDS.moderation.freeTextShoppingItem,
      DEMO_IDS.moderation.freeTextConstraint,
      DEMO_IDS.accounts.quocBao,
      DEMO_IDS.scopes.familyGroup,
      DEMO_IDS.items.wkFreeTextMamRuoc,
      DEMO_IDS.accounts.lanPhuong,
      DEMO_IDS.scopes.lanPhuongPersonal,
      DEMO_IDS.constraints.lanPhuongFreeText
    ]
  );
}

export async function runDemoSeed(): Promise<void> {
  if (fs.existsSync('.env')) {
    process.loadEnvFile('.env');
  }

  const config = loadConfig();
  const dbName = assertNotTestDatabase(config.databaseUrl);

  const pool: Pool = createPgPool({ connectionString: config.databaseUrl });
  try {
    await verifyDatabaseUtf8(pool);
    await runMigrations(pool);

    // Ensure baseline ADMIN + expanded catalog/CURATED recipes exist first
    await seedDatabase(pool, {
      username: config.bootstrapAdminUsername,
      email: config.bootstrapAdminEmail,
      password: DEMO_ADMIN_PASSWORD
    });
    // DB demo: ADMIN luôn đăng nhập bằng mật khẩu dễ nhớ, kể cả khi đã tạo trước đó từ .env.
    await pool.query(`UPDATE account SET password_hash = $1 WHERE system_role = 'ADMIN'`, [
      await argon2.hash(DEMO_ADMIN_PASSWORD, { type: argon2.argon2id })
    ]);

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await seedDemoInClient(client);
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }

    process.stdout.write(
      `[seed:demo] Đã nạp dữ liệu nền & dữ liệu demo thành công (idempotent) vào DB "${dbName}".\n` +
        `[seed:demo] Tài khoản mẫu (tên đăng nhập / mật khẩu):\n` +
        `  - ${config.bootstrapAdminUsername} / ${DEMO_ADMIN_PASSWORD} — Quản trị viên\n` +
        `  - truongnhom / truongnhom123 — Trưởng nhóm "Gia đình Minh Anh"\n` +
        `  - thanhvien / thanhvien123 — Thành viên nhóm "Gia đình Minh Anh"\n` +
        `  - canhan / canhan123 — Cá nhân (có lời mời chờ vào nhóm)\n`
    );
  } finally {
    await pool.end();
  }
}

function isDirectEntry(): boolean {
  const entry = process.argv[1];
  if (!entry) {
    return false;
  }
  return import.meta.url === pathToFileURL(entry).href;
}

if (isDirectEntry()) {
  runDemoSeed().catch((error: unknown) => {
    process.stderr.write(
      `[seed:demo] Lỗi: ${error instanceof Error ? error.message : String(error)}\n`
    );
    process.exit(1);
  });
}
