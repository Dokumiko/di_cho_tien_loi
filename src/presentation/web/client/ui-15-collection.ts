/**
 * Bộ sưu tập (#/recipes/collection, ui-15; UC-12) — gộp vào Món ăn (T06).
 * Route cũ vẫn giữ để liên kết cũ còn mở được: hiện màn Món ăn với chip "Yêu thích" (FAVORITE)
 * hoặc "Nhà hay nấu" (POPULAR, cờ chung của nhóm) đang chọn.
 */

import type { ApiClient, CollectionKindDto } from './api-client.js';
import { mountUi13Recipes } from './ui-13-recipes.js';

export interface Ui15CollectionOptions {
  readonly container: HTMLElement;
  readonly api: ApiClient;
  readonly scopeId: string;
  readonly scopeLabel: string;
  readonly initialTab?: CollectionKindDto;
  readonly today?: string;
  readonly onOpenRecipe: (recipeId: string) => void;
}

export function mountUi15Collection(options: Ui15CollectionOptions): () => void {
  return mountUi13Recipes({
    container: options.container,
    api: options.api,
    scopeId: options.scopeId,
    scopeLabel: options.scopeLabel,
    today: options.today,
    initialFilter: options.initialTab === 'POPULAR' ? 'POPULAR' : 'FAVORITE',
    onOpenRecipe: options.onOpenRecipe
  });
}
