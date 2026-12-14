import type {
  IngredientCheckDto,
  SuggestedCandidateViewDto,
  SuggestionViewDto
} from '../../../../src/presentation/web/client/api-client.js';

/** Dữ liệu mẫu cho test tab Bữa ăn (T06). */
export function ing(
  foodName: string,
  availability: IngredientCheckDto['availability'],
  extra: Partial<IngredientCheckDto> = {}
): IngredientCheckDto {
  return {
    foodId: `food-${foodName}`,
    standardUnitId: 'u-g',
    foodName,
    unitLabel: 'g',
    requiredQuantity: '100',
    availableQuantity: availability === 'UNKNOWN' ? null : availability === 'ENOUGH' ? '500' : '0',
    missingQuantity: availability === 'INSUFFICIENT' ? '100' : availability === 'UNKNOWN' ? null : '0',
    availability,
    ...extra
  };
}

export function cand(title: string, id = `cand-${title}`, ingredients: IngredientCheckDto[] = []): SuggestedCandidateViewDto {
  return {
    candidateId: id,
    sourceKind: 'AI',
    title,
    baseServings: '4',
    servings: '4',
    steps: ['Sơ chế', 'Nấu'],
    ingredients,
    reason: `Dùng đồ trong tủ cho ${title}`,
    checkedAt: '2026-12-12T03:00:00.000Z'
  };
}

export function view(cookDate: string, candidates: SuggestedCandidateViewDto[], extra: Partial<SuggestionViewDto> = {}): SuggestionViewDto {
  return {
    requestId: `req-${cookDate}`,
    sourceKind: 'AI',
    usedFallback: false,
    resultCode: candidates.length > 0 ? 'OK' : 'NO_MATCH',
    inventoryVersion: 3,
    capturedAt: '2026-12-12T03:00:00.000Z',
    cookDate,
    candidates,
    warnings: [],
    ...extra
  };
}

