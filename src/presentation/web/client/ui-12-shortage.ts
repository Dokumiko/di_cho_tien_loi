/**
 * Nguyên liệu còn thiếu (#/plans/shortage?planId=…, ui-12; UC-09, BR-06, BR-11, AC-12) — mockup-v4 shortage.html.
 * - Máy chủ tính phần thiếu của thực đơn sau khi trừ đồ trong tủ (E1); màn gộp theo món, ghi đơn vị ngắn.
 * - Chọn danh sách để thêm vào hoặc "Tạo danh sách mới" (theo kỳ của thực đơn); đổi lựa chọn thì tính lại.
 * - Bấm thêm thì xác nhận đúng bản vừa xem (E2, có khoá chống gửi đôi). 409 thì tính lại và báo, không tự xác nhận.
 * Không hiện phiên bản, mã lỗi hay mã nội bộ.
 */

import {
  ApiHttpError,
  ApiNetworkError,
  generateIdempotencyKey,
  type ApiClient,
  type CatalogOptionDto,
  type ListSummaryDto,
  type MealPlanViewDto,
  type ShortagePreviewDto,
  type TargetSelectionDto
} from './api-client.js';
import { UNSURE_TEXT, createSkeletonPlaceholder, formatQtyWithUnit, resolveFoodLabel, unitSymbol } from './components.js';
import { clearChildren, createEl } from './dom-safe.js';
import { vnBusinessDate } from './home-today.js';
import { mealErrorText } from './meal-suggest.js';
import { createErrBox, createField, createSelect, formatListWhen, showErr } from './ui-05-lists.js';
import { formatDdMm, lowerFirst } from './ui-09-stock-change.js';
import { createButton, createList, createListRow } from './ui-kit.js';

export interface Ui12Options {
  readonly container: HTMLElement;
  readonly api: ApiClient;
  readonly scopeId: string;
  readonly scopeLabel: string;
  readonly planId: string;
  readonly today?: string;
  readonly onBackToPlan: (planId: string) => void;
  readonly onOpenList: (listId: string) => void;
}

interface FoodNeed {
  readonly foodId: string;
  readonly standardUnitId: string;
  readonly quantity: number;
  readonly firstDate: string;
}

const NEW_VALUE = 'NEW';

/** Gộp các dòng thiếu theo món + đơn vị: cộng lượng cần mua, giữ ngày cần sớm nhất. */
export function groupShortage(lines: ShortagePreviewDto['lines']): FoodNeed[] {
  const out = new Map<string, FoodNeed>();
  for (const line of lines) {
    const qty = Number(line.proposedPurchaseQuantity);
    if (!(qty > 0)) continue;
    const key = `${line.foodId}|${line.standardUnitId}`;
    const prev = out.get(key);
    out.set(key, {
      foodId: line.foodId,
      standardUnitId: line.standardUnitId,
      quantity: Math.round(((prev?.quantity ?? 0) + qty) * 1e6) / 1e6,
      firstDate: prev && prev.firstDate < line.needDate ? prev.firstDate : line.needDate
    });
  }
  return [...out.values()];
}

export function mountUi12Shortage(options: Ui12Options): () => void {
  const { container, api, scopeId, planId } = options;
  const today = options.today ?? vnBusinessDate(new Date());
  let disposed = false;
  let plan: MealPlanViewDto | null = null;
  let lists: readonly ListSummaryDto[] = [];
  let foods: readonly CatalogOptionDto[] = [];
  let conversions: readonly CatalogOptionDto[] = [];
  let target = NEW_VALUE;
  let preview: ShortagePreviewDto | null = null;
  let key = generateIdempotencyKey('shortage');
  let status: 'loading' | 'ready' | 'error' = 'loading';
  let busy = false;
  /** Lần gửi trước mất phản hồi: khoá ô chọn danh sách, bấm lại gửi đúng bản xem trước cũ. */
  let unsure = false;
  let notice: string | null = null;

  const body = createEl('div', { className: 'stack-md' });
  const err = createErrBox();

  const periodText = (): string | null =>
    plan?.startDate && plan.endDate ? formatListWhen(plan.planType, plan.startDate, plan.endDate) : null;

  const targetSelection = (): TargetSelectionDto => {
    if (target !== NEW_VALUE) return { mode: 'MERGE', targetListId: target };
    const period = periodText();
    return {
      mode: 'NEW',
      newList: {
        name: period ? `Đi chợ ${lowerFirst(period)}` : 'Đi chợ theo thực đơn',
        periodType: plan?.planType === 'DAY' ? 'DAY' : 'WEEK',
        startDate: plan?.startDate ?? today,
        endDate: plan?.endDate ?? today
      }
    };
  };

  /** Tính phần thiếu với danh sách đang chọn; trả về true khi tính được. */
  const runPreview = async (): Promise<boolean> => {
    status = 'loading';
    render();
    let ok = false;
    try {
      const result = await api.previewMissingGeneration(scopeId, planId, targetSelection());
      // Thiếu mốc đối chiếu thì không cho xác nhận (E2 cần snapshot).
      if (!result?.snapshot || !Array.isArray(result.lines)) throw new Error('missing snapshot');
      preview = result;
      key = generateIdempotencyKey('shortage');
      unsure = false;
      status = 'ready';
      showErr(err, null);
      ok = true;
    } catch (error) {
      preview = null;
      status = 'error';
      showErr(err, mealErrorText(error, 'Không tính được phần nguyên liệu còn thiếu. Thử lại sau.'));
    }
    if (!disposed) render();
    return ok;
  };

  const confirm = async (): Promise<void> => {
    if (!preview || busy) return;
    busy = true;
    showErr(err, null);
    notice = null;
    try {
      const receipt = await api.confirmMissingGeneration(
        scopeId,
        planId,
        { target: preview.target, snapshot: preview.snapshot, previewFingerprint: preview.previewFingerprint, confirmed: true },
        key
      );
      if (disposed) return;
      if (receipt.listId) {
        options.onOpenList(receipt.listId);
        return;
      }
      notice = 'Nhà đã đủ nguyên liệu, không cần thêm vào danh sách.';
      render();
    } catch (error) {
      if (disposed) return;
      if (error instanceof ApiNetworkError) {
        // Giữ khoá và bản xem trước, khoá ô chọn danh sách: bấm lại gửi đúng như vừa rồi.
        unsure = true;
        render();
        showErr(err, UNSURE_TEXT);
        return;
      }
      if (error instanceof ApiHttpError && error.status === 409 && error.code !== 'IDEMPOTENCY_MISMATCH') {
        busy = false;
        if (await runPreview()) {
          notice = 'Thực đơn, tủ lạnh hoặc danh sách vừa thay đổi. App đã tính lại, bạn xem rồi bấm lại.';
          render();
        }
        return;
      }
      key = generateIdempotencyKey('shortage');
      unsure = false;
      render();
      showErr(
        err,
        error instanceof ApiHttpError && error.code === 'IDEMPOTENCY_MISMATCH'
          ? 'Yêu cầu này đã gửi với nội dung khác. Xem lại rồi bấm lại.'
          : mealErrorText(error, 'Chưa thêm được vào danh sách.')
      );
    } finally {
      busy = false;
    }
  };

  const render = (): void => {
    if (disposed) return;
    clearChildren(body);
    const period = periodText();
    body.appendChild(createEl('h1', {}, 'Nguyên liệu còn thiếu'));
    body.appendChild(
      createEl('p', { className: 'note' }, period ? `${period}, đã trừ đồ đang có trong tủ.` : 'Đã trừ đồ đang có trong tủ.')
    );
    if (notice) body.appendChild(createEl('div', { className: 'notice', attrs: { role: 'status' } }, createEl('span', {}, notice)));
    if (status === 'loading') {
      body.appendChild(createSkeletonPlaceholder('Đang tính nguyên liệu còn thiếu…', 4));
      return;
    }
    if (status === 'error' || !preview) {
      body.appendChild(err);
      body.appendChild(createButton('Thử lại', { kind: 'secondary', onClick: () => void runPreview() }));
      return;
    }
    const needs = groupShortage(preview.lines);
    if (needs.length === 0) {
      body.appendChild(createEl('p', { className: 'lead' }, 'Nhà đã đủ nguyên liệu cho thực đơn này.'));
      body.appendChild(createButton('Về thực đơn', { kind: 'secondary', block: true, onClick: () => options.onBackToPlan(planId) }));
      return;
    }
    const unitOf = (unitId: string): string =>
      unitSymbol(conversions.find((c) => c.fromUnitId === unitId && c.standardUnitId === unitId)?.label);
    body.appendChild(
      createList(
        needs.map((n) =>
          createListRow({
            title: resolveFoodLabel(n.foodId, foods, 'Nguyên liệu'),
            meta: `Cần từ ${formatDdMm(n.firstDate, today)}`,
            value: formatQtyWithUnit(String(n.quantity), unitOf(n.standardUnitId))
          })
        ),
        'Nguyên liệu còn thiếu'
      )
    );
    const select = createSelect(
      'shortage-target',
      [
        ...lists
          .filter((l) => l.status !== 'COMPLETED')
          .map((l) => ({
            value: l.listId,
            label: `${l.name} (${l.periodType === 'DAY' ? formatDdMm(l.startDate, today) : `${formatDdMm(l.startDate, today)} – ${formatDdMm(l.endDate, today)}`})`
          })),
        { value: NEW_VALUE, label: 'Tạo danh sách mới' }
      ],
      target
    );
    select.disabled = unsure;
    select.addEventListener('change', () => {
      target = select.value;
      notice = null;
      void runPreview();
    });
    body.appendChild(createEl('div', { className: 'form' }, createField('shortage-target', 'Thêm vào danh sách', select)));
    body.appendChild(err);
    body.appendChild(
      createButton(`Thêm ${needs.length} món vào danh sách`, { kind: 'primary', block: true, onClick: () => void confirm() })
    );
  };

  const load = async (): Promise<void> => {
    render();
    try {
      const [planView, page, foodPage, convPage] = await Promise.all([
        api.getMealPlan(scopeId, planId).catch(() => null),
        api.listShoppingLists(scopeId, { page: 1, pageSize: 50 }).catch(() => null),
        api.lookupActiveOptions({ kind: 'FOOD', page: 1, pageSize: 100 }).catch(() => null),
        api.lookupActiveOptions({ kind: 'CONVERSION', scopeId, page: 1, pageSize: 100 }).catch(() => null)
      ]);
      if (disposed) return;
      plan = planView;
      lists = page?.items ?? [];
      foods = foodPage?.items ?? [];
      conversions = convPage?.items ?? [];
      target = lists.find((l) => l.status !== 'COMPLETED')?.listId ?? NEW_VALUE;
    } catch {
      // Các lời gọi phụ đã tự bắt lỗi; vẫn tính phần thiếu với danh sách mới.
    }
    await runPreview();
  };

  container.appendChild(createEl('div', { className: 'shortage stack-md' }, body));
  void load();
  return () => {
    disposed = true;
  };
}
