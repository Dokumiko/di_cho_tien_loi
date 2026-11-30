import { randomUUID } from 'node:crypto';
import argon2 from 'argon2';
import type { Pool, PoolClient } from 'pg';
import type { Id } from '../../contracts/common.js';
import { AppError } from '../../contracts/errors.js';
import { MAX_PASSWORD_BYTES, MIN_PASSWORD_BYTES } from '../../domain/identity/account.js';
import { acquireCatalogWriteLock } from './catalog-lock.js';

/**
 * Idempotent bootstrap seed for the single ADMIN account (GT-01) and minimal catalog data.
 * Reference: TKCT-BT-1.0, Q7, H5.
 */

export { MAX_PASSWORD_BYTES, MIN_PASSWORD_BYTES };

export interface AdminSeedOptions {
  readonly username: string;
  readonly email: string;
  readonly password: string;
  readonly displayName?: string;
}

export interface SeedResult {
  readonly adminAccountId: Id;
  readonly adminCreated: boolean;
}

export const SEED_IDS = Object.freeze({
  categories: {
    other: '10000000-0000-4000-8000-000000000001',
    meatSeafood: '10000000-0000-4000-8000-000000000002',
    vegetables: '10000000-0000-4000-8000-000000000003',
    eggsDairy: '10000000-0000-4000-8000-000000000004',
    dryGoods: '10000000-0000-4000-8000-000000000005'
  },
  units: {
    g: '20000000-0000-4000-8000-000000000001',
    kg: '20000000-0000-4000-8000-000000000002',
    ml: '20000000-0000-4000-8000-000000000003',
    l: '20000000-0000-4000-8000-000000000004',
    piece: '20000000-0000-4000-8000-000000000005',
    pack: '20000000-0000-4000-8000-000000000006'
  },
  conversions: {
    gToG: '30000000-0000-4000-8000-000000000001',
    kgToG: '30000000-0000-4000-8000-000000000002',
    mlToMl: '30000000-0000-4000-8000-000000000003',
    lToMl: '30000000-0000-4000-8000-000000000004',
    pieceToPiece: '30000000-0000-4000-8000-000000000005',
    packToPack: '30000000-0000-4000-8000-000000000006'
  },
  foods: {
    porkBelly: '40000000-0000-4000-8000-000000000001',
    chickenBreast: '40000000-0000-4000-8000-000000000002',
    shrimp: '40000000-0000-4000-8000-000000000003',
    chickenEgg: '40000000-0000-4000-8000-000000000004',
    peanut: '40000000-0000-4000-8000-000000000005',
    tomato: '40000000-0000-4000-8000-000000000006',
    waterSpinach: '40000000-0000-4000-8000-000000000007',
    whiteRice: '40000000-0000-4000-8000-000000000008',
    beef: '40000000-0000-4000-8000-000000000009',
    salmon: '40000000-0000-4000-8000-000000000010',
    mackerel: '40000000-0000-4000-8000-000000000011',
    squid: '40000000-0000-4000-8000-000000000012',
    clam: '40000000-0000-4000-8000-000000000013',
    porkRibs: '40000000-0000-4000-8000-000000000014',
    tofu: '40000000-0000-4000-8000-000000000015',
    duckEgg: '40000000-0000-4000-8000-000000000016',
    freshMilk: '40000000-0000-4000-8000-000000000017',
    yogurt: '40000000-0000-4000-8000-000000000018',
    onion: '40000000-0000-4000-8000-000000000019',
    garlic: '40000000-0000-4000-8000-000000000020',
    shallot: '40000000-0000-4000-8000-000000000021',
    carrot: '40000000-0000-4000-8000-000000000022',
    potato: '40000000-0000-4000-8000-000000000023',
    cabbage: '40000000-0000-4000-8000-000000000024',
    broccoli: '40000000-0000-4000-8000-000000000025',
    shiitakeMushroom: '40000000-0000-4000-8000-000000000026',
    ginger: '40000000-0000-4000-8000-000000000027',
    chili: '40000000-0000-4000-8000-000000000028',
    cucumber: '40000000-0000-4000-8000-000000000029',
    pumpkin: '40000000-0000-4000-8000-000000000030',
    mungBean: '40000000-0000-4000-8000-000000000031',
    cookingOil: '40000000-0000-4000-8000-000000000032',
    fishSauce: '40000000-0000-4000-8000-000000000033',
    soySauce: '40000000-0000-4000-8000-000000000034',
    sugar: '40000000-0000-4000-8000-000000000035',
    salt: '40000000-0000-4000-8000-000000000036',
    eggNoodle: '40000000-0000-4000-8000-000000000037',
    freshVermicelli: '40000000-0000-4000-8000-000000000038',
    blackPepper: '40000000-0000-4000-8000-000000000039'
  },
  rules: {
    allergyShellfish: '50000000-0000-4000-8000-000000000001',
    allergyPeanut: '50000000-0000-4000-8000-000000000002',
    dietVegetarian: '50000000-0000-4000-8000-000000000003',
    tasteNoSpicy: '50000000-0000-4000-8000-000000000004'
  },
  recipes: {
    tomatoEgg: '60000000-0000-4000-8000-000000000001',
    tomatoEggV1: '61000000-0000-4000-8000-000000000001',
    stirFriedSpinach: '60000000-0000-4000-8000-000000000002',
    stirFriedSpinachV1: '61000000-0000-4000-8000-000000000002',
    beefStirFryBroccoli: '60000000-0000-4000-8000-000000000003',
    beefStirFryBroccoliV1: '61000000-0000-4000-8000-000000000003',
    tofuMushroomBraise: '60000000-0000-4000-8000-000000000004',
    tofuMushroomBraiseV1: '61000000-0000-4000-8000-000000000004',
    porkRibsCarrotSoup: '60000000-0000-4000-8000-000000000005',
    porkRibsCarrotSoupV1: '61000000-0000-4000-8000-000000000005',
    panSearedSalmon: '60000000-0000-4000-8000-000000000006',
    panSearedSalmonV1: '61000000-0000-4000-8000-000000000006',
    braisedPorkBelly: '60000000-0000-4000-8000-000000000007',
    braisedPorkBellyV1: '61000000-0000-4000-8000-000000000007',
    mushroomCabbageSoup: '60000000-0000-4000-8000-000000000008',
    mushroomCabbageSoupV1: '61000000-0000-4000-8000-000000000008'
  }
});

/**
 * Validate password byte length in UTF-8 without trimming (H5 & Q7).
 */
export function assertValidPasswordBytes(password: string, fieldName = 'password'): void {
  const byteLength = Buffer.byteLength(password, 'utf8');
  if (byteLength < MIN_PASSWORD_BYTES || byteLength > MAX_PASSWORD_BYTES) {
    throw AppError.validationFailed(
      `Mật khẩu phải có độ dài từ ${MIN_PASSWORD_BYTES} đến ${MAX_PASSWORD_BYTES} bytes UTF-8.`,
      [
        {
          field: fieldName,
          code: 'INVALID_PASSWORD_LENGTH',
          message: `Độ dài mật khẩu hiện tại là ${byteLength} bytes (yêu cầu ${MIN_PASSWORD_BYTES}–${MAX_PASSWORD_BYTES} bytes UTF-8).`
        }
      ]
    );
  }
}

async function seedAdminInClient(
  client: PoolClient,
  options: AdminSeedOptions
): Promise<{ adminAccountId: Id; adminCreated: boolean }> {
  assertValidPasswordBytes(options.password, 'BOOTSTRAP_ADMIN_PASSWORD');

  const normalizedUsername = options.username.trim().toLowerCase();
  const normalizedEmail = options.email.trim().toLowerCase();
  const displayName = (options.displayName ?? 'Quản trị viên').trim() || 'Quản trị viên';

  if (!normalizedUsername || !normalizedEmail) {
    throw AppError.validationFailed('Tên đăng nhập và email quản trị viên không được rỗng.');
  }

  const existing = await client.query<{ account_id: string }>(
    `SELECT account_id FROM account WHERE system_role = 'ADMIN' LIMIT 1`
  );
  if (existing.rows[0]) {
    return {
      adminAccountId: existing.rows[0].account_id,
      adminCreated: false
    };
  }

  const passwordHash = await argon2.hash(options.password, {
    type: argon2.argon2id
  });
  const accountId = randomUUID();

  // GT-01: Single ADMIN account; intentionally NO data_scope row created for ADMIN.
  await client.query(
    `INSERT INTO account (
       account_id,
       username,
       email,
       password_hash,
       system_role,
       status,
       version_no
     ) VALUES ($1, $2, $3, $4, 'ADMIN', 'ACTIVE', 1)`,
    [accountId, normalizedUsername, normalizedEmail, passwordHash]
  );

  await client.query(
    `INSERT INTO user_profile (
       account_id,
       display_name,
       last_scope_id,
       constraints_confirmed_at,
       version_no
     ) VALUES ($1, $2, NULL, NULL, 1)`,
    [accountId, displayName]
  );

  return { adminAccountId: accountId, adminCreated: true };
}

async function seedMinimalCatalogInClient(client: PoolClient, adminAccountId: Id): Promise<void> {
  await acquireCatalogWriteLock(client);

  // 1. Food categories (must include "Khác" for free-text items)
  const categories: ReadonlyArray<readonly [string, string, string, string]> = [
    [SEED_IDS.categories.other, 'OTHER', 'Khác', 'Bảo quản nơi khô ráo, thoáng mát hoặc theo hướng dẫn bao bì.'],
    [SEED_IDS.categories.meatSeafood, 'MEAT_SEAFOOD', 'Thịt & Hải sản', 'Bảo quản ngăn mát 0–4°C dùng trong 1–2 ngày hoặc ngăn đông -18°C.'],
    [SEED_IDS.categories.vegetables, 'VEGETABLES', 'Rau củ quả', 'Rửa sạch để ráo, bọc kín và bảo quản ngăn mát 4–8°C.'],
    [SEED_IDS.categories.eggsDairy, 'EGGS_DAIRY', 'Trứng & Sữa', 'Bảo quản ngăn mát 2–6°C, tránh thay đổi nhiệt độ đột ngột.'],
    [SEED_IDS.categories.dryGoods, 'DRY_GOODS', 'Đồ khô & Gia vị', 'Đậy kín, để nơi khô ráo, tránh ánh nắng trực tiếp.']
  ];

  for (const [id, code, name, guide] of categories) {
    await client.query(
      `INSERT INTO food_category (category_id, code, name, storage_guide, status, version_no)
       VALUES ($1, $2, $3, $4, 'ACTIVE', 1)
       ON CONFLICT (code) DO NOTHING`,
      [id, code, name, guide]
    );
  }

  // 2. Measurement units (g, kg, ml, l, count units)
  const units: ReadonlyArray<readonly [string, string, string, string]> = [
    [SEED_IDS.units.g, 'g', 'Gam', 'MASS'],
    [SEED_IDS.units.kg, 'kg', 'Kilogam', 'MASS'],
    [SEED_IDS.units.ml, 'ml', 'Mililít', 'VOLUME'],
    [SEED_IDS.units.l, 'l', 'Lít', 'VOLUME'],
    [SEED_IDS.units.piece, 'piece', 'Cái/Quả', 'COUNT_PIECE'],
    [SEED_IDS.units.pack, 'pack', 'Gói', 'COUNT_PACK']
  ];

  for (const [id, code, name, dimension] of units) {
    await client.query(
      `INSERT INTO measurement_unit (unit_id, code, name, dimension_code, status, version_no)
       VALUES ($1, $2, $3, $4, 'ACTIVE', 1)
       ON CONFLICT (code) DO NOTHING`,
      [id, code, name, dimension]
    );
  }

  // 3. Unit conversions (identity factor=1 + standard kg->g, l->ml)
  const conversions: ReadonlyArray<readonly [string, string, string, string]> = [
    [SEED_IDS.conversions.gToG, SEED_IDS.units.g, SEED_IDS.units.g, '1.000000000000'],
    [SEED_IDS.conversions.kgToG, SEED_IDS.units.kg, SEED_IDS.units.g, '1000.000000000000'],
    [SEED_IDS.conversions.mlToMl, SEED_IDS.units.ml, SEED_IDS.units.ml, '1.000000000000'],
    [SEED_IDS.conversions.lToMl, SEED_IDS.units.l, SEED_IDS.units.ml, '1000.000000000000'],
    [SEED_IDS.conversions.pieceToPiece, SEED_IDS.units.piece, SEED_IDS.units.piece, '1.000000000000'],
    [SEED_IDS.conversions.packToPack, SEED_IDS.units.pack, SEED_IDS.units.pack, '1.000000000000']
  ];

  for (const [id, fromId, toId, factor] of conversions) {
    await client.query(
      `INSERT INTO unit_conversion (
         conversion_id, from_unit_id, to_unit_id, revision_no, factor, enabled, version_no
       ) VALUES ($1, $2, $3, 1, $4::numeric, TRUE, 1)
       ON CONFLICT (from_unit_id, to_unit_id, revision_no) DO NOTHING`,
      [id, fromId, toId, factor]
    );
  }

  // 4. Standard foods (8 original + 31 common Vietnamese foods = 39 total)
  const foods: ReadonlyArray<readonly [string, string, string, string, string]> = [
    [SEED_IDS.foods.porkBelly, SEED_IDS.categories.meatSeafood, 'PORK_BELLY', 'Thịt ba chỉ', 'Ngăn mát 0–4°C tối đa 2 ngày; ngăn đông -18°C tối đa 30 ngày.'],
    [SEED_IDS.foods.chickenBreast, SEED_IDS.categories.meatSeafood, 'CHICKEN_BREAST', 'Ức gà', 'Ngăn mát 0–4°C tối đa 2 ngày; ngăn đông -18°C.'],
    [SEED_IDS.foods.shrimp, SEED_IDS.categories.meatSeafood, 'SHRIMP', 'Tôm tươi', 'Ngăn mát 0–2°C dùng trong ngày hoặc cấp đông ngay.'],
    [SEED_IDS.foods.chickenEgg, SEED_IDS.categories.eggsDairy, 'CHICKEN_EGG', 'Trứng gà', 'Bảo quản ngăn mát 4–6°C, không rửa trước khi cất.'],
    [SEED_IDS.foods.peanut, SEED_IDS.categories.dryGoods, 'PEANUT', 'Đậu phộng', 'Hũ kín nơi khô ráo, tránh ẩm mốc.'],
    [SEED_IDS.foods.tomato, SEED_IDS.categories.vegetables, 'TOMATO', 'Cà chua', 'Nơi thoáng mát hoặc ngăn mát 6–10°C.'],
    [SEED_IDS.foods.waterSpinach, SEED_IDS.categories.vegetables, 'WATER_SPINACH', 'Rau muống', 'Bọc giấy thấm ẩm, bảo quản ngăn mát 4–8°C.'],
    [SEED_IDS.foods.whiteRice, SEED_IDS.categories.dryGoods, 'WHITE_RICE', 'Gạo trắng', 'Thùng kín nơi khô ráo, thoáng mát.'],
    [SEED_IDS.foods.beef, SEED_IDS.categories.meatSeafood, 'BEEF', 'Thịt bò', 'Ngăn mát 0–4°C tối đa 2 ngày; cấp đông -18°C khi chưa dùng ngay.'],
    [SEED_IDS.foods.salmon, SEED_IDS.categories.meatSeafood, 'SALMON', 'Cá hồi', 'Ngăn đông mềm -1 đến 2°C dùng trong 1–2 ngày hoặc ngăn đông -18°C.'],
    [SEED_IDS.foods.mackerel, SEED_IDS.categories.meatSeafood, 'MACKEREL', 'Cá thu', 'Làm sạch, thấm khô, bảo quản ngăn mát 0–2°C trong 1 ngày hoặc cấp đông.'],
    [SEED_IDS.foods.squid, SEED_IDS.categories.meatSeafood, 'SQUID', 'Mực tươi', 'Làm sạch túi mực, bọc kín để ngăn mát 0–2°C dùng trong ngày hoặc cấp đông.'],
    [SEED_IDS.foods.clam, SEED_IDS.categories.meatSeafood, 'CLAM', 'Nghêu tươi', 'Ngâm nước sạch thoáng khí ở nhiệt độ mát, chế biến trong 24 giờ.'],
    [SEED_IDS.foods.porkRibs, SEED_IDS.categories.meatSeafood, 'PORK_RIBS', 'Sườn heo', 'Ngăn mát 0–4°C tối đa 2 ngày; chia khẩu phần cấp đông -18°C.'],
    [SEED_IDS.foods.tofu, SEED_IDS.categories.eggsDairy, 'TOFU', 'Đậu phụ', 'Ngâm ngập nước sạch trong hộp kín ở ngăn mát 2–4°C, thay nước mỗi ngày, dùng trong 2–3 ngày.'],
    [SEED_IDS.foods.duckEgg, SEED_IDS.categories.eggsDairy, 'DUCK_EGG', 'Trứng vịt', 'Bảo quản ngăn mát 4–6°C, đặt đầu nhọn xuống dưới.'],
    [SEED_IDS.foods.freshMilk, SEED_IDS.categories.eggsDairy, 'FRESH_MILK', 'Sữa tươi', 'Bảo quản ngăn mát 2–4°C; sau khi mở nắp dùng trong 2–3 ngày.'],
    [SEED_IDS.foods.yogurt, SEED_IDS.categories.eggsDairy, 'YOGURT', 'Sữa chua', 'Bảo quản liên tục ở ngăn mát 4–6°C theo hạn sử dụng trên hộp.'],
    [SEED_IDS.foods.onion, SEED_IDS.categories.vegetables, 'ONION', 'Hành tây', 'Để nơi khô ráo, thoáng khí, tránh để chung với khoai tây.'],
    [SEED_IDS.foods.garlic, SEED_IDS.categories.vegetables, 'GARLIC', 'Tỏi', 'Bảo quản nguyên củ ở nơi khô thoáng, tránh ánh nắng trực tiếp.'],
    [SEED_IDS.foods.shallot, SEED_IDS.categories.vegetables, 'SHALLOT', 'Hành tím', 'Để nguyên vỏ trong túi lưới nơi khô ráo, thoáng gió, tránh ẩm mốc.'],
    [SEED_IDS.foods.carrot, SEED_IDS.categories.vegetables, 'CARROT', 'Cà rốt', 'Cắt bỏ cuống lá, bọc túi kín bảo quản ngăn mát 4–6°C.'],
    [SEED_IDS.foods.potato, SEED_IDS.categories.vegetables, 'POTATO', 'Khoai tây', 'Bảo quản nơi tối, khô ráo, thoáng mát, không để tủ lạnh để tránh chuyển hóa đường.'],
    [SEED_IDS.foods.cabbage, SEED_IDS.categories.vegetables, 'CABBAGE', 'Bắp cải', 'Bọc màng thực phẩm giữ nguyên bắp ở ngăn rau củ 4–6°C.'],
    [SEED_IDS.foods.broccoli, SEED_IDS.categories.vegetables, 'BROCCOLI', 'Bông cải xanh', 'Không rửa trước khi cất, bọc giấy ẩm để ngăn mát 4–6°C dùng trong 3–5 ngày.'],
    [SEED_IDS.foods.shiitakeMushroom, SEED_IDS.categories.vegetables, 'SHIITAKE_MUSHROOM', 'Nấm hương', 'Nấm tươi bọc túi giấy để ngăn mát 2–4°C dùng trong 3 ngày; nấm khô để hũ kín.'],
    [SEED_IDS.foods.ginger, SEED_IDS.categories.vegetables, 'GINGER', 'Gừng', 'Để nơi thoáng mát hoặc bọc giấy kín trong ngăn rau củ.'],
    [SEED_IDS.foods.chili, SEED_IDS.categories.vegetables, 'CHILI', 'Ớt tươi', 'Để ráo nước, cất hộp lót giấy thấm ở ngăn mát 4–6°C hoặc cấp đông.'],
    [SEED_IDS.foods.cucumber, SEED_IDS.categories.vegetables, 'CUCUMBER', 'Dưa leo', 'Lau khô, bọc giấy để ngăn rau củ 8–10°C, tránh bị lạnh quá mức.'],
    [SEED_IDS.foods.pumpkin, SEED_IDS.categories.vegetables, 'PUMPKIN', 'Bí đỏ', 'Nguyên quả để nơi khô thoáng; đã cắt miếng bọc kín để ngăn mát 4–6°C dùng trong 3–4 ngày.'],
    [SEED_IDS.foods.mungBean, SEED_IDS.categories.dryGoods, 'MUNG_BEAN', 'Đậu xanh', 'Đựng trong hũ kín nơi khô ráo, tránh ẩm và mọt.'],
    [SEED_IDS.foods.cookingOil, SEED_IDS.categories.dryGoods, 'COOKING_OIL', 'Dầu ăn', 'Đậy kín nắp, để nơi thoáng mát, tránh ánh sáng trực tiếp và nguồn nhiệt.'],
    [SEED_IDS.foods.fishSauce, SEED_IDS.categories.dryGoods, 'FISH_SAUCE', 'Nước mắm', 'Đậy kín sau khi dùng, để nơi khô thoáng, tránh ánh nắng trực tiếp.'],
    [SEED_IDS.foods.soySauce, SEED_IDS.categories.dryGoods, 'SOY_SAUCE', 'Nước tương', 'Đậy kín nắp; bảo quản nơi thoáng mát hoặc ngăn mát sau khi mở nắp.'],
    [SEED_IDS.foods.sugar, SEED_IDS.categories.dryGoods, 'SUGAR', 'Đường', 'Đựng hũ kín nơi khô ráo, tránh kiến và độ ẩm cao.'],
    [SEED_IDS.foods.salt, SEED_IDS.categories.dryGoods, 'SALT', 'Muối', 'Đựng hũ kín nơi khô thoáng, tránh ẩm vón cục.'],
    [SEED_IDS.foods.eggNoodle, SEED_IDS.categories.dryGoods, 'EGG_NOODLE', 'Mì trứng', 'Mì khô để nơi khô ráo thoáng mát; mì tươi bảo quản ngăn mát 2–4°C.'],
    [SEED_IDS.foods.freshVermicelli, SEED_IDS.categories.dryGoods, 'FRESH_VERMICELLI', 'Bún tươi', 'Bảo quản ngăn mát 4–6°C dùng trong 1–2 ngày, trụng nước sôi trước khi ăn.'],
    [SEED_IDS.foods.blackPepper, SEED_IDS.categories.dryGoods, 'BLACK_PEPPER', 'Tiêu đen', 'Đựng hũ kín nơi khô ráo để giữ hương thơm.']
  ];

  for (const [id, catId, code, name, guide] of foods) {
    await client.query(
      `INSERT INTO standard_food (
         food_id, category_id, code, name, storage_guide, safety_reviewed, status, version_no
       ) VALUES ($1, $2, $3, $4, $5, TRUE, 'ACTIVE', 1)
       ON CONFLICT DO NOTHING`,
      [id, catId, code, name, guide]
    );
  }

  // 5. Dietary rules
  const rules: ReadonlyArray<
    readonly [string, string, string, 'ALLERGEN' | 'DIET' | 'TASTE', string | null, string]
  > = [
    [SEED_IDS.rules.allergyShellfish, 'ALLERGY_SHELLFISH', 'Dị ứng hải sản có vỏ', 'ALLERGEN', SEED_IDS.foods.shrimp, 'ALLERGEN_FOOD'],
    [SEED_IDS.rules.allergyPeanut, 'ALLERGY_PEANUT', 'Dị ứng đậu phộng', 'ALLERGEN', SEED_IDS.foods.peanut, 'ALLERGEN_FOOD'],
    [SEED_IDS.rules.dietVegetarian, 'DIET_VEGETARIAN', 'Ăn chay', 'DIET', null, 'DIET_FOOD_RULE'],
    [SEED_IDS.rules.tasteNoSpicy, 'TASTE_NO_SPICY', 'Không ăn cay', 'TASTE', null, 'TASTE_FOOD_RULE']
  ];

  for (const [id, code, name, kind, allergenFoodId, evaluatorKey] of rules) {
    await client.query(
      `INSERT INTO dietary_rule (
         rule_id, code, name, rule_kind, allergen_food_id, allergen_category_id, evaluator_key, status, version_no
       ) VALUES ($1, $2, $3, $4, $5, NULL, $6, 'ACTIVE', 1)
       ON CONFLICT (code) DO NOTHING`,
      [id, code, name, kind, allergenFoodId, evaluatorKey]
    );
  }

  // 6. Food-rule evidence matrix for all seeded foods
  const allFoodIds = Object.values(SEED_IDS.foods);
  const shellfishFoods = new Set<string>([
    SEED_IDS.foods.shrimp,
    SEED_IDS.foods.squid,
    SEED_IDS.foods.clam
  ]);
  const nonVegetarian = new Set<string>([
    SEED_IDS.foods.porkBelly,
    SEED_IDS.foods.chickenBreast,
    SEED_IDS.foods.shrimp,
    SEED_IDS.foods.beef,
    SEED_IDS.foods.salmon,
    SEED_IDS.foods.mackerel,
    SEED_IDS.foods.squid,
    SEED_IDS.foods.clam,
    SEED_IDS.foods.porkRibs,
    SEED_IDS.foods.fishSauce
  ]);
  const spicyFoods = new Set<string>([
    SEED_IDS.foods.chili,
    SEED_IDS.foods.blackPepper
  ]);

  for (const foodId of allFoodIds) {
    const entries: ReadonlyArray<readonly [string, 'CONTAINS' | 'COMPATIBLE' | 'INCOMPATIBLE']> = [
      [SEED_IDS.rules.allergyShellfish, shellfishFoods.has(foodId) ? 'CONTAINS' : 'COMPATIBLE'],
      [SEED_IDS.rules.allergyPeanut, foodId === SEED_IDS.foods.peanut ? 'CONTAINS' : 'COMPATIBLE'],
      [SEED_IDS.rules.dietVegetarian, nonVegetarian.has(foodId) ? 'INCOMPATIBLE' : 'COMPATIBLE'],
      [SEED_IDS.rules.tasteNoSpicy, spicyFoods.has(foodId) ? 'INCOMPATIBLE' : 'COMPATIBLE']
    ];

    for (const [ruleId, assessment] of entries) {
      await client.query(
        `INSERT INTO food_rule (food_id, rule_id, assessment, evidence_note, version_no)
         VALUES ($1, $2, $3, 'Seeded baseline catalog assessment', 1)
         ON CONFLICT (food_id, rule_id) DO NOTHING`,
        [foodId, ruleId, assessment]
      );
    }
  }

  // 7. Sample CURATED recipes (2 original + 6 expanded Vietnamese dishes)
  const curatedRecipes: ReadonlyArray<{
    recipeId: string;
    versionId: string;
    title: string;
    baseServings: string;
    ingredients: ReadonlyArray<{ no: number; foodId: string; qty: string; conversionId: string }>;
    steps: ReadonlyArray<{ no: number; text: string }>;
    ruleAssessments: ReadonlyArray<readonly [string, 'COMPATIBLE' | 'INCOMPATIBLE' | 'CONTAINS']>;
  }> = [
    {
      recipeId: SEED_IDS.recipes.tomatoEgg,
      versionId: SEED_IDS.recipes.tomatoEggV1,
      title: 'Trứng sốt cà chua',
      baseServings: '2.000000',
      ingredients: [
        { no: 1, foodId: SEED_IDS.foods.chickenEgg, qty: '3.000000', conversionId: SEED_IDS.conversions.pieceToPiece },
        { no: 2, foodId: SEED_IDS.foods.tomato, qty: '200.000000', conversionId: SEED_IDS.conversions.gToG }
      ],
      steps: [
        { no: 1, text: 'Rửa sạch cà chua và cắt múi cau vừa ăn.' },
        { no: 2, text: 'Đánh tan trứng gà với một ít muối, chiên chín mềm rồi cho ra đĩa.' },
        { no: 3, text: 'Xào mềm cà chua thành sốt, cho trứng vào đảo đều 2 phút rồi tắt bếp.' }
      ],
      ruleAssessments: [
        [SEED_IDS.rules.allergyShellfish, 'COMPATIBLE'],
        [SEED_IDS.rules.allergyPeanut, 'COMPATIBLE'],
        [SEED_IDS.rules.dietVegetarian, 'COMPATIBLE'],
        [SEED_IDS.rules.tasteNoSpicy, 'COMPATIBLE']
      ]
    },
    {
      recipeId: SEED_IDS.recipes.stirFriedSpinach,
      versionId: SEED_IDS.recipes.stirFriedSpinachV1,
      title: 'Rau muống xào tỏi',
      baseServings: '2.000000',
      ingredients: [
        { no: 1, foodId: SEED_IDS.foods.waterSpinach, qty: '300.000000', conversionId: SEED_IDS.conversions.gToG }
      ],
      steps: [
        { no: 1, text: 'Nhặt và rửa sạch rau muống, để ráo nước.' },
        { no: 2, text: 'Chần nhanh rau muống trong nước sôi 30 giây rồi vớt ra.' },
        { no: 3, text: 'Xào rau trên lửa lớn với tỏi phi thơm, nêm vừa ăn rồi dọn ra đĩa.' }
      ],
      ruleAssessments: [
        [SEED_IDS.rules.allergyShellfish, 'COMPATIBLE'],
        [SEED_IDS.rules.allergyPeanut, 'COMPATIBLE'],
        [SEED_IDS.rules.dietVegetarian, 'COMPATIBLE'],
        [SEED_IDS.rules.tasteNoSpicy, 'COMPATIBLE']
      ]
    },
    {
      recipeId: SEED_IDS.recipes.beefStirFryBroccoli,
      versionId: SEED_IDS.recipes.beefStirFryBroccoliV1,
      title: 'Thịt bò xào bông cải xanh',
      baseServings: '2.000000',
      ingredients: [
        { no: 1, foodId: SEED_IDS.foods.beef, qty: '250.000000', conversionId: SEED_IDS.conversions.gToG },
        { no: 2, foodId: SEED_IDS.foods.broccoli, qty: '300.000000', conversionId: SEED_IDS.conversions.gToG },
        { no: 3, foodId: SEED_IDS.foods.garlic, qty: '15.000000', conversionId: SEED_IDS.conversions.gToG },
        { no: 4, foodId: SEED_IDS.foods.cookingOil, qty: '15.000000', conversionId: SEED_IDS.conversions.mlToMl },
        { no: 5, foodId: SEED_IDS.foods.soySauce, qty: '15.000000', conversionId: SEED_IDS.conversions.mlToMl }
      ],
      steps: [
        { no: 1, text: 'Thái mỏng thịt bò ngang thớ, ướp với nước tương và một ít dầu ăn trong 15 phút.' },
        { no: 2, text: 'Cắt bông cải xanh thành miếng vừa ăn, chần sơ nước sôi 1 phút rồi vớt ra để ráo.' },
        { no: 3, text: 'Phi thơm tỏi, xào nhanh thịt bò trên lửa lớn cho chín tái rồi cho bông cải xanh vào đảo đều 2 phút.' }
      ],
      ruleAssessments: [
        [SEED_IDS.rules.allergyShellfish, 'COMPATIBLE'],
        [SEED_IDS.rules.allergyPeanut, 'COMPATIBLE'],
        [SEED_IDS.rules.dietVegetarian, 'INCOMPATIBLE'],
        [SEED_IDS.rules.tasteNoSpicy, 'COMPATIBLE']
      ]
    },
    {
      recipeId: SEED_IDS.recipes.tofuMushroomBraise,
      versionId: SEED_IDS.recipes.tofuMushroomBraiseV1,
      title: 'Đậu phụ kho nấm hương',
      baseServings: '2.000000',
      ingredients: [
        { no: 1, foodId: SEED_IDS.foods.tofu, qty: '300.000000', conversionId: SEED_IDS.conversions.gToG },
        { no: 2, foodId: SEED_IDS.foods.shiitakeMushroom, qty: '150.000000', conversionId: SEED_IDS.conversions.gToG },
        { no: 3, foodId: SEED_IDS.foods.shallot, qty: '20.000000', conversionId: SEED_IDS.conversions.gToG },
        { no: 4, foodId: SEED_IDS.foods.cookingOil, qty: '15.000000', conversionId: SEED_IDS.conversions.mlToMl },
        { no: 5, foodId: SEED_IDS.foods.soySauce, qty: '25.000000', conversionId: SEED_IDS.conversions.mlToMl }
      ],
      steps: [
        { no: 1, text: 'Cắt đậu phụ thành miếng vuông vừa ăn, áp chảo vàng đều hai mặt.' },
        { no: 2, text: 'Phi thơm hành tím băm với dầu ăn, cho nấm hương vào đảo đều 2 phút.' },
        { no: 3, text: 'Thêm đậu phụ, nước tương và ít nước lọc, kho nhỏ lửa 10 phút cho thấm vị rồi tắt bếp.' }
      ],
      ruleAssessments: [
        [SEED_IDS.rules.allergyShellfish, 'COMPATIBLE'],
        [SEED_IDS.rules.allergyPeanut, 'COMPATIBLE'],
        [SEED_IDS.rules.dietVegetarian, 'COMPATIBLE'],
        [SEED_IDS.rules.tasteNoSpicy, 'COMPATIBLE']
      ]
    },
    {
      recipeId: SEED_IDS.recipes.porkRibsCarrotSoup,
      versionId: SEED_IDS.recipes.porkRibsCarrotSoupV1,
      title: 'Canh sườn heo cà rốt khoai tây',
      baseServings: '4.000000',
      ingredients: [
        { no: 1, foodId: SEED_IDS.foods.porkRibs, qty: '400.000000', conversionId: SEED_IDS.conversions.gToG },
        { no: 2, foodId: SEED_IDS.foods.carrot, qty: '200.000000', conversionId: SEED_IDS.conversions.gToG },
        { no: 3, foodId: SEED_IDS.foods.potato, qty: '250.000000', conversionId: SEED_IDS.conversions.gToG },
        { no: 4, foodId: SEED_IDS.foods.shallot, qty: '20.000000', conversionId: SEED_IDS.conversions.gToG },
        { no: 5, foodId: SEED_IDS.foods.salt, qty: '10.000000', conversionId: SEED_IDS.conversions.gToG }
      ],
      steps: [
        { no: 1, text: 'Chặt sườn heo miếng vừa ăn, chần sơ nước sôi rồi rửa sạch và hầm mềm với hành tím đập dập 25 phút.' },
        { no: 2, text: 'Gọt vỏ cà rốt và khoai tây, cắt khúc vừa ăn rồi thả vào nồi canh.' },
        { no: 3, text: 'Nấu thêm 15 phút đến khi rau củ chín mềm, nêm muối vừa ăn rồi múc ra tô.' }
      ],
      ruleAssessments: [
        [SEED_IDS.rules.allergyShellfish, 'COMPATIBLE'],
        [SEED_IDS.rules.allergyPeanut, 'COMPATIBLE'],
        [SEED_IDS.rules.dietVegetarian, 'INCOMPATIBLE'],
        [SEED_IDS.rules.tasteNoSpicy, 'COMPATIBLE']
      ]
    },
    {
      recipeId: SEED_IDS.recipes.panSearedSalmon,
      versionId: SEED_IDS.recipes.panSearedSalmonV1,
      title: 'Cá hồi áp chảo bông cải xanh',
      baseServings: '2.000000',
      ingredients: [
        { no: 1, foodId: SEED_IDS.foods.salmon, qty: '300.000000', conversionId: SEED_IDS.conversions.gToG },
        { no: 2, foodId: SEED_IDS.foods.broccoli, qty: '200.000000', conversionId: SEED_IDS.conversions.gToG },
        { no: 3, foodId: SEED_IDS.foods.garlic, qty: '15.000000', conversionId: SEED_IDS.conversions.gToG },
        { no: 4, foodId: SEED_IDS.foods.cookingOil, qty: '15.000000', conversionId: SEED_IDS.conversions.mlToMl },
        { no: 5, foodId: SEED_IDS.foods.salt, qty: '5.000000', conversionId: SEED_IDS.conversions.gToG }
      ],
      steps: [
        { no: 1, text: 'Thấm khô phi lê cá hồi, rắc nhẹ muối đều hai mặt.' },
        { no: 2, text: 'Áp chảo cá hồi với dầu ăn và tỏi đập dập mỗi mặt 3 phút đến khi vàng giòn phần da.' },
        { no: 3, text: 'Luộc hoặc áp chảo sơ bông cải xanh ăn kèm cùng cá hồi nóng.' }
      ],
      ruleAssessments: [
        [SEED_IDS.rules.allergyShellfish, 'COMPATIBLE'],
        [SEED_IDS.rules.allergyPeanut, 'COMPATIBLE'],
        [SEED_IDS.rules.dietVegetarian, 'INCOMPATIBLE'],
        [SEED_IDS.rules.tasteNoSpicy, 'COMPATIBLE']
      ]
    },
    {
      recipeId: SEED_IDS.recipes.braisedPorkBelly,
      versionId: SEED_IDS.recipes.braisedPorkBellyV1,
      title: 'Thịt ba chỉ kho tiêu',
      baseServings: '3.000000',
      ingredients: [
        { no: 1, foodId: SEED_IDS.foods.porkBelly, qty: '400.000000', conversionId: SEED_IDS.conversions.gToG },
        { no: 2, foodId: SEED_IDS.foods.fishSauce, qty: '30.000000', conversionId: SEED_IDS.conversions.mlToMl },
        { no: 3, foodId: SEED_IDS.foods.sugar, qty: '20.000000', conversionId: SEED_IDS.conversions.gToG },
        { no: 4, foodId: SEED_IDS.foods.blackPepper, qty: '5.000000', conversionId: SEED_IDS.conversions.gToG },
        { no: 5, foodId: SEED_IDS.foods.garlic, qty: '15.000000', conversionId: SEED_IDS.conversions.gToG }
      ],
      steps: [
        { no: 1, text: 'Cắt thịt ba chỉ miếng vừa ăn, ướp với nước mắm, đường và tỏi băm trong 20 phút.' },
        { no: 2, text: 'Đảo thịt trên lửa vừa đến khi săn lại, thêm ít nước lọc đun nhỏ lửa 20 phút cho cạn sệt.' },
        { no: 3, text: 'Rắc tiêu đen xay thơm rồi tắt bếp, dùng nóng với cơm trắng.' }
      ],
      ruleAssessments: [
        [SEED_IDS.rules.allergyShellfish, 'COMPATIBLE'],
        [SEED_IDS.rules.allergyPeanut, 'COMPATIBLE'],
        [SEED_IDS.rules.dietVegetarian, 'INCOMPATIBLE'],
        [SEED_IDS.rules.tasteNoSpicy, 'INCOMPATIBLE']
      ]
    },
    {
      recipeId: SEED_IDS.recipes.mushroomCabbageSoup,
      versionId: SEED_IDS.recipes.mushroomCabbageSoupV1,
      title: 'Canh nấm hương bắp cải chay',
      baseServings: '3.000000',
      ingredients: [
        { no: 1, foodId: SEED_IDS.foods.shiitakeMushroom, qty: '150.000000', conversionId: SEED_IDS.conversions.gToG },
        { no: 2, foodId: SEED_IDS.foods.cabbage, qty: '300.000000', conversionId: SEED_IDS.conversions.gToG },
        { no: 3, foodId: SEED_IDS.foods.carrot, qty: '100.000000', conversionId: SEED_IDS.conversions.gToG },
        { no: 4, foodId: SEED_IDS.foods.ginger, qty: '10.000000', conversionId: SEED_IDS.conversions.gToG },
        { no: 5, foodId: SEED_IDS.foods.salt, qty: '8.000000', conversionId: SEED_IDS.conversions.gToG }
      ],
      steps: [
        { no: 1, text: 'Rửa sạch nấm hương, bắp cải và cà rốt; cắt miếng vừa ăn.' },
        { no: 2, text: 'Đun sôi nước với vài lát gừng đập dập, cho cà rốt và nấm hương vào nấu 8 phút.' },
        { no: 3, text: 'Thả bắp cải vào nấu chín tới, nêm muối vừa ăn rồi múc ra tô.' }
      ],
      ruleAssessments: [
        [SEED_IDS.rules.allergyShellfish, 'COMPATIBLE'],
        [SEED_IDS.rules.allergyPeanut, 'COMPATIBLE'],
        [SEED_IDS.rules.dietVegetarian, 'COMPATIBLE'],
        [SEED_IDS.rules.tasteNoSpicy, 'COMPATIBLE']
      ]
    }
  ];

  for (const rec of curatedRecipes) {
    await client.query(
      `INSERT INTO recipe (
         recipe_id, owner_scope_id, created_by, origin, source_candidate_id, status, version_no
       ) VALUES ($1, NULL, $2, 'CURATED', NULL, 'ACTIVE', 1)
       ON CONFLICT (recipe_id) DO NOTHING`,
      [rec.recipeId, adminAccountId]
    );

    await client.query(
      `INSERT INTO recipe_version (
         recipe_version_id, recipe_id, revision_no, title, base_servings, safety_reviewed
       ) VALUES ($1, $2, 1, $3, $4::numeric, TRUE)
       ON CONFLICT (recipe_version_id) DO NOTHING`,
      [rec.versionId, rec.recipeId, rec.title, rec.baseServings]
    );

    for (const ing of rec.ingredients) {
      await client.query(
        `INSERT INTO recipe_ingredient (
           recipe_version_id, ingredient_no, food_id, quantity, conversion_id
         ) VALUES ($1, $2, $3, $4::numeric, $5)
         ON CONFLICT (recipe_version_id, ingredient_no) DO NOTHING`,
        [rec.versionId, ing.no, ing.foodId, ing.qty, ing.conversionId]
      );
    }

    for (const step of rec.steps) {
      await client.query(
        `INSERT INTO recipe_step (recipe_version_id, step_no, instruction)
         VALUES ($1, $2, $3)
         ON CONFLICT (recipe_version_id, step_no) DO NOTHING`,
        [rec.versionId, step.no, step.text]
      );
    }

    for (const [ruleId, assessment] of rec.ruleAssessments) {
      await client.query(
        `INSERT INTO recipe_rule (recipe_version_id, rule_id, assessment, evidence_note)
         VALUES ($1, $2, $3, 'Seeded curated recipe assessment')
         ON CONFLICT (recipe_version_id, rule_id) DO NOTHING`,
        [rec.versionId, ruleId, assessment]
      );
    }
  }
}

export async function seedDatabase(pool: Pool, adminOptions: AdminSeedOptions): Promise<SeedResult> {
  // Validate password before acquiring any DB connection
  assertValidPasswordBytes(adminOptions.password, 'BOOTSTRAP_ADMIN_PASSWORD');

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const adminResult = await seedAdminInClient(client, adminOptions);
    await seedMinimalCatalogInClient(client, adminResult.adminAccountId);
    await client.query('COMMIT');
    return adminResult;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}
