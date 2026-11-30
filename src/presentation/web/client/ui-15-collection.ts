/**
 * UI-15 · Bộ sưu tập (UC-12: R5–R7).
 * - Hai tab: Yêu thích của tôi (FAVORITE theo tài khoản) và Phổ biến trong phạm vi (POPULAR theo scope).
 * - Phổ biến là cờ của phạm vi hiện tại, không phải bảng xếp hạng hay đề xuất "top".
 * - Gửi marked=false kèm expectedVersion đúng; 409 tải lại trạng thái cờ mới nhất.
 * - Công thức ngừng sử dụng hiển thị nhãn "Ngừng sử dụng · Lịch sử", chỉ cho bỏ cờ, không đề nghị dùng mới.
 */

import {
  ApiClient,
  ApiHttpError,
  ApiNetworkError,
  type CollectionItemDto,
  type CollectionKindDto
} from './api-client.js';
import {
  createBadge,
  createCard,
  createEmptyState,
  createPageHeader,
  createPaginationBar,
  createSkeletonPlaceholder
} from './components.js';
import {
  clearChildren,
  createBanner,
  createEl,
  type BannerKind
} from './dom-safe.js';
import { createIcon } from './icons.js';
import { ROUTES } from './router.js';

export interface Ui15CollectionOptions {
  readonly container: HTMLElement;
  readonly api: ApiClient;
  readonly scopeId: string;
  readonly scopeLabel: string;
  readonly initialTab?: CollectionKindDto;
  readonly onOpenRecipes: (recipeId?: string) => void;
  readonly onOpenSuggestions: () => void;
}

export function mountUi15Collection(options: Ui15CollectionOptions): () => void {
  const {
    container,
    api,
    scopeId,
    scopeLabel,
    initialTab,
    onOpenRecipes,
    onOpenSuggestions
  } = options;

  let disposed = false;
  let activeTab: CollectionKindDto = initialTab ?? 'FAVORITE';
  let loading = false;
  let busyRecipeId: string | null = null;
  let items: readonly CollectionItemDto[] = [];
  let currentPage = 1;
  let pageSize = 50;
  let totalItems = 0;
  let loadError: string | null = null;
  let banner: { readonly kind: BannerKind; readonly message: string } | null = null;

  const loadCollection = async (targetPage = currentPage): Promise<void> => {
    currentPage = targetPage;
    loading = true;
    loadError = null;
    render();
    try {
      const page = await api.listRecipeCollection(scopeId, {
        kind: activeTab,
        page: currentPage,
        pageSize
      });
      if (disposed) {
        return;
      }
      items = page.items;
      currentPage = page.page;
      pageSize = page.pageSize;
      totalItems = page.total;
    } catch (error) {
      if (disposed) {
        return;
      }
      if (error instanceof ApiHttpError || error instanceof ApiNetworkError) {
        loadError = error.message;
        items = [];
      }
    } finally {
      if (!disposed) {
        loading = false;
        render();
      }
    }
  };

  const handleUnmark = async (item: CollectionItemDto): Promise<void> => {
    if (busyRecipeId !== null) {
      return;
    }
    busyRecipeId = item.recipeId;
    banner = null;
    render();
    try {
      if (activeTab === 'FAVORITE') {
        let expectedVersion = item.version;
        if (expectedVersion === null) {
          const profile = await api.getProfile();
          expectedVersion = profile.version;
        }
        await api.setRecipeFavorite(scopeId, item.recipeId, {
          marked: false,
          expectedVersion
        });
        if (disposed) {
          return;
        }
        banner = { kind: 'success', message: `Đã bỏ yêu thích “${item.title}”.` };
      } else {
        await api.setRecipePopular(scopeId, item.recipeId, {
          marked: false,
          expectedVersion: item.version
        });
        if (disposed) {
          return;
        }
        banner = { kind: 'success', message: `Đã bỏ cờ phổ biến “${item.title}” trong ${scopeLabel}.` };
      }
      await loadCollection();
    } catch (error) {
      if (disposed) {
        return;
      }
      if (error instanceof ApiHttpError && error.status === 409) {
        banner = {
          kind: 'warn',
          message: 'Trạng thái cờ đã thay đổi. Đang tải lại danh sách mới nhất.'
        };
        await loadCollection();
      } else if (error instanceof ApiHttpError || error instanceof ApiNetworkError) {
        banner = { kind: 'error', message: error.message };
      }
    } finally {
      if (!disposed) {
        busyRecipeId = null;
        render();
      }
    }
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
          on: { click: () => onOpenRecipes() }
        },
        createIcon('book-open', 'sm'),
        'Thư viện công thức'
      ),
      createEl(
        'button',
        {
          className: 'tab-btn tab-btn--with-icon',
          attrs: { type: 'button', 'aria-selected': 'false' },
          on: { click: onOpenSuggestions }
        },
        createIcon('sparkles', 'sm'),
        'Gợi ý AI'
      ),
      createEl(
        'a',
        {
          className: 'tab-btn tab-btn--with-icon',
          attrs: { href: ROUTES['ui-15'].hash, 'aria-selected': 'true', 'aria-current': 'page' }
        },
        createIcon('bookmark', 'sm'),
        'Bộ sưu tập'
      )
    );

  const render = (): void => {
    if (disposed) {
      return;
    }
    clearChildren(container);

    const header = createPageHeader({
      title: 'Bộ sưu tập công thức',
      subtitle: 'Truy cập nhanh các món yêu thích của bạn và món được đánh dấu phổ biến theo phạm vi.',
      scopeLabel,
      note: 'Phổ biến là cờ đánh dấu của phạm vi hiện tại, không phải bảng xếp hạng hay đề xuất "top".',
      actions: [
        createEl(
          'button',
          {
            className: 'btn btn--primary',
            attrs: { type: 'button' },
            on: { click: () => onOpenRecipes() }
          },
          createIcon('book-open', 'sm'),
          'Tra cứu công thức'
        )
      ]
    });

    const tabs = createEl(
      'div',
      { className: 'tabs', attrs: { role: 'tablist', 'aria-label': 'Loại bộ sưu tập' } },
      createEl(
        'button',
        {
          className: 'tab-btn tab-btn--with-icon',
          attrs: {
            type: 'button',
            role: 'tab',
            'aria-selected': activeTab === 'FAVORITE' ? 'true' : 'false'
          },
          on: {
            click: () => {
              if (activeTab !== 'FAVORITE') {
                activeTab = 'FAVORITE';
                banner = null;
                void loadCollection(1);
              }
            }
          }
        },
        createIcon('bookmark', 'sm'),
        'Yêu thích của tôi'
      ),
      createEl(
        'button',
        {
          className: 'tab-btn tab-btn--with-icon',
          attrs: {
            type: 'button',
            role: 'tab',
            'aria-selected': activeTab === 'POPULAR' ? 'true' : 'false'
          },
          on: {
            click: () => {
              if (activeTab !== 'POPULAR') {
                activeTab = 'POPULAR';
                banner = null;
                void loadCollection(1);
              }
            }
          }
        },
        createIcon('users', 'sm'),
        `Phổ biến trong ${scopeLabel}`
      )
    );

    let body: HTMLElement;
    if (loading && items.length === 0) {
      body = createSkeletonPlaceholder('Đang tải bộ sưu tập…', 3);
    } else if (loadError) {
      body = createEl(
        'div',
        { className: 'stack-md' },
        createBanner('error', loadError),
        createEl(
          'div',
          { className: 'actions' },
          createEl(
            'button',
            {
              className: 'btn',
              attrs: { type: 'button' },
              on: { click: () => void loadCollection() }
            },
            createIcon('refresh', 'sm'),
            'Thử tải lại'
          )
        )
      );
    } else if (items.length === 0) {
      body = createEmptyState({
        icon: 'bookmark',
        title:
          activeTab === 'FAVORITE'
            ? 'Chưa có công thức yêu thích nào'
            : `Chưa có món phổ biến trong ${scopeLabel}`,
        description:
          activeTab === 'FAVORITE'
            ? 'Đánh dấu yêu thích ở Thư viện công thức hoặc lưu bản cá nhân từ Gợi ý AI để xuất hiện tại đây.'
            : `Đây là cờ đánh dấu của phạm vi ${scopeLabel} (không phải bảng xếp hạng). Mở Thư viện công thức để gắn cờ phổ biến.`,
        action: createEl(
          'button',
          {
            className: 'btn btn--primary',
            attrs: { type: 'button' },
            on: { click: () => onOpenRecipes() }
          },
          createIcon('book-open', 'sm'),
          'Mở Thư viện công thức (UI-13)'
        )
      });
    } else {
      const cards = items.map((item) => {
        const isInactive = item.status === 'INACTIVE';
        const isBusy = busyRecipeId === item.recipeId;
        const visualCls = isInactive
          ? 'recipe-card__visual recipe-card__visual--muted'
          : 'recipe-card__visual recipe-card__visual--ok';

        return createEl(
          'article',
          { className: isInactive ? 'recipe-card recipe-card--inactive' : 'recipe-card' },
          createEl(
            'div',
            { className: visualCls },
            createEl(
              'div',
              { className: 'recipe-list-card__title-row' },
              createEl(
                'span',
                { className: isInactive ? 'dish-emblem' : 'dish-emblem dish-emblem--family' },
                createIcon(isInactive ? 'clock' : 'utensils', 'md')
              ),
              createEl('h3', {}, item.title)
            ),
            createBadge(
              isInactive ? 'Ngừng sử dụng · Lịch sử' : 'Đang sử dụng',
              isInactive ? 'muted' : 'ok'
            )
          ),
          createEl(
            'div',
            { className: 'recipe-card__body' },
            createEl(
              'p',
              { className: 'field-hint' },
              isInactive
                ? 'Công thức đã ngừng sử dụng — chỉ giữ lại làm lịch sử và cho phép bỏ cờ, không đề nghị dùng mới.'
                : activeTab === 'FAVORITE'
                  ? 'Lưu theo tài khoản cá nhân của bạn trên mọi phạm vi.'
                  : `Đang gắn cờ phổ biến trong phạm vi ${scopeLabel} (cờ phạm vi, không phải xếp hạng).`
            )
          ),
          createEl(
            'div',
            { className: 'recipe-card__actions' },
            !isInactive
              ? createEl(
                  'button',
                  {
                    className: 'btn btn--primary',
                    attrs: { type: 'button' },
                    on: { click: () => onOpenRecipes(item.recipeId) }
                  },
                  createIcon('book-open', 'sm'),
                  'Xem công thức'
                )
              : null,
            createEl(
              'button',
              {
                className: 'btn',
                attrs: { type: 'button', disabled: isBusy ? true : undefined },
                on: { click: () => void handleUnmark(item) }
              },
              isBusy
                ? 'Đang cập nhật…'
                : activeTab === 'FAVORITE'
                  ? 'Bỏ yêu thích'
                  : 'Bỏ cờ phổ biến'
            )
          )
        );
      });

      body = createEl('div', { className: 'recipe-grid' }, ...cards);
    }

    container.appendChild(
      createEl(
        'section',
        { className: 'stack-lg' },
        header,
        renderSubNav(),
        banner ? createBanner(banner.kind, banner.message) : null,
        createCard({
          title: activeTab === 'FAVORITE' ? 'Yêu thích của tôi' : `Phổ biến trong ${scopeLabel}`,
          subtitle:
            activeTab === 'FAVORITE'
              ? 'Danh sách riêng theo tài khoản, không nhân bản giữa các nhóm.'
              : `Cờ phạm vi dành riêng cho ${scopeLabel}, không phải bảng xếp hạng.`,
          headerRight: tabs,
          body,
          footer: createPaginationBar({
            page: currentPage,
            pageSize,
            total: totalItems,
            disabled: loading,
            onPageChange: (nextPage) => {
              void loadCollection(nextPage);
            }
          })
        })
      )
    );
  };

  void loadCollection();

  return () => {
    disposed = true;
  };
}
