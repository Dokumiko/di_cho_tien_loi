import type {
  AIRecipeProvider,
  ProviderPayload,
  ProviderResult
} from '../../contracts/ai-recipes.js';
import {
  assertAnonymizedProviderPayload,
  parseAndValidateRawProviderOutput
} from '../../domain/recipes/recipe-validation-service.js';

/**
 * DeterministicMockAIProvider — default offline `AIRecipeProvider` (`AI_PROVIDER_MODE=mock`, Q7).
 *
 * Properties:
 * - 100% deterministic for identical `ProviderPayload`; zero network or DB access.
 * - Verifies outbound payload anonymization (`assertAnonymizedProviderPayload`).
 * - Passes every generated or scripted output through `parseAndValidateRawProviderOutput`
 *   so schema/bound/security rules behave identically to `HttpJsonAIProvider`.
 * - Supports deterministic scenario hooks (`TIMEOUT`, `UNAVAILABLE`, `MALFORMED_JSON`,
 *   `UNSAFE_DIRECTIVE`, or custom handler) to exercise AI-T01..AI-T08 offline.
 */

export type MockAiBehavior =
  | { readonly mode: 'DEFAULT' }
  | { readonly mode: 'TIMEOUT'; readonly delayMs?: number }
  | { readonly mode: 'UNAVAILABLE'; readonly errorCode?: string }
  | { readonly mode: 'RAW_OUTPUT'; readonly raw: unknown }
  | {
      readonly mode: 'CUSTOM';
      readonly handler: (
        payload: ProviderPayload,
        deadlineMs: number
      ) => Promise<ProviderResult | { readonly raw: unknown }> | ProviderResult | { readonly raw: unknown };
    };

interface CulinaryTemplate {
  readonly title: string;
  readonly baseServings: string;
  readonly primaryFood: string;
  readonly ingredients: ReadonlyArray<{
    readonly name: string;
    readonly quantity: string;
    readonly unitCode: string;
  }>;
  readonly steps: readonly string[];
  readonly containsMeatOrSeafood: boolean;
  readonly allergenCode?: string;
}

const DEFAULT_TEMPLATES: readonly CulinaryTemplate[] = [
  {
    title: 'Trứng sốt cà chua',
    baseServings: '2',
    primaryFood: 'Cà chua',
    ingredients: [
      { name: 'Trứng gà', quantity: '3', unitCode: 'piece' },
      { name: 'Cà chua', quantity: '200', unitCode: 'g' }
    ],
    steps: [
      'Rửa sạch cà chua, thái múi cau vừa ăn.',
      'Đánh đều trứng gà và chiên chín mềm trên chảo nóng.',
      'Xào mềm cà chua tạo sốt, cho trứng vào đảo đều 2 phút rồi tắt bếp.'
    ],
    containsMeatOrSeafood: false
  },
  {
    title: 'Cà chua nướng thảo mộc',
    baseServings: '2',
    primaryFood: 'Cà chua',
    ingredients: [{ name: 'Cà chua', quantity: '500', unitCode: 'g' }],
    steps: [
      'Rửa sạch cà chua, bổ đôi và xếp lên khay.',
      'Nướng ở 180 độ C trong 15 phút đến khi cà chua chín mềm thơm.'
    ],
    containsMeatOrSeafood: false
  },
  {
    title: 'Rau muống xào thanh đạm',
    baseServings: '2',
    primaryFood: 'Rau muống',
    ingredients: [{ name: 'Rau muống', quantity: '300', unitCode: 'g' }],
    steps: [
      'Nhặt và rửa sạch rau muống, để ráo nước.',
      'Chần sơ rau muống qua nước sôi 30 giây rồi xào nhanh trên lửa lớn.'
    ],
    containsMeatOrSeafood: false
  },
  {
    title: 'Ức gà áp chảo cà chua',
    baseServings: '2',
    primaryFood: 'Ức gà',
    ingredients: [
      { name: 'Ức gà', quantity: '300', unitCode: 'g' },
      { name: 'Cà chua', quantity: '150', unitCode: 'g' }
    ],
    steps: [
      'Thái lát ức gà vừa ăn và áp chảo vàng đều hai mặt.',
      'Thêm cà chua thái lát vào đảo nhẹ 3 phút cho thấm vị.'
    ],
    containsMeatOrSeafood: true
  },
  {
    title: 'Thịt ba chỉ rang cháy cạnh',
    baseServings: '2',
    primaryFood: 'Thịt ba chỉ',
    ingredients: [{ name: 'Thịt ba chỉ', quantity: '300', unitCode: 'g' }],
    steps: [
      'Thái miếng thịt ba chỉ vừa ăn, chần sơ qua nước ấm.',
      'Rang thịt trên lửa vừa đến khi xém vàng hai mặt.'
    ],
    containsMeatOrSeafood: true
  },
  {
    title: 'Tôm tươi hấp cà chua',
    baseServings: '2',
    primaryFood: 'Tôm tươi',
    ingredients: [
      { name: 'Tôm tươi', quantity: '250', unitCode: 'g' },
      { name: 'Cà chua', quantity: '100', unitCode: 'g' }
    ],
    steps: [
      'Làm sạch tôm tươi, để ráo.',
      'Hấp chín tôm cùng cà chua thái lát trong 6 phút.'
    ],
    containsMeatOrSeafood: true,
    allergenCode: 'ALLERGY_SHELLFISH'
  },
  {
    title: 'Đậu phộng rang muối',
    baseServings: '2',
    primaryFood: 'Đậu phộng',
    ingredients: [{ name: 'Đậu phộng', quantity: '150', unitCode: 'g' }],
    steps: ['Rang đều đậu phộng trên lửa nhỏ 10 phút đến khi chín giòn.'],
    containsMeatOrSeafood: false,
    allergenCode: 'ALLERGY_PEANUT'
  },
  {
    title: 'Cơm trắng nấu chín mềm',
    baseServings: '2',
    primaryFood: 'Gạo trắng',
    ingredients: [{ name: 'Gạo trắng', quantity: '250', unitCode: 'g' }],
    steps: ['Vo nhẹ gạo trắng và nấu chín trong nồi cơm điện 25 phút.'],
    containsMeatOrSeafood: false
  }
];

function isResultObject(val: unknown): val is ProviderResult {
  if (typeof val !== 'object' || val === null) {
    return false;
  }
  const status = (val as { status?: unknown }).status;
  return (
    status === 'OK' ||
    status === 'TIMEOUT' ||
    status === 'UNAVAILABLE' ||
    status === 'INVALID_RESPONSE'
  );
}

export class DeterministicMockAIProvider implements AIRecipeProvider {
  private behavior: MockAiBehavior;
  private lastReceivedPayload: ProviderPayload | null = null;

  constructor(initialBehavior: MockAiBehavior = { mode: 'DEFAULT' }) {
    this.behavior = initialBehavior;
  }

  setBehavior(next: MockAiBehavior): void {
    this.behavior = next;
  }

  getLastReceivedPayload(): ProviderPayload | null {
    return this.lastReceivedPayload;
  }

  async suggest(payload: ProviderPayload, deadlineMs: number): Promise<ProviderResult> {
    assertAnonymizedProviderPayload(payload);
    this.lastReceivedPayload = structuredClone(payload);

    if (deadlineMs <= 0) {
      return { status: 'TIMEOUT', errorCode: 'PROVIDER_TIMEOUT' };
    }

    const activeBehavior = this.behavior;

    if (activeBehavior.mode === 'TIMEOUT') {
      const waitMs = Math.min(activeBehavior.delayMs ?? 15, Math.max(1, deadlineMs));
      await new Promise((resolve) => setTimeout(resolve, waitMs));
      return { status: 'TIMEOUT', errorCode: 'PROVIDER_TIMEOUT' };
    }

    if (activeBehavior.mode === 'UNAVAILABLE') {
      return {
        status: 'UNAVAILABLE',
        errorCode: activeBehavior.errorCode ?? 'PROVIDER_UNAVAILABLE'
      };
    }

    if (activeBehavior.mode === 'RAW_OUTPUT') {
      return parseAndValidateRawProviderOutput(activeBehavior.raw);
    }

    if (activeBehavior.mode === 'CUSTOM') {
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        const timeoutPromise = new Promise<ProviderResult>((resolve) => {
          timer = setTimeout(() => {
            resolve({ status: 'TIMEOUT', errorCode: 'PROVIDER_TIMEOUT' });
          }, deadlineMs);
        });

        const executionPromise = Promise.resolve(
          activeBehavior.handler(payload, deadlineMs)
        ).then((outcome): ProviderResult => {
          if (isResultObject(outcome)) {
            if (outcome.status === 'OK') {
              return parseAndValidateRawProviderOutput({
                candidates: outcome.candidates.map((c) => ({
                  title: c.title,
                  baseServings: c.baseServings,
                  ingredients: c.ingredients.map((i) => ({
                    name: i.name,
                    quantity: i.quantity,
                    unitCode: i.unitCode
                  })),
                  steps: c.steps
                }))
              });
            }
            return outcome;
          }
          return parseAndValidateRawProviderOutput(outcome.raw);
        });

        return await Promise.race([executionPromise, timeoutPromise]);
      } finally {
        if (timer !== undefined) {
          clearTimeout(timer);
        }
      }
    }

    // DEFAULT deterministic synthesis from available ingredients & declared constraints
    const availableNames = new Set(
      payload.ingredients.map((i) => i.catalogName.trim().normalize('NFC').toLowerCase())
    );
    const purchasableNames = new Set(
      payload.allowMissingIngredients === true && payload.purchasableFoodNames
        ? payload.purchasableFoodNames.map((n) => n.trim().normalize('NFC').toLowerCase())
        : []
    );
    const candidatePoolNames =
      payload.allowMissingIngredients === true
        ? new Set([...availableNames, ...purchasableNames])
        : availableNames;
    const excludedNames = new Set(
      payload.excludeFoodNames.map((n) => n.trim().normalize('NFC').toLowerCase())
    );
    const hardRules = new Set(payload.hardRuleCodes);

    const matchedTemplates = DEFAULT_TEMPLATES.filter((tpl) => {
      if (
        tpl.ingredients.some((ing) =>
          excludedNames.has(ing.name.normalize('NFC').toLowerCase())
        )
      ) {
        return false;
      }
      if (tpl.allergenCode && hardRules.has(tpl.allergenCode)) {
        return false;
      }
      if (tpl.containsMeatOrSeafood && hardRules.has('DIET_VEGETARIAN')) {
        return false;
      }
      if (payload.allowMissingIngredients === true && purchasableNames.size > 0) {
        return tpl.ingredients.every((ing) =>
          candidatePoolNames.has(ing.name.normalize('NFC').toLowerCase())
        );
      }
      return tpl.ingredients.some((ing) =>
        availableNames.has(ing.name.normalize('NFC').toLowerCase())
      );
    }).sort((a, b) => {
      if (payload.allowMissingIngredients !== true) {
        return 0;
      }
      const inStockCount = (tpl: CulinaryTemplate): number =>
        tpl.ingredients.reduce(
          (sum, ing) => sum + (availableNames.has(ing.name.normalize('NFC').toLowerCase()) ? 1 : 0),
          0
        );
      return inStockCount(b) - inStockCount(a);
    });

    const fallbackFromStock = payload.ingredients
      .filter((ing) => !excludedNames.has(ing.catalogName.trim().normalize('NFC').toLowerCase()))
      .slice(0, 2)
      .map((ing) => ({
        title: `${ing.catalogName} chế biến đơn giản`,
        baseServings: payload.servings,
        ingredients: [
          {
            name: ing.catalogName,
            quantity: ing.availableQuantity,
            unitCode: ing.unitCode
          }
        ],
        steps: [
          `Sơ chế sạch ${ing.catalogName.toLowerCase()}.`,
          `Chế biến chín đều ${ing.catalogName.toLowerCase()} và thưởng thức.`
        ]
      }));

    const fallbackFromPurchasable =
      payload.allowMissingIngredients === true && payload.purchasableFoodNames
        ? payload.purchasableFoodNames
            .filter((name) => !excludedNames.has(name.trim().normalize('NFC').toLowerCase()))
            .slice(0, 2)
            .map((name) => ({
              title: `${name} chế biến đơn giản`,
              baseServings: payload.servings,
              ingredients: [
                {
                  name,
                  quantity: '200',
                  unitCode: 'g'
                }
              ],
              steps: [
                `Sơ chế sạch ${name.toLowerCase()}.`,
                `Chế biến chín đều ${name.toLowerCase()} và thưởng thức.`
              ]
            }))
        : [];

    const rawCandidates =
      matchedTemplates.length > 0
        ? matchedTemplates.slice(0, 3).map((tpl) => ({
            title: tpl.title,
            baseServings: tpl.baseServings,
            ingredients: tpl.ingredients,
            steps: tpl.steps
          }))
        : fallbackFromStock.length > 0
          ? fallbackFromStock
          : fallbackFromPurchasable;

    return parseAndValidateRawProviderOutput({ candidates: rawCandidates });
  }
}
