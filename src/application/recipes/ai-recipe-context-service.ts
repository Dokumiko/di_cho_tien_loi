import { Decimal } from 'decimal.js';
import type { IAccessGuard } from '../../contracts/access.js';
import type {
  AdditionalRuleInput,
  AiContext,
  ProviderIngredientSummary,
  ProviderPayload,
  SuggestCommand
} from '../../contracts/ai-recipes.js';
import type { CatalogLookup } from '../../contracts/catalog.js';
import type {
  BusinessDate,
  Caller,
  Clock,
  DecimalString,
  Id,
  ScopeAccess
} from '../../contracts/common.js';
import { AppError, type FieldError } from '../../contracts/errors.js';
import type { InventoryReadRepository, LotView } from '../../contracts/inventory.js';
import type {
  ConstraintBundle,
  DinerConstraintStamp,
  IProfileConstraintReader
} from '../../contracts/profile.js';
import type { TxContext } from '../../contracts/tx.js';
import {
  DINER_CONSTRAINTS_UNAVAILABLE_MESSAGE,
  isValidUuid
} from '../../domain/identity/profile-constraints.js';
import { assertAnonymizedProviderPayload } from '../../domain/recipes/recipe-validation-service.js';
import { assertValidBusinessDate } from '../../domain/shared/clock.js';
import {
  ExactDecimal,
  type ExactDecimalValue,
  formatCanonicalDecimal,
  parseDecimalInput,
  roundHalfUp6,
  STORAGE_SCALE
} from '../../domain/shared/decimal.js';

/**
 * AIRecipeContextService (control) for UC-11 SQ-11 & H4 reuse post-check (TKCT-BT-1.0).
 *
 * Responsibilities:
 * - `buildContext`: validates `SuggestCommand`, reads H1 `ConstraintBundle` and H2
 *   `InventorySnapshot` WITHOUT holding DB locks while waiting for external AI provider,
 *   and builds the strictly anonymized `ProviderPayload` (zero UUIDs/emails/secrets).
 * - `refreshContext`: re-reads live permissions, diner constraints, catalog rules, and
 *   inventory snapshot inside the post-check TX:
 *   - Rejects any loss of scope/session (401/404) or diner consent/confirmation (422).
 *   - Rejects ANY change in `grantVersion` or `membershipVersion` during provider wait
 *     (422 `DINER_CONSTRAINTS_UNAVAILABLE`, `[BT-R01]`, AI-T07 — even revoke->re-grant!).
 *   - Uses fresh `profileVersion`, catalog rules, and `InventorySnapshot` (e.g. v5 -> v6)
 *     when inventory or profile constraints changed legitimately.
 */

const MAX_OPTION_ARRAY_ITEMS = 100;
const MAX_PURCHASABLE_FOOD_NAMES = 200;
const NON_ANONYMOUS_NAME = /@|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

export { assertAnonymizedProviderPayload };

interface ValidatedSuggestOptions {
  readonly servings: DecimalString;
  readonly cookDate: BusinessDate;
  readonly prioritizeExpiry: boolean;
  readonly allowMissingIngredients: boolean;
  readonly dinerIds: readonly Id[];
  readonly preferFoodIds: readonly Id[];
  readonly excludeFoodIds: readonly Id[];
  readonly additionalRules: readonly AdditionalRuleInput[];
}

function validateUuidArray(
  items: readonly Id[] | undefined,
  fieldName: string,
  fieldErrors: FieldError[]
): Id[] {
  if (!items || items.length === 0) {
    return [];
  }
  if (items.length > MAX_OPTION_ARRAY_ITEMS) {
    fieldErrors.push({
      field: fieldName,
      code: 'MAX_ITEMS_EXCEEDED',
      message: `Tối đa ${MAX_OPTION_ARRAY_ITEMS} phần tử cho "${fieldName}".`
    });
    return [];
  }
  const seen = new Set<string>();
  const result: Id[] = [];
  for (let i = 0; i < items.length; i += 1) {
    const id = items[i]!;
    if (!isValidUuid(id)) {
      fieldErrors.push({
        field: `${fieldName}[${i}]`,
        code: 'INVALID_UUID',
        message: 'Giá trị mã định danh phải là UUID hợp lệ.'
      });
      continue;
    }
    const lower = id.toLowerCase();
    if (seen.has(lower)) {
      fieldErrors.push({
        field: `${fieldName}[${i}]`,
        code: 'DUPLICATE_ITEM',
        message: `Danh sách "${fieldName}" không được chứa phần tử trùng lặp.`
      });
      continue;
    }
    seen.add(lower);
    result.push(id);
  }
  return result;
}

function hasConsentOrMembershipStampChanged(
  beforeStamps: readonly DinerConstraintStamp[],
  afterStamps: readonly DinerConstraintStamp[]
): boolean {
  if (beforeStamps.length !== afterStamps.length) {
    return true;
  }
  const beforeMap = new Map<Id, DinerConstraintStamp>();
  for (const s of beforeStamps) {
    beforeMap.set(s.accountId, s);
  }
  for (const after of afterStamps) {
    const before = beforeMap.get(after.accountId);
    if (!before) {
      return true;
    }
    if (
      before.grantVersion !== after.grantVersion ||
      before.membershipVersion !== after.membershipVersion
    ) {
      return true;
    }
  }
  return false;
}

export class AIRecipeContextService {
  constructor(
    private readonly accessGuard: IAccessGuard,
    private readonly profileConstraintReader: IProfileConstraintReader,
    private readonly inventoryReadRepo: InventoryReadRepository,
    private readonly catalogLookup: CatalogLookup,
    private readonly clock: Clock
  ) {}

  async buildContext(
    caller: Caller,
    scopeId: Id,
    input: SuggestCommand,
    tx?: TxContext,
    preauthorizedAccess?: ScopeAccess
  ): Promise<AiContext> {
    const access =
      preauthorizedAccess ?? (await this.accessGuard.authorize(caller, scopeId, 'AI_SUGGEST', tx));
    const todayBusinessDate = this.clock.todayBusinessDate();
    const validated = this.validateCommandInput(input, todayBusinessDate, true);

    const constraintBundle = await this.profileConstraintReader.readForDiners(
      access,
      validated.dinerIds,
      tx
    );

    return this.assembleContext(access, validated, constraintBundle, tx, {
      isRecheck: false,
      includePurchasableFoods: true
    });
  }

  async refreshContext(
    caller: Caller,
    scopeId: Id,
    input: SuggestCommand,
    before: AiContext,
    tx: TxContext
  ): Promise<AiContext> {
    // Re-authorize live session & scope inside post-check TX (401 / 404 if lost)
    const currentAccess = await this.accessGuard.authorize(caller, scopeId, 'AI_SUGGEST', tx);
    const todayBusinessDate = this.clock.todayBusinessDate();
    // Preserve the validated cookDate from the request without failing if midnight just crossed
    // by a second unless cookDate was explicitly invalid; still re-validate options/rules.
    const validated: ValidatedSuggestOptions = {
      ...this.validateCommandInput(input, todayBusinessDate, false),
      cookDate: before.cookDate
    };

    const currentBundle = await this.profileConstraintReader.readForDiners(
      currentAccess,
      validated.dinerIds,
      tx
    );

    // [BT-R01] / AI-T07: Any revoke or revoke->re-grant or membership version change while waiting
    // MUST reject with 422 DINER_CONSTRAINTS_UNAVAILABLE (never fall back to bypass consent).
    if (
      hasConsentOrMembershipStampChanged(
        before.constraintBundle.stamps,
        currentBundle.stamps
      )
    ) {
      throw AppError.validationFailed(
        DINER_CONSTRAINTS_UNAVAILABLE_MESSAGE,
        undefined,
        'DINER_CONSTRAINTS_UNAVAILABLE'
      );
    }

    return this.assembleContext(currentAccess, validated, currentBundle, tx, {
      isRecheck: false,
      includePurchasableFoods: false
    });
  }

  /**
   * Builds a live post-validation `AiContext` for H4 `RecipeSourceReader.resolveForPlan`
   * when rechecking a persisted AI/FALLBACK candidate using stored `AI_REQUEST_DINER`,
   * `AI_REQUEST_RULE`, and `AI_REQUEST_EXCLUDED_FOOD` (`[BT-R02]`).
   */
  async buildCandidateRecheckContext(
    access: AiContext['access'],
    params: {
      readonly dinerIds: readonly Id[];
      readonly servings: DecimalString;
      readonly cookDate: BusinessDate;
      readonly prioritizeExpiry: boolean;
      readonly additionalRules: readonly AdditionalRuleInput[];
      readonly excludeFoodIds: readonly Id[];
    },
    tx?: TxContext
  ): Promise<AiContext> {
    const constraintBundle = await this.profileConstraintReader.readForDiners(
      access,
      params.dinerIds,
      tx
    );

    const validated: ValidatedSuggestOptions = {
      servings: params.servings,
      cookDate: params.cookDate,
      prioritizeExpiry: params.prioritizeExpiry,
      allowMissingIngredients: false, // recheck never calls the provider
      dinerIds: params.dinerIds,
      preferFoodIds: [],
      excludeFoodIds: params.excludeFoodIds,
      additionalRules: params.additionalRules
    };

    return this.assembleContext(access, validated, constraintBundle, tx, {
      isRecheck: true,
      includePurchasableFoods: false
    });
  }

  private validateCommandInput(
    input: SuggestCommand,
    todayBusinessDate: BusinessDate,
    enforceNotBeforeToday: boolean
  ): ValidatedSuggestOptions {
    const fieldErrors: FieldError[] = [];

    let servings: DecimalString = '1';
    try {
      const servingsDec = parseDecimalInput(input.servings, 'servings', {
        allowZero: false,
        allowNegative: false
      });
      servings = roundHalfUp6(servingsDec, {
        fieldName: 'servings',
        allowZero: false,
        allowNegative: false
      });
    } catch (err) {
      if (err instanceof AppError && err.fieldErrors) {
        fieldErrors.push(...err.fieldErrors);
      } else {
        fieldErrors.push({
          field: 'servings',
          code: 'INVALID_SERVINGS',
          message: 'Khẩu phần phải là số dương hợp lệ.'
        });
      }
    }

    let cookDate: BusinessDate = todayBusinessDate;
    if (input.cookDate !== undefined) {
      try {
        cookDate = assertValidBusinessDate(input.cookDate, 'cookDate');
        if (enforceNotBeforeToday && cookDate < todayBusinessDate) {
          fieldErrors.push({
            field: 'cookDate',
            code: 'PAST_COOK_DATE',
            message: 'Ngày nấu dự kiến không được trước ngày hiện tại.'
          });
        }
      } catch (err) {
        if (err instanceof AppError && err.fieldErrors) {
          fieldErrors.push(...err.fieldErrors);
        } else {
          fieldErrors.push({
            field: 'cookDate',
            code: 'INVALID_DATE',
            message: 'Ngày nấu không đúng định dạng YYYY-MM-DD.'
          });
        }
      }
    }

    if (input.dinerIds.length < 1 || input.dinerIds.length > MAX_OPTION_ARRAY_ITEMS) {
      fieldErrors.push({
        field: 'dinerIds',
        code: 'INVALID_LENGTH',
        message: `Danh sách người ăn phải từ 1 đến ${MAX_OPTION_ARRAY_ITEMS} người.`
      });
    }
    const dinerIds = validateUuidArray(input.dinerIds, 'dinerIds', fieldErrors);
    const preferFoodIds = validateUuidArray(input.preferFoodIds, 'preferFoodIds', fieldErrors);
    const excludeFoodIds = validateUuidArray(input.excludeFoodIds, 'excludeFoodIds', fieldErrors);

    const excludeLower = new Set(excludeFoodIds.map((id) => id.toLowerCase()));
    for (let i = 0; i < preferFoodIds.length; i += 1) {
      if (excludeLower.has(preferFoodIds[i]!.toLowerCase())) {
        fieldErrors.push({
          field: `preferFoodIds[${i}]`,
          code: 'CONFLICTING_FOOD_FILTER',
          message: 'Không được vừa ưu tiên vừa loại trừ cùng một thực phẩm.'
        });
      }
    }

    const additionalRules: AdditionalRuleInput[] = [];
    if (input.additionalRules && input.additionalRules.length > 0) {
      if (input.additionalRules.length > MAX_OPTION_ARRAY_ITEMS) {
        fieldErrors.push({
          field: 'additionalRules',
          code: 'MAX_ITEMS_EXCEEDED',
          message: `Tối đa ${MAX_OPTION_ARRAY_ITEMS} quy tắc bổ sung.`
        });
      } else {
        const seenRules = new Set<string>();
        for (let i = 0; i < input.additionalRules.length; i += 1) {
          const r = input.additionalRules[i]!;
          if (!isValidUuid(r.ruleId)) {
            fieldErrors.push({
              field: `additionalRules[${i}].ruleId`,
              code: 'INVALID_UUID',
              message: 'Mã quy tắc bổ sung phải là UUID hợp lệ.'
            });
            continue;
          }
          if (r.strength !== 'HARD' && r.strength !== 'SOFT') {
            fieldErrors.push({
              field: `additionalRules[${i}].strength`,
              code: 'INVALID_STRENGTH',
              message: 'Mức độ quy tắc bổ sung phải là HARD hoặc SOFT.'
            });
            continue;
          }
          const lower = r.ruleId.toLowerCase();
          if (seenRules.has(lower)) {
            fieldErrors.push({
              field: `additionalRules[${i}].ruleId`,
              code: 'DUPLICATE_RULE',
              message: 'Quy tắc bổ sung không được trùng lặp.'
            });
            continue;
          }
          seenRules.add(lower);
          additionalRules.push({
            ruleId: r.ruleId,
            strength: r.strength
          });
        }
      }
    }

    if (fieldErrors.length > 0) {
      throw AppError.validationFailed('Tham số yêu cầu gợi ý món ăn không hợp lệ.', fieldErrors);
    }

    return {
      servings: formatCanonicalDecimal(servings),
      cookDate,
      prioritizeExpiry: input.prioritizeExpiry ?? false,
      allowMissingIngredients: input.allowMissingIngredients ?? false,
      dinerIds,
      preferFoodIds,
      excludeFoodIds,
      additionalRules
    };
  }

  private async assembleContext(
    access: AiContext['access'],
    validated: ValidatedSuggestOptions,
    constraintBundle: ConstraintBundle,
    tx?: TxContext,
    options: {
      readonly isRecheck?: boolean;
      readonly includePurchasableFoods?: boolean;
    } = {}
  ): Promise<AiContext> {
    const isRecheck = options.isRecheck ?? false;
    const includePurchasableFoods = options.includePurchasableFoods ?? !isRecheck;
    // 1. Validate additionalRules against CatalogLookup and merge with diner rules
    //    (SQ-11: additionalRules cannot weaken existing HARD rules; stronger strength wins).
    const allRuleIds = [
      ...new Set([
        ...constraintBundle.hardRules,
        ...constraintBundle.softRules,
        ...validated.additionalRules.map((r) => r.ruleId)
      ])
    ];
    const rulesMap =
      allRuleIds.length > 0
        ? await this.catalogLookup.getDietaryRulesByIds(allRuleIds, tx)
        : new Map();

    const ruleFieldErrors: FieldError[] = [];
    for (let i = 0; i < validated.additionalRules.length; i += 1) {
      const addRule = validated.additionalRules[i]!;
      const info = rulesMap.get(addRule.ruleId);
      if (!info || info.status !== 'ACTIVE') {
        if (isRecheck) {
          if (addRule.strength === 'HARD') {
            throw AppError.validationFailed(
              'Không thể dùng công thức này ở thời điểm hiện tại.',
              undefined,
              'RECIPE_UNAVAILABLE'
            );
          }
          continue;
        }
        ruleFieldErrors.push({
          field: `additionalRules[${i}].ruleId`,
          code: 'RULE_UNAVAILABLE',
          message: 'Quy tắc ăn uống bổ sung không tồn tại hoặc đã ngừng sử dụng.'
        });
        continue;
      }
      if (info.ruleKind === 'ALLERGEN' && addRule.strength !== 'HARD') {
        ruleFieldErrors.push({
          field: `additionalRules[${i}].strength`,
          code: 'ALLERGEN_MUST_BE_HARD',
          message: 'Quy tắc dị ứng luôn phải áp dụng ở mức HARD.'
        });
        continue;
      }
      if (addRule.strength === 'HARD' && !info.hasEvaluator) {
        throw AppError.validationFailed(
          DINER_CONSTRAINTS_UNAVAILABLE_MESSAGE,
          undefined,
          'DINER_CONSTRAINTS_UNAVAILABLE'
        );
      }
    }
    if (ruleFieldErrors.length > 0) {
      throw AppError.validationFailed(
        'Quy tắc ăn uống bổ sung không hợp lệ.',
        ruleFieldErrors
      );
    }

    const effectiveHardSet = new Set<Id>(constraintBundle.hardRules);
    const effectiveSoftSet = new Set<Id>(constraintBundle.softRules);

    for (const addRule of validated.additionalRules) {
      if (addRule.strength === 'HARD') {
        effectiveHardSet.add(addRule.ruleId);
        effectiveSoftSet.delete(addRule.ruleId);
      } else if (!effectiveHardSet.has(addRule.ruleId)) {
        effectiveSoftSet.add(addRule.ruleId);
      }
    }

    const effectiveHardRules = [...effectiveHardSet].sort();
    const effectiveSoftRules = [...effectiveSoftSet].sort();

    // 2. Read consistent inventory snapshot (503 on source failure, never fake [])
    const snapshot = await this.inventoryReadRepo.snapshot(access, undefined, tx);

    // 3. Load catalog metadata for preferFoodIds, excludeFoodIds, and snapshot lot foods/units
    const lotFoodIds = snapshot.lots
      .map((l) => l.foodId)
      .filter((id): id is Id => id !== null);
    const allFoodIdsToCheck = [
      ...new Set([...validated.preferFoodIds, ...validated.excludeFoodIds, ...lotFoodIds])
    ];

    const foodsMap =
      allFoodIdsToCheck.length > 0
        ? await this.catalogLookup.getFoodsByIds(allFoodIdsToCheck, tx)
        : new Map();

    const foodFieldErrors: FieldError[] = [];
    for (let i = 0; i < validated.preferFoodIds.length; i += 1) {
      const f = foodsMap.get(validated.preferFoodIds[i]!);
      if (!f || f.status !== 'ACTIVE') {
        foodFieldErrors.push({
          field: `preferFoodIds[${i}]`,
          code: 'FOOD_UNAVAILABLE',
          message: 'Thực phẩm ưu tiên không tồn tại hoặc đã ngừng sử dụng.'
        });
      }
    }
    for (let i = 0; i < validated.excludeFoodIds.length; i += 1) {
      const f = foodsMap.get(validated.excludeFoodIds[i]!);
      if (!isRecheck && (!f || f.status !== 'ACTIVE')) {
        foodFieldErrors.push({
          field: `excludeFoodIds[${i}]`,
          code: 'FOOD_UNAVAILABLE',
          message: 'Thực phẩm loại trừ không tồn tại hoặc đã ngừng sử dụng.'
        });
      }
    }
    if (foodFieldErrors.length > 0) {
      throw AppError.validationFailed(
        'Danh sách thực phẩm ưu tiên/loại trừ không hợp lệ.',
        foodFieldErrors
      );
    }

    // 4. Filter usable lots for cookDate: mapped to ACTIVE standard food, positive balance, expiryDate >= cookDate
    const usableLots: LotView[] = [];
    const standardUnitIds = new Set<Id>();

    for (const lot of snapshot.lots) {
      if (
        lot.foodId === null ||
        lot.standardQuantity === null ||
        lot.standardUnitId === null
      ) {
        continue;
      }
      if (lot.expiryDate < validated.cookDate) {
        continue;
      }
      const food = foodsMap.get(lot.foodId);
      if (!food || food.status !== 'ACTIVE') {
        continue;
      }
      const stdQty = new ExactDecimal(lot.standardQuantity);
      if (stdQty.lte(0)) {
        continue;
      }
      usableLots.push(lot);
      standardUnitIds.add(lot.standardUnitId);
    }

    const unitsMap =
      standardUnitIds.size > 0
        ? await this.catalogLookup.getUnitsByIds([...standardUnitIds], tx)
        : new Map();

    // Aggregate usable lots by (foodId, standardUnitId) for anonymized ProviderPayload
    const aggMap = new Map<
      string,
      { catalogName: string; unitCode: string; totalQty: ExactDecimalValue; foodId: Id; minExpiry: string }
    >();

    for (const lot of usableLots) {
      const food = foodsMap.get(lot.foodId!);
      const unit = unitsMap.get(lot.standardUnitId!);
      if (!food || !unit || unit.status !== 'ACTIVE') {
        continue;
      }
      const key = `${food.foodId}::${unit.unitId}`;
      const lotStd = new ExactDecimal(lot.standardQuantity!);
      const existing = aggMap.get(key);
      if (existing) {
        existing.totalQty = existing.totalQty.plus(lotStd);
        if (lot.expiryDate < existing.minExpiry) {
          existing.minExpiry = lot.expiryDate;
        }
      } else {
        aggMap.set(key, {
          catalogName: food.name,
          unitCode: unit.code,
          totalQty: lotStd,
          foodId: food.foodId,
          minExpiry: lot.expiryDate
        });
      }
    }

    const providerIngredients: ProviderIngredientSummary[] = [...aggMap.values()]
      .filter((item) => !NON_ANONYMOUS_NAME.test(item.catalogName))
      .sort((a, b) => {
        // The prompt tells the LLM to favour the head of the list when prioritizeExpiry is set,
        // so the head must be the soonest-expiring food, not the alphabetically first one.
        if (validated.prioritizeExpiry && a.minExpiry !== b.minExpiry) {
          return a.minExpiry < b.minExpiry ? -1 : 1;
        }
        const nameCmp = a.catalogName.localeCompare(b.catalogName, 'vi');
        return nameCmp !== 0 ? nameCmp : a.unitCode.localeCompare(b.unitCode);
      })
      .map((item) => ({
        catalogName: item.catalogName,
        availableQuantity: formatCanonicalDecimal(
          item.totalQty.toDecimalPlaces(STORAGE_SCALE, Decimal.ROUND_HALF_UP)
        ),
        unitCode: item.unitCode
      }));

    const availableFoodIds = [...new Set([...aggMap.values()].map((i) => i.foodId))].sort();
    const isEmptyInventory = providerIngredients.length === 0;

    const hardRuleCodes = effectiveHardRules
      .map((id) => rulesMap.get(id)?.code)
      .filter((code): code is string => Boolean(code))
      .sort();
    const softRuleCodes = effectiveSoftRules
      .map((id) => rulesMap.get(id)?.code)
      .filter((code): code is string => Boolean(code))
      .sort();
    const preferFoodNames = validated.preferFoodIds
      .map((id) => foodsMap.get(id)?.name)
      .filter((name): name is string => Boolean(name) && !NON_ANONYMOUS_NAME.test(name));
    const excludeFoodNames = validated.excludeFoodIds
      .map((id) => foodsMap.get(id)?.name)
      .filter((name): name is string => Boolean(name) && !NON_ANONYMOUS_NAME.test(name));

    let purchasableFoodNames: string[] = [];
    if (validated.allowMissingIngredients && includePurchasableFoods) {
      const options = await this.catalogLookup.listActiveOptions(
        'FOOD',
        {},
        { page: 1, pageSize: MAX_PURCHASABLE_FOOD_NAMES },
        tx
      );
      const inStockFoodIds = new Set(availableFoodIds.map((id) => id.toLowerCase()));
      const excludedFoodIds = new Set(validated.excludeFoodIds.map((id) => id.toLowerCase()));
      let eligibleOptions = options.items.filter(
        (o) =>
          !inStockFoodIds.has(o.id.toLowerCase()) &&
          !excludedFoodIds.has(o.id.toLowerCase()) &&
          !NON_ANONYMOUS_NAME.test(o.label)
      );

      if (effectiveHardRules.length > 0 && eligibleOptions.length > 0) {
        const evidence = await this.catalogLookup.checkRuleEvidence(
          eligibleOptions.map((o) => o.id),
          effectiveHardRules,
          tx
        );
        const disallowedFoodIds = new Set<string>();
        for (const entry of evidence.entries) {
          if (entry.verdict !== 'COMPATIBLE') {
            disallowedFoodIds.add(entry.foodId.toLowerCase());
          }
        }
        eligibleOptions = eligibleOptions.filter(
          (o) => !disallowedFoodIds.has(o.id.toLowerCase())
        );
      }

      purchasableFoodNames = eligibleOptions
        .map((o) => o.label)
        .sort((a, b) => a.localeCompare(b, 'vi'));
    }

    const providerPayload: ProviderPayload = {
      servings: validated.servings,
      ingredients: providerIngredients,
      hardRuleCodes,
      softRuleCodes,
      preferFoodNames,
      excludeFoodNames,
      prioritizeExpiry: validated.prioritizeExpiry,
      ...(validated.allowMissingIngredients
        ? { allowMissingIngredients: true, purchasableFoodNames }
        : {})
    };

    assertAnonymizedProviderPayload(providerPayload);

    return {
      access,
      dinerIds: validated.dinerIds,
      servings: validated.servings,
      cookDate: validated.cookDate,
      prioritizeExpiry: validated.prioritizeExpiry,
      preferFoodIds: validated.preferFoodIds,
      excludeFoodIds: validated.excludeFoodIds,
      additionalRules: validated.additionalRules,
      constraintBundle,
      effectiveHardRules,
      effectiveSoftRules,
      snapshot,
      usableLots,
      availableFoodIds,
      isEmptyInventory,
      providerPayload
    };
  }
}
