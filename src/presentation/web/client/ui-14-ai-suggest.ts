/**
 * Gợi ý món đầy đủ (#/recipes/suggestions, ui-14; UC-11, UC-12, AC-07) — mockup-v4 suggest.html,
 * suggest-fallback.html, suggest-empty.html, suggest-clean.html.
 * - Mở là gợi ý ngay cho người ăn mặc định (dòng "Cho … Đổi người ăn"), ngày hôm nay, ưu tiên đồ sắp hạn.
 * - "Nấu bằng": chỉ đồ trong tủ / mua thêm cũng được (allowMissingIngredients).
 * - Mở từ Dọn tủ (A4): `?preferFoodIds=a,b&prioritizeExpiry=1`, cho bỏ tích từng món ưu tiên.
 * - Có món thì có câu an toàn; lùi về thư viện thì nhãn "Chế độ dự phòng"; không có món thì báo,
 *   không tự nới ràng buộc (chỉ cho mua thêm khi người dùng bấm).
 * - Chạm món: chi tiết, "Thêm vào thực đơn hôm nay", "Đã nấu" (xem phần sẽ trừ), "Lưu thành món của tôi".
 */

import type { ApiClient, CatalogOptionDto, SuggestedCandidateViewDto, SuggestionViewDto } from './api-client.js';
import { createSkeletonPlaceholder, formatQtyWithUnit } from './components.js';
import { openCookedSheet } from './cook-use.js';
import { clearChildren, createEl } from './dom-safe.js';
import { vnBusinessDate } from './home-today.js';
import {
  SAFETY_TEXT,
  candidateCoverageText,
  coverageBadge,
  createDinerLine,
  createDinerSuggester,
  ingredientQty,
  mealErrorText,
  suggestErrorText
} from './meal-suggest.js';
import { parseHashParams } from './router.js';
import { createChoices, createErrBox, showErr } from './ui-05-lists.js';
import { createButton, createList, createListRow, openSheet } from './ui-kit.js';

export interface SuggestParams {
  readonly preferFoodIds: readonly string[];
  readonly prioritizeExpiry: boolean;
}

/** Tham số do Dọn tủ (A4) gắn vào địa chỉ: `preferFoodIds=a,b&prioritizeExpiry=1`. */
export function parseSuggestParams(hash: string): SuggestParams {
  const params = parseHashParams(hash);
  const ids = (params.get('preferFoodIds') ?? '')
    .split(',')
    .map((id) => id.trim())
    .filter((id) => id.length > 0);
  return { preferFoodIds: [...new Set(ids)].slice(0, 20), prioritizeExpiry: params.get('prioritizeExpiry') !== '0' };
}

export interface CandidatePlanDraft {
  readonly candidateId: string;
  readonly title: string;
  readonly servings: string;
  readonly mealDate: string;
}

export interface Ui14AiSuggestOptions {
  readonly container: HTMLElement;
  readonly api: ApiClient;
  readonly scopeId: string;
  readonly scopeLabel: string;
  readonly isGroupScope: boolean;
  readonly currentAccountId: string;
  readonly currentDisplayName: string;
  /** Món ưu tiên dùng (A4, từ Dọn tủ). */
  readonly preferFoodIds?: readonly string[];
  readonly prioritizeExpiry?: boolean;
  /** Ngày hôm nay (YYYY-MM-DD); bỏ trống thì theo giờ Việt Nam. */
  readonly today?: string;
  readonly onAddCandidateToPlan: (draft: CandidatePlanDraft) => void;
  readonly onOpenProfile: () => void;
}

type Mode = 'STOCK' | 'BUY';

type ViewState =
  | { readonly status: 'loading' }
  | { readonly status: 'done'; readonly view: SuggestionViewDto }
  | { readonly status: 'error'; readonly message: string };

const MODE_CHOICES = [
  { value: 'STOCK', label: 'Chỉ đồ trong tủ' },
  { value: 'BUY', label: 'Mua thêm cũng được' }
] as const;

export function mountUi14AiSuggest(options: Ui14AiSuggestOptions): () => void {
  const { container, api, scopeId } = options;
  const today = options.today ?? vnBusinessDate(new Date());
  const preferIds = [...(options.preferFoodIds ?? [])];
  const isClean = preferIds.length > 0;
  const checked = new Set(preferIds);
  const diners = createDinerSuggester({
    api,
    scopeId,
    accountId: options.currentAccountId,
    displayName: options.currentDisplayName,
    isGroupScope: options.isGroupScope
  });

  let disposed = false;
  let seq = 0;
  let mode: Mode = 'STOCK';
  let state: ViewState = { status: 'loading' };
  let foods: readonly CatalogOptionDto[] = [];
  let units: readonly CatalogOptionDto[] = [];

  const flashSlot = createEl('div', { className: 'flash-slot' });
  const preferSlot = createEl('div', {});
  const dinerSlot = createEl('div', {});
  const modeSlot = createEl('div', {});
  const resultSlot = createEl('div', { className: 'stack-md' });

  const flash = (message: string): void => {
    clearChildren(flashSlot);
    flashSlot.appendChild(createEl('div', { className: 'flash', attrs: { role: 'status' } }, createEl('p', {}, message)));
  };


  const run = async (): Promise<void> => {
    const mine = ++seq;
    state = { status: 'loading' };
    renderResult();
    try {
      const view = await diners.suggest({
        cookDate: today,
        prioritizeExpiry: options.prioritizeExpiry ?? true,
        allowMissingIngredients: mode === 'BUY',
        preferFoodIds: isClean ? preferIds.filter((id) => checked.has(id)) : undefined
      });
      if (disposed || mine !== seq) return;
      state = { status: 'done', view };
    } catch (error) {
      if (disposed || mine !== seq) return;
      state = { status: 'error', message: suggestErrorText(error, options.isGroupScope) };
    }
    renderDiners();
    renderResult();
  };

  const renderDiners = (): void => {
    clearChildren(dinerSlot);
    dinerSlot.appendChild(createDinerLine(diners, () => void run()));
  };

  const renderMode = (): void => {
    clearChildren(modeSlot);
    modeSlot.appendChild(
      createChoices('suggest-mode', 'Nấu bằng', MODE_CHOICES, mode, (value) => {
        mode = value as Mode;
        void run();
      })
    );
  };

  const renderPrefer = (): void => {
    clearChildren(preferSlot);
    if (!isClean) return;
    const nameOf = (id: string): string => foods.find((f) => f.id === id)?.label ?? 'Món trong tủ';
    preferSlot.appendChild(
      createEl(
        'fieldset',
        { className: 'field' },
        createEl('legend', { className: 'label' }, 'Ưu tiên dùng các món này'),
        createEl(
          'div',
          { className: 'choices' },
          ...preferIds.map((id) => {
            const box = createEl('input', {
              attrs: { type: 'checkbox', name: 'suggest-prefer', value: id },
              on: {
                change: (e) => {
                  if ((e.target as HTMLInputElement).checked) checked.add(id);
                  else checked.delete(id);
                }
              }
            });
            box.checked = checked.has(id);
            return createEl('label', { className: 'choice' }, box, createEl('span', {}, nameOf(id)));
          })
        )
      )
    );
  };

  const openCandidate = (candidate: SuggestedCandidateViewDto, fallback: boolean): void => {
    const err = createErrBox();
    const coverage = candidateCoverageText(candidate.ingredients);
    const handle = openSheet({
      title: candidate.title,
      body: [
        fallback ? createEl('span', { className: 'fallback' }, 'Chế độ dự phòng') : null,
        candidate.reason ? createEl('p', {}, candidate.reason) : null,
        createEl(
          'dl',
          { className: 'facts' },
          createEl('div', {}, createEl('dt', {}, 'Nguyên liệu'), createEl('dd', { className: coverage.tone }, coverage.text)),
          createEl('div', {}, createEl('dt', {}, 'Khẩu phần'), createEl('dd', {}, `${formatQtyWithUnit(candidate.servings)} người`))
        ),
        createEl('h3', { className: 'sheet-sub' }, 'Nguyên liệu'),
        createList(
          candidate.ingredients.map((item) =>
            createListRow({
              title: item.foodName,
              value: item.requiredQuantity ? ingredientQty(item, item.requiredQuantity, units) : undefined,
              valueSub:
                item.availability === 'ENOUGH'
                  ? createEl('span', { className: 'ok' }, 'có đủ')
                  : item.availability === 'INSUFFICIENT'
                    ? createEl('span', { className: 'miss' }, 'thiếu')
                    : createEl('span', {}, 'chưa rõ trong tủ')
            })
          ),
          'Nguyên liệu'
        ),
        candidate.steps.length > 0 ? createEl('h3', { className: 'sheet-sub' }, 'Cách nấu') : null,
        candidate.steps.length > 0
          ? createEl('ol', { className: 'steps' }, ...candidate.steps.map((s) => createEl('li', {}, createEl('p', {}, s))))
          : null,
        createEl('p', { className: 'safety' }, SAFETY_TEXT),
        err
      ],
      foot: [
        createButton('Thêm vào thực đơn hôm nay', {
          kind: 'primary',
          block: true,
          onClick: () => {
            handle.close();
            options.onAddCandidateToPlan({
              candidateId: candidate.candidateId,
              title: candidate.title,
              servings: diners.servings(),
              mealDate: today
            });
          }
        }),
        createButton('Đã nấu', {
          kind: 'secondary',
          block: true,
          onClick: () =>
            void unitsReady.then((list) => {
              if (disposed) return;
              openCookedSheet({
                api,
                scopeId,
                today,
                ingredients: candidate.ingredients,
                conversions: list,
                onDone: (message) => {
                  handle.close();
                  flash(message);
                }
              });
            })
        }),
        createButton('Lưu thành món của tôi', {
          kind: 'text',
          block: true,
          onClick: () => {
            showErr(err, null);
            api
              .saveCandidate(scopeId, { candidateId: candidate.candidateId, confirmed: true })
              .then(() => {
                if (disposed) return;
                handle.close();
                flash('Đã lưu vào Món của tôi.');
              })
              .catch((error: unknown) => showErr(err, mealErrorText(error, 'Chưa lưu được món.')));
          }
        })
      ]
    });
  };

  const renderResult = (): void => {
    clearChildren(resultSlot);
    if (state.status === 'loading') {
      resultSlot.appendChild(createSkeletonPlaceholder('Đang tìm món hợp với tủ…', 3));
      return;
    }
    if (state.status === 'error') {
      const message = state.message;
      resultSlot.appendChild(createEl('p', { className: 'errbox', attrs: { role: 'alert' } }, message));
      if (/hồ sơ ăn uống/.test(message)) {
        resultSlot.appendChild(createButton('Mở Hồ sơ ăn uống', { kind: 'text', block: true, onClick: options.onOpenProfile }));
      }
      resultSlot.appendChild(createButton('Gợi ý lại', { kind: 'secondary', block: true, onClick: () => void run() }));
      return;
    }
    const view = state.view;
    if (view.candidates.length === 0) {
      resultSlot.appendChild(
        createEl(
          'section',
          { className: 'sec empty' },
          createEl('h2', {}, 'Không có món phù hợp'),
          createEl(
            'p',
            { className: 'lead' },
            view.resultCode === 'EMPTY_INVENTORY' && mode === 'STOCK'
              ? 'Tủ đang trống nên chưa nấu được món nào bằng đồ có sẵn.'
              : 'Đồ trong tủ chưa nấu được món nào hợp dị ứng của người ăn. App không bỏ qua dị ứng để có món.'
          ),
          createEl(
            'div',
            { className: 'btns' },
            mode === 'STOCK'
              ? createButton('Cho phép mua thêm đồ', {
                  kind: 'secondary',
                  block: true,
                  onClick: () => {
                    mode = 'BUY';
                    renderMode();
                    void run();
                  }
                })
              : null,
            createButton('Đổi người ăn', { kind: 'text', block: true, onClick: () => void diners.openSheet(() => void run()) })
          )
        )
      );
      return;
    }
    const n = view.candidates.length;
    const heading = view.usedFallback
      ? `${n} món từ thư viện`
      : isClean
        ? `${n} món dùng được nhiều nhất`
        : `${n} món hợp với tủ hôm nay`;
    if (view.usedFallback) {
      resultSlot.appendChild(createEl('p', { className: 'fallback' }, 'Chế độ dự phòng'));
      resultSlot.appendChild(
        createEl('p', { className: 'note' }, 'Gợi ý tự động đang lỗi nên app chọn từ thư viện công thức. Vẫn tránh dị ứng đã khai.')
      );
    }
    resultSlot.appendChild(
      createEl(
        'section',
        { className: 'sec' },
        createEl('h2', {}, heading),
        createEl('p', { className: 'safety' }, SAFETY_TEXT),
        createList(
          view.candidates.map((c) =>
            createListRow({
              title: c.title,
              meta: c.reason ?? undefined,
              valueSub: coverageBadge(candidateCoverageText(c.ingredients)),
              onClick: () => openCandidate(c, view.usedFallback)
            })
          ),
          'Món gợi ý'
        )
      )
    );
    resultSlot.appendChild(
      createButton(view.usedFallback ? 'Thử gợi ý tự động lại' : 'Gợi ý lại', {
        kind: 'secondary',
        block: true,
        onClick: () => void run()
      })
    );
  };

  container.appendChild(
    createEl('div', { className: 'meal-suggest stack-md' }, flashSlot, preferSlot, dinerSlot, modeSlot, resultSlot)
  );
  renderPrefer();
  renderMode();
  renderDiners();
  renderResult();

  // Danh mục quy đổi: tải một lần; lỗi thì `null` để bảng "Đã nấu" báo đúng lỗi.
  const unitsReady: Promise<readonly CatalogOptionDto[] | null> = api
    .lookupActiveOptions({ kind: 'CONVERSION', scopeId, pageSize: 100 })
    .then((page) => {
      units = page.items;
      return page.items;
    })
    .catch(() => null);
  if (isClean) {
    void api
      .lookupActiveOptions({ kind: 'FOOD', pageSize: 100 })
      .then((page) => {
        if (disposed) return;
        foods = page.items;
        renderPrefer();
      })
      .catch(() => undefined);
  }
  void run();

  return () => {
    disposed = true;
  };
}
