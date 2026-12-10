/**
 * UI-14 · Gợi ý món ăn AI (UC-11: R3, A11, K01; UC-12 lưu bản cá nhân R4; chuyển UI-11).
 * - Chọn người ăn từ projection A11 (không lộ dị ứng/ràng buộc của thành viên).
 * - Không tự bỏ người thiếu quyền; 422 dọn sạch kết quả cũ và hướng dẫn tự cấp quyền tại UI-03 ([BT-R01]).
 * - Phân biệt rõ nhãn "AI" vs "Chế độ dự phòng", EMPTY_INVENTORY, NO_MATCH, đếm ngược 429 Retry-After.
 * - Mở cách nấu tại chỗ (không tạo route GET recipe giả cho candidate).
 * - Lưu bản cá nhân qua hộp xác nhận riêng -> R4 saveCandidate({ candidateId, confirmed: true }).
 */

import {
  ApiClient,
  ApiHttpError,
  ApiNetworkError,
  type AdditionalRuleInputDto,
  type CatalogOptionDto,
  type MemberViewDto,
  type SuggestedCandidateViewDto,
  type SuggestionViewDto
} from './api-client.js';
import {
  createBadge,
  createCard,
  createEmptyState,
  createMeterBar,
  createPageHeader,
  createSkeletonPlaceholder,
  getInitials,
  formatQtyWithUnit
} from './components.js';
import {
  clearChildren,
  createBanner,
  createEl,
  openConfirmDialog,
  type BannerKind
} from './dom-safe.js';
import { createIcon } from './icons.js';
import { ROUTES } from './router.js';
import { validatePositiveDecimalInput } from './ui-05-lists.js';
import type { Ui09UseNeedPrefill } from './ui-09-stock-change.js';

export interface Ui14AiSuggestOptions {
  readonly container: HTMLElement;
  readonly api: ApiClient;
  readonly scopeId: string;
  readonly scopeLabel: string;
  readonly isGroupScope: boolean;
  readonly currentAccountId: string;
  readonly currentDisplayName: string;
  readonly onOpenRecipes: () => void;
  readonly onOpenCollection: () => void;
  readonly onOpenProfile: () => void;
  readonly onOpenInventory: () => void;
  readonly onAddCandidateToPlan: (draft: {
    readonly candidateId: string;
    readonly title: string;
    readonly servings: string;
  }) => void;
  readonly onOpenStockUse?: (params: {
    readonly needs: readonly Ui09UseNeedPrefill[];
  }) => void;
}

function getTodayVnDate(): string {
  const now = new Date();
  const vn = new Date(now.getTime() + 7 * 60 * 60 * 1000);
  return vn.toISOString().slice(0, 10);
}

function formatInstantVn(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return iso;
  }
  return date.toLocaleString('vi-VN', {
    hour12: false,
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
  });
}

function formatQtyUnit(qty: string | null, unitLabel: string): string {
  if (qty === null) {
    return 'Chưa xác minh';
  }
  return formatQtyWithUnit(qty, unitLabel);
}

export function mountUi14AiSuggest(options: Ui14AiSuggestOptions): () => void {
  const {
    container,
    api,
    scopeId,
    scopeLabel,
    isGroupScope,
    currentAccountId,
    currentDisplayName,
    onOpenRecipes,
    onOpenCollection,
    onOpenProfile,
    onOpenInventory,
    onAddCandidateToPlan,
    onOpenStockUse
  } = options;

  let disposed = false;
  let requestSeq = 0;

  let members: readonly MemberViewDto[] = [];
  let foodOptions: readonly CatalogOptionDto[] = [];
  let ruleOptions: readonly CatalogOptionDto[] = [];

  const selectedDinerIds = new Set<string>([currentAccountId]);
  let servings = '2';
  let cookDate = getTodayVnDate();
  let prioritizeExpiry = true;
  let allowMissingIngredients = false;
  let preferFoodId = '';
  let excludeFoodId = '';
  let additionalRuleId = '';
  let additionalRuleStrength: 'HARD' | 'SOFT' = 'SOFT';

  let loading = false;
  let suggestion: SuggestionViewDto | null = null;
  let expandedCandidateIds = new Set<string>();
  const savedCandidateMap = new Map<string, string>(); // candidateId -> saved recipeId

  let consentErrorMessage: string | null = null;
  let sourceErrorMessage: string | null = null;
  let rateLimitRemainingSec = 0;
  let rateLimitTimer: ReturnType<typeof setInterval> | null = null;
  let banner: { readonly kind: BannerKind; readonly message: string } | null = null;
  let closeDialog: (() => void) | null = null;

  const stopRateLimitTimer = (): void => {
    if (rateLimitTimer !== null) {
      clearInterval(rateLimitTimer);
      rateLimitTimer = null;
    }
  };

  const startRateLimitCountdown = (seconds: number): void => {
    stopRateLimitTimer();
    rateLimitRemainingSec = Math.max(1, Math.ceil(seconds));
    rateLimitTimer = setInterval(() => {
      if (disposed) {
        stopRateLimitTimer();
        return;
      }
      rateLimitRemainingSec -= 1;
      if (rateLimitRemainingSec <= 0) {
        rateLimitRemainingSec = 0;
        stopRateLimitTimer();
      }
      render();
    }, 1000);
  };

  const handleSuggest = async (event?: Event): Promise<void> => {
    event?.preventDefault();
    if (loading || rateLimitRemainingSec > 0) {
      return;
    }
    if (selectedDinerIds.size === 0) {
      banner = { kind: 'error', message: 'Vui lòng chọn ít nhất một người ăn.' };
      render();
      return;
    }
    const servingsErr = validatePositiveDecimalInput(servings);
    if (servingsErr) {
      banner = { kind: 'error', message: `Khẩu phần: ${servingsErr}` };
      render();
      return;
    }

    const seq = ++requestSeq;
    loading = true;
    consentErrorMessage = null;
    sourceErrorMessage = null;
    banner = null;
    render();

    const additionalRules: AdditionalRuleInputDto[] = [];
    if (additionalRuleId) {
      const ruleMeta = ruleOptions.find((r) => r.id === additionalRuleId);
      const effectiveStrength = ruleMeta?.ruleKind === 'ALLERGEN' ? 'HARD' : additionalRuleStrength;
      additionalRules.push({ ruleId: additionalRuleId, strength: effectiveStrength });
    }

    try {
      const result = await api.suggestRecipes(scopeId, {
        dinerIds: Array.from(selectedDinerIds),
        servings: servings.trim(),
        cookDate: cookDate || undefined,
        prioritizeExpiry,
        allowMissingIngredients,
        preferFoodIds: preferFoodId ? [preferFoodId] : undefined,
        excludeFoodIds: excludeFoodId ? [excludeFoodId] : undefined,
        additionalRules: additionalRules.length > 0 ? additionalRules : undefined
      });
      if (disposed || seq !== requestSeq) {
        return;
      }
      suggestion = result;
      expandedCandidateIds = new Set<string>();
    } catch (error) {
      if (disposed || seq !== requestSeq) {
        return;
      }
      if (error instanceof ApiHttpError) {
        if (error.status === 422) {
          // [BT-R01] Strictly clear old suggestions on 422 consent/constraint error
          suggestion = null;
          expandedCandidateIds = new Set<string>();
          consentErrorMessage =
            'Chưa thể kiểm tra đủ người ăn đã chọn. Người ăn cần tự xác nhận hồ sơ hoặc cấp quyền dùng ràng buộc theo nhóm tại Hồ sơ.';
        } else if (error.status === 429) {
          startRateLimitCountdown(error.retryAfterSec ?? 60);
          banner = {
            kind: 'warn',
            message: `Bạn đã gửi quá số lượt gợi ý cho phép. Vui lòng chờ ${rateLimitRemainingSec} giây.`
          };
        } else if (error.status === 503) {
          suggestion = null;
          sourceErrorMessage = error.message;
        } else {
          banner = { kind: 'error', message: error.message };
        }
      } else if (error instanceof ApiNetworkError) {
        sourceErrorMessage = error.message;
      }
    } finally {
      if (!disposed && seq === requestSeq) {
        loading = false;
        render();
      }
    }
  };

  const handleSaveCandidate = (candidate: SuggestedCandidateViewDto, triggerEl: HTMLElement): void => {
    closeDialog?.();
    closeDialog = openConfirmDialog({
      title: 'Lưu bản cá nhân',
      message: `Lưu “${candidate.title}” vào phạm vi Cá nhân?`,
      confirmLabel: 'Lưu bản cá nhân',
      cancelLabel: 'Hủy',
      triggerEl,
      onConfirm: async () => {
        try {
          const saved = await api.saveCandidate(scopeId, {
            candidateId: candidate.candidateId,
            confirmed: true
          });
          if (disposed) {
            return;
          }
          savedCandidateMap.set(candidate.candidateId, saved.recipeId);
          banner = {
            kind: 'success',
            message: isGroupScope
              ? `Đã lưu “${saved.title}” vào phạm vi Cá nhân. Bạn có thể chuyển sang phạm vi Cá nhân hoặc mở Bộ sưu tập để xem.`
              : `Đã lưu “${saved.title}” vào Bộ sưu tập cá nhân.`
          };
          render();
        } catch (error) {
          if (!disposed && (error instanceof ApiHttpError || error instanceof ApiNetworkError)) {
            banner = { kind: 'error', message: error.message };
            render();
          }
        }
      }
    });
  };

  const renderSubNav = (): HTMLElement =>
    createEl(
      'nav',
      { className: 'tabs recipe-subnav', attrs: { 'aria-label': 'Cụm Công thức' } },
      createEl(
        'button',
        {
          className: 'tab-btn tab-btn--with-icon',
          attrs: { type: 'button', 'aria-selected': 'false' },
          on: { click: onOpenRecipes }
        },
        createIcon('book-open', 'sm'),
        'Thư viện công thức'
      ),
      createEl(
        'a',
        {
          className: 'tab-btn tab-btn--with-icon',
          attrs: { href: ROUTES['ui-14'].hash, 'aria-selected': 'true', 'aria-current': 'page' }
        },
        createIcon('sparkles', 'sm'),
        'Gợi ý AI'
      ),
      createEl(
        'button',
        {
          className: 'tab-btn tab-btn--with-icon',
          attrs: { type: 'button', 'aria-selected': 'false' },
          on: { click: onOpenCollection }
        },
        createIcon('bookmark', 'sm'),
        'Bộ sưu tập'
      )
    );

  const renderCandidateCoverageMeter = (cand: SuggestedCandidateViewDto): HTMLElement => {
    const hasUnknown = cand.ingredients.some(
      (i) => i.availability === 'UNKNOWN' || i.availableQuantity === null
    );
    if (hasUnknown) {
      return createMeterBar({
        label: 'Độ phủ nguyên liệu',
        valueText: 'Chưa xác minh kho',
        unknown: true
      });
    }
    const total = cand.ingredients.length;
    const enoughCount = cand.ingredients.filter((i) => i.availability === 'ENOUGH').length;
    const pct = total > 0 ? Math.round((enoughCount / total) * 100) : 0;
    return createMeterBar({
      label: 'Độ phủ nguyên liệu',
      percent: pct,
      tone: enoughCount === total && total > 0 ? 'ok' : 'warn',
      valueText: `${enoughCount}/${total} nguyên liệu đủ`
    });
  };

  const renderResultSection = (): HTMLElement => {
    if (loading) {
      return createCard({
        title: 'Bước 2 · Kết quả gợi ý',
        body: createSkeletonPlaceholder('Đang đối chiếu kho và kiểm tra an toàn món ăn…', 4)
      });
    }

    if (consentErrorMessage) {
      return createEl(
        'div',
        { className: 'diff-box', attrs: { role: 'alert' } },
        createEl(
          'div',
          { className: 'meta-line' },
          createIcon('shield-check', 'md'),
          createEl('strong', {}, 'Thiếu xác nhận hồ sơ hoặc quyền dùng ràng buộc')
        ),
        createEl('p', {}, consentErrorMessage),
        createEl(
          'p',
          { className: 'field-hint' },
          'Hệ thống đã dọn sạch kết quả gợi ý cũ và không tự loại người ăn. Chính chủ có thể mở Hồ sơ để cấp quyền.'
        ),
        createEl(
          'div',
          { className: 'actions' },
          createEl(
            'button',
            {
              className: 'btn btn--family',
              attrs: { type: 'button' },
              on: { click: onOpenProfile }
            },
            createIcon('user', 'sm'),
            'Mở Hồ sơ & phạm vi'
          )
        )
      );
    }

    if (sourceErrorMessage) {
      return createCard({
        title: 'Bước 2 · Kết quả gợi ý',
        body: [
          createBanner('error', sourceErrorMessage),
          createEl(
            'div',
            { className: 'actions' },
            createEl(
              'button',
              {
                className: 'btn',
                attrs: { type: 'button' },
                on: { click: () => void handleSuggest() }
              },
              createIcon('refresh', 'sm'),
              'Thử lại'
            )
          )
        ]
      });
    }

    if (!suggestion) {
      return createCard({
        title: 'Bước 2 · Kết quả gợi ý',
        body: createEmptyState({
          icon: 'sparkles',
          title: 'Sẵn sàng đề xuất món ăn an toàn',
          description:
            'Chọn người ăn, khẩu phần và ngày nấu ở Bước 1 rồi nhấn "Nhận gợi ý món ăn" để hệ thống đối chiếu kho và hậu kiểm ràng buộc.'
        })
      });
    }

    const res = suggestion;
    const isFallback = res.usedFallback || res.sourceKind === 'FALLBACK';
    const sourceBanner = createEl(
      'div',
      {
        className: isFallback ? 'banner banner--warn' : 'banner banner--info',
        attrs: { role: 'status' }
      },
      createEl(
        'div',
        { className: 'banner__main' },
        createIcon(isFallback ? 'alert-triangle' : 'sparkles', 'md'),
        createEl(
          'div',
          { className: 'banner__content' },
          createEl(
            'div',
            { className: 'meta-line' },
            createBadge(
              isFallback ? 'Chế độ dự phòng' : 'AI · Đã hậu kiểm',
              isFallback ? 'warn' : 'culinary'
            ),
            createEl(
              'span',
              { className: 'tabular' },
              `Đối chiếu kho lúc ${formatInstantVn(res.capturedAt)} (v${res.inventoryVersion}) · Ngày nấu ${res.cookDate}`
            )
          ),
          createEl(
            'span',
            {},
            isFallback
              ? 'Dịch vụ AI chưa phản hồi. Kết quả bên dưới được chọn từ thư viện nội bộ và đã qua cùng bộ hậu kiểm an toàn.'
              : 'Món gợi ý từ AI đã được hậu kiểm với kho thực tế và toàn bộ ràng buộc ăn uống của người ăn.'
          )
        )
      )
    );

    if (res.resultCode === 'EMPTY_INVENTORY') {
      return createCard({
        title: 'Bước 2 · Kết quả gợi ý',
        body: [
          sourceBanner,
          createEmptyState({
            icon: 'package',
            title: 'Chưa có nguyên liệu khả dụng trong kho',
            description:
              'Không có lô thực phẩm còn hạn dùng cho ngày nấu đã chọn. Hãy bổ sung kho, tra cứu công thức thủ công, hoặc bật "Cho phép gợi ý món cần mua thêm nguyên liệu" để AI gợi ý thực đơn kèm danh sách cần mua.',
            action: createEl(
              'div',
              { className: 'actions' },
              createEl(
                'button',
                {
                  className: 'btn btn--primary',
                  attrs: { type: 'button' },
                  on: { click: onOpenInventory }
                },
                createIcon('package', 'sm'),
                'Mở Kho thực phẩm'
              ),
              createEl(
                'button',
                {
                  className: 'btn',
                  attrs: { type: 'button' },
                  on: { click: onOpenRecipes }
                },
                createIcon('book-open', 'sm'),
                'Tra cứu công thức'
              )
            )
          })
        ]
      });
    }

    if (res.resultCode === 'NO_MATCH' || res.candidates.length === 0) {
      return createCard({
        title: 'Bước 2 · Kết quả gợi ý',
        body: [
          sourceBanner,
          createEmptyState({
            icon: 'shield-check',
            title: 'Không có món phù hợp với ràng buộc đã chọn',
            description:
              'Hệ thống giữ nguyên toàn bộ ràng buộc dị ứng/cứng và không đề nghị nới lỏng. Bạn có thể điều chỉnh nguyên liệu ưu tiên/tránh hoặc ngày nấu.'
          })
        ]
      });
    }

    const cards = res.candidates.map((cand) => {
      const canCookAll = cand.ingredients.every((i) => i.availability === 'ENOUGH');
      const expanded = expandedCandidateIds.has(cand.candidateId);
      const alreadySaved = savedCandidateMap.has(cand.candidateId);

      const rows = cand.ingredients.map((ing) =>
        createEl(
          'tr',
          {},
          createEl('td', { attrs: { 'data-label': 'Nguyên liệu' } }, createEl('strong', {}, ing.foodName)),
          createEl(
            'td',
            { className: 'tabular', attrs: { 'data-label': 'Cần' } },
            formatQtyUnit(ing.requiredQuantity, ing.unitLabel)
          ),
          createEl(
            'td',
            { className: 'tabular', attrs: { 'data-label': 'Có' } },
            formatQtyUnit(ing.availableQuantity, ing.unitLabel)
          ),
          createEl(
            'td',
            { className: 'tabular', attrs: { 'data-label': 'Cần bổ sung' } },
            formatQtyUnit(ing.missingQuantity, ing.unitLabel)
          )
        )
      );

      const saveBtn = createEl(
        'button',
        {
          className: alreadySaved ? 'btn btn--saved' : 'btn',
          attrs: { type: 'button' },
          on: {
            click: (e) => {
              handleSaveCandidate(cand, e.currentTarget as HTMLElement);
            }
          }
        },
        createIcon('bookmark', 'sm'),
        alreadySaved ? 'Đã lưu bản cá nhân' : 'Lưu bản cá nhân'
      );

      return createEl(
        'article',
        { className: 'recipe-card' },
        createEl(
          'div',
          { className: `recipe-card__visual ${canCookAll ? 'recipe-card__visual--ok' : 'recipe-card__visual--warn'}` },
          createEl(
            'div',
            { className: 'recipe-list-card__title-row' },
            createEl(
              'span',
              { className: isFallback ? 'dish-emblem' : 'dish-emblem dish-emblem--culinary' },
              createIcon(isFallback ? 'book-open' : 'sparkles', 'md')
            ),
            createEl(
              'div',
              {},
              createEl('h3', {}, cand.title),
              createEl('span', { className: 'field-hint' }, `${cand.servings} khẩu phần`)
            )
          ),
          createBadge(canCookAll ? 'Có thể nấu' : 'Cần bổ sung', canCookAll ? 'ok' : 'warn')
        ),
        createEl(
          'div',
          { className: 'recipe-card__body' },
          cand.reason ? createEl('p', { className: 'muted' }, cand.reason) : null,
          renderCandidateCoverageMeter(cand),
          createEl(
            'table',
            { className: 'data-table' },
            createEl(
              'thead',
              {},
              createEl(
                'tr',
                {},
                createEl('th', { attrs: { scope: 'col' } }, 'Nguyên liệu'),
                createEl('th', { attrs: { scope: 'col' } }, 'Cần'),
                createEl('th', { attrs: { scope: 'col' } }, 'Có'),
                createEl('th', { attrs: { scope: 'col' } }, 'Cần bổ sung')
              )
            ),
            createEl('tbody', {}, ...rows)
          ),
          expanded
            ? createEl(
                'div',
                { className: 'recipe-steps-box' },
                createEl('h3', {}, 'Cách nấu (xem tại chỗ)'),
                createEl(
                  'ol',
                  { className: 'recipe-steps' },
                  ...cand.steps.map((step) => createEl('li', {}, step))
                )
              )
            : null,
          createEl(
            'p',
            { className: 'field-hint' },
            'Đã đối chiếu theo thông tin khai báo. Kiểm tra nhãn thực phẩm trước khi nấu.'
          )
        ),
        createEl(
          'div',
          { className: 'recipe-card__actions' },
          createEl(
            'button',
            {
              className: 'btn btn--primary',
              attrs: { type: 'button' },
              on: {
                click: () =>
                  onAddCandidateToPlan({
                    candidateId: cand.candidateId,
                    title: cand.title,
                    servings: cand.servings
                  })
              }
            },
            createIcon('calendar', 'sm'),
            'Đưa vào kế hoạch'
          ),
          onOpenStockUse
            ? createEl(
                'button',
                {
                  className: 'btn btn--culinary',
                  attrs: { type: 'button' },
                  on: {
                    click: () => {
                      const needs: Ui09UseNeedPrefill[] = cand.ingredients
                        .filter((ing) => ing.requiredQuantity !== null && ing.requiredQuantity.trim() !== '')
                        .map((ing) => ({
                          foodId: ing.foodId,
                          quantity: ing.requiredQuantity!,
                          standardUnitId: ing.standardUnitId
                        }));
                      onOpenStockUse({ needs });
                    }
                  }
                },
                createIcon('utensils', 'sm'),
                'Đã nấu · Ghi đã dùng…'
              )
            : null,
          createEl(
            'button',
            {
              className: 'btn',
              attrs: { type: 'button', 'aria-expanded': expanded ? 'true' : 'false' },
              on: {
                click: () => {
                  if (expanded) {
                    expandedCandidateIds.delete(cand.candidateId);
                  } else {
                    expandedCandidateIds.add(cand.candidateId);
                  }
                  render();
                }
              }
            },
            expanded ? 'Ẩn cách nấu' : 'Mở cách nấu'
          ),
          saveBtn
        )
      );
    });

    return createEl(
      'div',
      { className: 'stack-md' },
      sourceBanner,
      createEl('div', { className: 'recipe-grid' }, ...cards)
    );
  };

  const render = (): void => {
    if (disposed) {
      return;
    }
    clearChildren(container);

    const header = createPageHeader({
      title: 'Gợi ý món ăn AI',
      subtitle: 'Chọn người ăn và xem các món đã hậu kiểm an toàn theo kho thực tế.',
      scopeLabel,
      note: 'Ràng buộc ăn uống được hậu kiểm cho tất cả người ăn đã chọn — không bỏ người thiếu quyền và không hiển thị chi tiết dị ứng. Gợi ý chỉ mang tính tham khảo, không thay thế tư vấn y tế; người dị ứng nặng cần tự kiểm tra thành phần trước khi nấu.'
    });

    const dinerCheckboxes: HTMLElement[] = [];
    const dinerList =
      isGroupScope && members.length > 0
        ? members.filter((m) => m.membershipStatus === 'ACTIVE')
        : [
            {
              accountId: currentAccountId,
              displayName: currentDisplayName || 'Tôi',
              isLeader: false
            }
          ];

    for (const member of dinerList) {
      const id = `ui14-diner-${member.accountId}`;
      const isSelf = member.accountId === currentAccountId;
      const isChecked = selectedDinerIds.has(member.accountId);
      const checkbox = createEl('input', {
        id,
        attrs: {
          type: 'checkbox',
          checked: isChecked ? true : undefined
        }
      }) as HTMLInputElement;
      checkbox.addEventListener('change', () => {
        if (checkbox.checked) {
          selectedDinerIds.add(member.accountId);
        } else {
          selectedDinerIds.delete(member.accountId);
        }
        render();
      });
      dinerCheckboxes.push(
        createEl(
          'label',
          {
            className: isChecked ? 'diner-card diner-card--selected' : 'diner-card',
            attrs: { for: id }
          },
          checkbox,
          createEl('span', { className: 'member-avatar', attrs: { 'aria-hidden': 'true' } }, getInitials(member.displayName)),
          createEl(
            'span',
            { className: 'diner-card__name' },
            member.displayName,
            isSelf ? createBadge('Tôi', 'family') : null
          )
        )
      );
    }

    const servingsInput = createEl('input', {
      id: 'ui14-servings',
      className: 'input',
      attrs: { type: 'text', inputmode: 'decimal', value: servings }
    }) as HTMLInputElement;
    servingsInput.addEventListener('input', () => {
      servings = servingsInput.value;
    });

    const cookDateInput = createEl('input', {
      id: 'ui14-cook-date',
      className: 'input',
      attrs: { type: 'date', value: cookDate }
    }) as HTMLInputElement;
    cookDateInput.addEventListener('change', () => {
      cookDate = cookDateInput.value;
    });

    const prioritizeCheck = createEl('input', {
      id: 'ui14-prioritize-expiry',
      attrs: { type: 'checkbox', checked: prioritizeExpiry ? true : undefined }
    }) as HTMLInputElement;
    prioritizeCheck.addEventListener('change', () => {
      prioritizeExpiry = prioritizeCheck.checked;
    });

    const allowMissingCheck = createEl('input', {
      id: 'ui14-allow-missing',
      attrs: { type: 'checkbox', checked: allowMissingIngredients ? true : undefined }
    }) as HTMLInputElement;
    allowMissingCheck.addEventListener('change', () => {
      allowMissingIngredients = allowMissingCheck.checked;
    });

    const preferSelect = createEl(
      'select',
      { id: 'ui14-prefer-food', className: 'input' },
      createEl('option', { attrs: { value: '' } }, 'Không chọn'),
      ...foodOptions.map((f) =>
        createEl(
          'option',
          { attrs: { value: f.id, selected: f.id === preferFoodId ? true : undefined } },
          f.label
        )
      )
    ) as HTMLSelectElement;
    preferSelect.addEventListener('change', () => {
      preferFoodId = preferSelect.value;
    });

    const excludeSelect = createEl(
      'select',
      { id: 'ui14-exclude-food', className: 'input' },
      createEl('option', { attrs: { value: '' } }, 'Không chọn'),
      ...foodOptions.map((f) =>
        createEl(
          'option',
          { attrs: { value: f.id, selected: f.id === excludeFoodId ? true : undefined } },
          f.label
        )
      )
    ) as HTMLSelectElement;
    excludeSelect.addEventListener('change', () => {
      excludeFoodId = excludeSelect.value;
    });

    const ruleSelect = createEl(
      'select',
      { id: 'ui14-extra-rule', className: 'input' },
      createEl('option', { attrs: { value: '' } }, 'Không thêm quy tắc'),
      ...ruleOptions.map((r) =>
        createEl(
          'option',
          { attrs: { value: r.id, selected: r.id === additionalRuleId ? true : undefined } },
          `${r.label}${r.ruleKind === 'ALLERGEN' ? ' (Dị ứng · HARD)' : ''}`
        )
      )
    ) as HTMLSelectElement;
    ruleSelect.addEventListener('change', () => {
      additionalRuleId = ruleSelect.value;
    });

    const strengthSelect = createEl(
      'select',
      { id: 'ui14-extra-rule-strength', className: 'input' },
      createEl('option', { attrs: { value: 'SOFT', selected: additionalRuleStrength === 'SOFT' ? true : undefined } }, 'Ưu tiên'),
      createEl('option', { attrs: { value: 'HARD', selected: additionalRuleStrength === 'HARD' ? true : undefined } }, 'Bắt buộc')
    ) as HTMLSelectElement;
    strengthSelect.addEventListener('change', () => {
      additionalRuleStrength = strengthSelect.value === 'HARD' ? 'HARD' : 'SOFT';
    });

    const submitLabel = loading
      ? 'Đang gợi ý…'
      : rateLimitRemainingSec > 0
        ? `Vui lòng chờ ${rateLimitRemainingSec}s…`
        : 'Nhận gợi ý món ăn';

    const formCard = createCard({
      title: 'Bước 1 · Chọn người ăn & Tham số',
      subtitle: 'Danh sách thành viên hiển thị sạch, không lộ thông tin dị ứng cá nhân.',
      headerRight: createBadge(`${selectedDinerIds.size} người ăn đã chọn`, 'family', 'users'),
      body: createEl(
        'form',
        { className: 'stack-md', on: { submit: (e) => void handleSuggest(e) } },
        createEl('div', { className: 'diner-grid' }, ...dinerCheckboxes),
        createEl(
          'div',
          { className: 'fields' },
          createEl(
            'div',
            { className: 'field-group' },
            createEl('label', { attrs: { for: 'ui14-servings' } }, 'Khẩu phần'),
            servingsInput
          ),
          createEl(
            'div',
            { className: 'field-group' },
            createEl('label', { attrs: { for: 'ui14-cook-date' } }, 'Ngày dự kiến nấu'),
            cookDateInput
          )
        ),
        createEl(
          'label',
          { className: 'checkbox-row', attrs: { for: 'ui14-prioritize-expiry' } },
          prioritizeCheck,
          createEl('span', {}, 'Ưu tiên nguyên liệu sắp hết hạn (sau cổng an toàn cứng)')
        ),
        createEl(
          'label',
          { className: 'checkbox-row', attrs: { for: 'ui14-allow-missing' } },
          allowMissingCheck,
          createEl(
            'span',
            {},
            'Cho phép gợi ý món cần mua thêm nguyên liệu (để lên thực đơn; phần thiếu được liệt kê và có thể tạo danh sách mua)'
          )
        ),
        createEl(
          'details',
          { className: 'options-disclosure' },
          createEl('summary', {}, 'Tùy chọn chuẩn (nguyên liệu ưu tiên/tránh & quy tắc bổ sung)'),
          createEl(
            'div',
            { className: 'fields' },
            createEl(
              'div',
              { className: 'field-group' },
              createEl('label', { attrs: { for: 'ui14-prefer-food' } }, 'Ưu tiên nguyên liệu'),
              preferSelect
            ),
            createEl(
              'div',
              { className: 'field-group' },
              createEl('label', { attrs: { for: 'ui14-exclude-food' } }, 'Tránh nguyên liệu'),
              excludeSelect
            ),
            createEl(
              'div',
              { className: 'field-group' },
              createEl('label', { attrs: { for: 'ui14-extra-rule' } }, 'Quy tắc bổ sung'),
              ruleSelect
            ),
            createEl(
              'div',
              { className: 'field-group' },
              createEl('label', { attrs: { for: 'ui14-extra-rule-strength' } }, 'Mức độ quy tắc'),
              strengthSelect
            )
          )
        ),
        createEl(
          'div',
          { className: 'actions' },
          createEl(
            'button',
            {
              className: 'btn btn--culinary',
              attrs: {
                type: 'submit',
                disabled: loading || rateLimitRemainingSec > 0 ? true : undefined
              }
            },
            createIcon('sparkles', 'sm'),
            submitLabel
          )
        )
      )
    });

    const rateLimitBanner =
      rateLimitRemainingSec > 0
        ? createBanner(
            'warn',
            `Bạn đang trong thời gian chờ giới hạn lượt gợi ý AI. Thử lại sau ${rateLimitRemainingSec} giây.`
          )
        : null;

    container.appendChild(
      createEl(
        'section',
        { className: 'stack-lg' },
        header,
        renderSubNav(),
        rateLimitBanner,
        banner ? createBanner(banner.kind, banner.message) : null,
        formCard,
        renderResultSection()
      )
    );
  };

  void (async () => {
    try {
      const [foodPage, rulePage, memberPage] = await Promise.all([
        api.lookupActiveOptions({ kind: 'FOOD', pageSize: 100 }),
        api.lookupActiveOptions({ kind: 'DIETARY_RULE', pageSize: 100 }),
        isGroupScope ? api.listGroupMembers(scopeId, { pageSize: 100 }) : Promise.resolve(null)
      ]);
      if (disposed) {
        return;
      }
      foodOptions = foodPage.items;
      ruleOptions = rulePage.items;
      if (memberPage) {
        members = memberPage.items;
      }
      render();
    } catch (error) {
      if (!disposed && (error instanceof ApiHttpError || error instanceof ApiNetworkError)) {
        banner = { kind: 'warn', message: `Chưa tải đủ danh mục tùy chọn: ${error.message}` };
        render();
      }
    }
  })();

  render();

  return () => {
    disposed = true;
    stopRateLimitTimer();
    closeDialog?.();
  };
}
