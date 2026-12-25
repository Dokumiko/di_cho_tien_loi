/**
 * Same-origin REST API client for Đi chợ tiện lợi (TKCT-BT-1.0, H5).
 * Security invariants:
 * - `csrfToken` is kept strictly in memory (RAM), NEVER in localStorage/sessionStorage.
 * - Uses `credentials: 'same-origin'` for HttpOnly `dctl_sid` cookie.
 * - Distinguishes network/timeout failures from HTTP errors so logout can warn cleanly.
 * - Uses `import type` directly from `src/contracts/` (erased completely at JS emit)
 *   to guarantee compile-time DTO parity between Client and Server (`F3-02`, `F2-10`).
 */

import type {
  GroupStatus,
  LoginInput,
  MembershipStatus,
  NotificationTargetKind,
  RegisterInput,
  RegistrationView,
  SafeAccount,
  ScopeOption,
  SessionView
} from '../../../contracts/access.js';
import type {
  AccountDetailView,
  AccountStateResult,
  AccountView,
  AdminCreateAccountInput,
  AdminUpdateAccountInput,
  DeactivateAccountInput,
  GroupImpactAction,
  GroupImpactActionKind,
  ImpactView,
  LockAccountInput,
  UnlockAccountInput
} from '../../../contracts/admin-account.js';
import type {
  AdditionalRuleInput,
  AiStats,
  AiSuggestionSourceKind,
  SuggestCommand,
  SuggestedCandidateView,
  SuggestionResultCode,
  SuggestionView
} from '../../../contracts/ai-recipes.js';
import type {
  CatalogCategoryDetail,
  CatalogConversionDetail,
  CatalogCreateInput,
  CatalogDeactivateInput,
  CatalogDietaryRuleDetail,
  CatalogFoodDetail,
  CatalogPreviewResult,
  CatalogRecordBase,
  CatalogRecordDetail,
  CatalogRefType,
  CatalogTypeSlug,
  CatalogUnitDetail,
  CatalogUpdateInput,
  CategoryWriteInput,
  ConversionCreateInput,
  ConversionUpdateInput,
  DietaryRuleWriteInput,
  FoodRuleAssessmentInput,
  FoodRuleAssessmentView,
  FoodWriteInput,
  RecipeDraftCommand,
  RecipeLibraryDeactivateInput,
  RecipeLibraryDetail,
  RecipeLibraryPreviewCommand,
  RecipeLibraryPreviewResult,
  RecipeLibraryPublishRevisionCommand,
  RecipeLibraryRevisionItem,
  UnitWriteInput
} from '../../../contracts/catalog-admin.js';
import type {
  CatalogOption,
  CatalogOptionKind,
  CatalogStatus,
  DietaryRuleKind,
  FoodRuleAssessment,
  StorageGuide
} from '../../../contracts/catalog.js';
import type {
  AccountRole,
  AccountStatus,
  Page
} from '../../../contracts/common.js';
import type { ModerationTargetType } from '../../../contracts/content-flag.js';
import type { ErrorPayload, FieldError } from '../../../contracts/errors.js';
import type {
  AlreadyMemberResult,
  CreateGroupInput,
  GroupResult,
  GroupView,
  InvitationDecision,
  InvitationStatus,
  InvitationView,
  InviteMemberInput,
  LeaveGroupInput,
  MemberView,
  RespondInvitationInput,
  TransferLeaderInput
} from '../../../contracts/group.js';
import type {
  InboxEntry,
  NotificationTarget,
  NotificationType,
  ReadResult
} from '../../../contracts/inbox.js';
import type {
  ChangeReceipt,
  ChangeReceiptLine,
  ChangeType,
  CorrectionCommand,
  DiscardCommand,
  DiscardReason,
  EditLotCommand,
  LotAllocation,
  LotDetailView,
  LotState,
  LotView,
  ManualLotCommand,
  UseCommand,
  UseNeedCommand,
  UseNeedItem,
  UseProposal,
  UseShortage
} from '../../../contracts/inventory.js';
import type {
  ConfirmMissingGenerationCommand,
  CreateMealPlanCommand,
  GenerationReceipt,
  MealDishView,
  MealDishWriteInput,
  MealPlanSummary,
  MealPlanView,
  MealSlotView,
  MealSlotWriteInput,
  MealType,
  PlanStatus,
  ReplaceMealPlanCommand,
  RequirementsView,
  ShortageLine,
  ShortagePreview,
  ShortageSnapshot
} from '../../../contracts/meal.js';
import type {
  ModerationCaseDetail,
  ModerationCaseStatus,
  ModerationCaseView,
  ModerationDecisionCommand,
  ModerationDecisionType,
  ModerationStandardType,
  ModerationSuggestion
} from '../../../contracts/moderation.js';
import type {
  AlertActionCommand,
  AlertActionView,
  AlertDetail,
  AlertSeverity,
  AlertStatus,
  AlertSummary,
  MetricStatus,
  MetricView,
  MonitoringSnapshot
} from '../../../contracts/monitoring.js';
import type {
  ConstraintStrength,
  GrantView,
  ProfileConstraintView,
  ProfileConstraintWriteInput,
  ProfileGrantsListView,
  ProfileView,
  ProfileWriteInput,
  ScopeSelection,
  SetProfileGrantInput,
  SwitchScopeInput
} from '../../../contracts/profile.js';
import type {
  CollectionItem,
  CollectionKind,
  FlagView,
  IngredientAvailability,
  IngredientCheck,
  InventoryCheckStatus,
  RecipeLibrarySummary,
  RecipeSearchView,
  RecipeSourceKind,
  RecipeStatus,
  RecipeSummary,
  RecipeVersionView,
  RecipeView,
  SaveCandidateCommand,
  SavedRecipe,
  SetFavoriteCommand,
  SetPopularCommand
} from '../../../contracts/recipes.js';
import type { RunStats, RunSummary } from '../../../contracts/reminders.js';
import type {
  OtherMovementRow,
  OtherMovementType,
  OverdueRow,
  ReportBucket,
  ReportBucketRow,
  ReportType,
  ReportView
} from '../../../contracts/reports.js';
import type {
  AddItemInput,
  AssignItemInput,
  ChangeScopeInput,
  CreateListInput,
  DetachItemPreview,
  EditItemInput,
  EditListInput,
  FoodInput,
  HiddenResult,
  HideItemInput,
  HideListInput,
  ItemView,
  ItemWriteResult,
  ListStatus,
  ListSummary,
  ListWriteResult,
  PeriodType,
  PreviewScopeChangeInput,
  PurchaseCommand,
  PurchaseState,
  ScopeChangePreview,
  ScopeWriteResult,
  ShoppingListView,
  ShortageChange,
  TargetSelection
} from '../../../contracts/shopping.js';
import { getAiSuggestTimeoutMs } from './client-config.js';

export type ClientFieldError = FieldError;

export type ClientErrorPayload = Omit<ErrorPayload, 'correlationId'> & {
  readonly correlationId?: string;
};

export class ApiHttpError extends Error {
  readonly status: number;
  readonly code: string;
  readonly fieldErrors: readonly ClientFieldError[];
  readonly correlationId?: string;
  readonly retryAfterSec?: number;

  constructor(
    status: number,
    payload: ClientErrorPayload,
    retryAfterSec?: number
  ) {
    super(payload.message);
    this.name = 'ApiHttpError';
    this.status = status;
    this.code = payload.code;
    this.fieldErrors = payload.fieldErrors ?? [];
    this.correlationId = payload.correlationId;
    this.retryAfterSec = retryAfterSec;
  }
}

export class ApiNetworkError extends Error {
  constructor(message = 'Không nhận được phản hồi từ máy chủ.', cause?: unknown) {
    super(message, cause !== undefined ? { cause } : undefined);
    this.name = 'ApiNetworkError';
  }
}

// ============================================================================
// Type-locked DTO aliases from `src/contracts/` (zero runtime code emitted)
// ============================================================================

export type RegisterRequestDto = RegisterInput;
export type RegisterResponseDto = RegistrationView;
export type LoginRequestDto = LoginInput;
export type SafeAccountDto = SafeAccount;
export type ScopeOptionDto = ScopeOption;
export type SessionViewDto = SessionView;

export type ConstraintStrengthDto = ConstraintStrength;
export type ProfileConstraintViewDto = ProfileConstraintView;
export type GrantViewDto = GrantView;
export type ProfileViewDto = ProfileView;
export type ProfileConstraintWriteDto = ProfileConstraintWriteInput;
export type ProfileWriteRequestDto = ProfileWriteInput;
export type ScopeSelectionDto = ScopeSelection;
export type SwitchScopeRequestDto = SwitchScopeInput;
export type ProfileGrantsListDto = ProfileGrantsListView;
export type SetProfileGrantRequestDto = SetProfileGrantInput;

export type CatalogOptionKindDto = CatalogOptionKind;
export type CatalogOptionDto = CatalogOption;
export type PageDto<T> = Page<T>;

export type GroupStatusDto = GroupStatus;
export type MembershipStatusDto = MembershipStatus;
export type InvitationStatusDto = InvitationStatus;
export type InvitationDecisionDto = InvitationDecision;
export type CreateGroupRequestDto = CreateGroupInput;
export type GroupViewDto = GroupView;
export type MemberViewDto = MemberView;
export type InviteMemberRequestDto = InviteMemberInput;
export type InvitationViewDto = InvitationView;
export type AlreadyMemberResultDto = AlreadyMemberResult;
export type InviteMemberResponseDto = InvitationViewDto | AlreadyMemberResultDto;
export type RespondInvitationRequestDto = RespondInvitationInput;
export type LeaveGroupRequestDto = LeaveGroupInput;
export type TransferLeaderRequestDto = TransferLeaderInput;
export type GroupResultDto = GroupResult;

export type AccountRoleDto = AccountRole;
export type AccountStatusDto = AccountStatus;
export type AdminAccountViewDto = AccountView;
export type AdminAccountDetailViewDto = AccountDetailView;
export type AdminCreateAccountRequestDto = AdminCreateAccountInput;
export type AdminUpdateAccountRequestDto = AdminUpdateAccountInput;
export type LockAccountRequestDto = LockAccountInput;
export type UnlockAccountRequestDto = UnlockAccountInput;
export type DeactivateAccountRequestDto = DeactivateAccountInput;
export type AccountStateResultDto = AccountStateResult;
export type GroupImpactActionKindDto = GroupImpactActionKind;
export type GroupImpactActionDto = GroupImpactAction;
export type ImpactViewDto = ImpactView;

export type PeriodTypeDto = PeriodType;
export type ListStatusDto = ListStatus;
export type PurchaseStateDto = PurchaseState;
export type FoodInputDto = FoodInput;
export type CreateListRequestDto = CreateListInput;
export type EditListRequestDto = EditListInput;
export type HideListRequestDto = HideListInput;
export type AddItemRequestDto = AddItemInput;
export type EditItemRequestDto = EditItemInput;
export type HideItemRequestDto = HideItemInput;
export type PreviewScopeChangeRequestDto = PreviewScopeChangeInput;
export type ChangeScopeRequestDto = ChangeScopeInput;
export type AssignItemRequestDto = AssignItemInput;
export type PurchaseCommandDto = PurchaseCommand;
export type ListSummaryDto = ListSummary;
export type ShoppingItemViewDto = ItemView;
export type ShoppingListViewDto = ShoppingListView;
export type ListWriteResultDto = ListWriteResult;
export type HiddenResultDto = HiddenResult;
export type ItemWriteResultDto = ItemWriteResult;
export type DetachItemPreviewDto = DetachItemPreview;
export type ScopeChangePreviewDto = ScopeChangePreview;
export type ScopeWriteResultDto = ScopeWriteResult;

export type ChangeTypeDto = ChangeType;
export type LotStateDto = LotState;
export type ChangeReceiptLineDto = ChangeReceiptLine;
export type ChangeReceiptDto = ChangeReceipt;

export interface IdempotentResponseDto<T> {
  readonly data: T;
  readonly status: number;
  readonly replayed: boolean;
}

export type LotViewDto = LotView;
export type LotDetailViewDto = LotDetailView;
export type StorageGuideDto = StorageGuide;
export type ManualLotCommandDto = ManualLotCommand;
export type EditLotCommandDto = EditLotCommand;
export type UseNeedItemDto = UseNeedItem;
export type UseNeedCommandDto = UseNeedCommand;
export type LotAllocationDto = LotAllocation;
export type UseShortageDto = UseShortage;
export type UseProposalDto = UseProposal;
export type UseCommandDto = UseCommand;
export type DiscardReasonDto = DiscardReason;
export type DiscardCommandDto = DiscardCommand;
export type CorrectionCommandDto = CorrectionCommand;

export type NotificationTypeDto = NotificationType;
export type NotificationTargetKindDto = NotificationTargetKind;
export type NotificationTargetDto = NotificationTarget;
export type InboxEntryDto = InboxEntry;
export type ReadResultDto = ReadResult;

export type RecipeStatusDto = RecipeStatus;
export type RecipeSourceKindDto = RecipeSourceKind;
export type IngredientAvailabilityDto = IngredientAvailability;
export type InventoryCheckStatusDto = InventoryCheckStatus;
export type IngredientCheckDto = IngredientCheck;
export type RecipeSummaryDto = RecipeSummary;
export type RecipeSearchViewDto = RecipeSearchView;
export type RecipeViewDto = RecipeView;

export type AiSuggestionSourceKindDto = AiSuggestionSourceKind;
export type SuggestionResultCodeDto = SuggestionResultCode;
export type AdditionalRuleInputDto = AdditionalRuleInput;
export type SuggestCommandDto = SuggestCommand;
export type SuggestedCandidateViewDto = SuggestedCandidateView;
export type SuggestionViewDto = SuggestionView;
export type SaveCandidateCommandDto = SaveCandidateCommand;
export type SavedRecipeDto = SavedRecipe;
export type CollectionKindDto = CollectionKind;
export type CollectionItemDto = CollectionItem;
export type SetFavoriteCommandDto = SetFavoriteCommand;
export type SetPopularCommandDto = SetPopularCommand;
export type FlagViewDto = FlagView;

export type PlanStatusDto = PlanStatus;
export type MealTypeDto = MealType;
export type MealDishWriteDto = MealDishWriteInput;
export type MealSlotWriteDto = MealSlotWriteInput;
export type MealPlanCreateCommandDto = CreateMealPlanCommand;
export type MealPlanReplaceCommandDto = ReplaceMealPlanCommand;
export type MealDishViewDto = MealDishView;
export type MealSlotViewDto = MealSlotView;
export type MealPlanSummaryDto = MealPlanSummary;
export type MealPlanViewDto = MealPlanView;
export type ShortageLineDto = ShortageLine;
export type RequirementsViewDto = RequirementsView;
export type TargetSelectionDto = TargetSelection;
export type ShortageChangeDto = ShortageChange;
export type ShortagePreviewSnapshotDto = ShortageSnapshot;
export type ShortagePreviewDto = ShortagePreview;
export type ConfirmMissingGenerationCommandDto = ConfirmMissingGenerationCommand;
export type GenerationReceiptDto = GenerationReceipt;

export type ReportTypeDto = ReportType;
export type ReportBucketDto = ReportBucket;
export type OtherMovementTypeDto = OtherMovementType;
export type ReportBucketRowDto = ReportBucketRow;
export type OtherMovementRowDto = OtherMovementRow;
export type OverdueRowDto = OverdueRow;
export type ReportViewDto = ReportView;

export type CatalogTypeSlugDto = CatalogTypeSlug;
export type CatalogRefTypeDto = CatalogRefType;
export type CatalogStatusDto = CatalogStatus;
export type DietaryRuleKindDto = DietaryRuleKind;
export type FoodRuleAssessmentDto = FoodRuleAssessment;
export type FoodRuleAssessmentInputDto = FoodRuleAssessmentInput;
export type FoodRuleAssessmentViewDto = FoodRuleAssessmentView;
export type CatalogRecordBaseDto = CatalogRecordBase;
export type CatalogCategoryDetailDto = CatalogCategoryDetail;
export type CatalogFoodDetailDto = CatalogFoodDetail;
export type CatalogUnitDetailDto = CatalogUnitDetail;
export type CatalogConversionDetailDto = CatalogConversionDetail;
export type CatalogDietaryRuleDetailDto = CatalogDietaryRuleDetail;
export type CatalogRecordDetailDto = CatalogRecordDetail;
export type CatalogCreateInputDto = CatalogCreateInput;
export type CatalogUpdateInputDto = CatalogUpdateInput;
export type CatalogPreviewInputDto = (
  | CategoryWriteInput
  | FoodWriteInput
  | UnitWriteInput
  | ConversionCreateInput
  | Omit<ConversionUpdateInput, 'expectedVersion'>
  | DietaryRuleWriteInput
) & {
  readonly targetId?: string | null;
  readonly expectedVersion?: number | null;
};
export type CatalogPreviewResultDto = CatalogPreviewResult;
export type CatalogDeactivateInputDto = CatalogDeactivateInput;

export type RecipeLibrarySummaryDto = RecipeLibrarySummary;
export type RecipeLibraryRevisionItemDto = RecipeLibraryRevisionItem;
export type RecipeVersionViewDto = RecipeVersionView;
export type RecipeLibraryDetailDto = RecipeLibraryDetail;
export type RecipeDraftCommandDto = RecipeDraftCommand;
export type RecipeLibraryPreviewCommandDto = RecipeLibraryPreviewCommand;
export type RecipeLibraryPublishRevisionCommandDto = RecipeLibraryPublishRevisionCommand;
export type RecipeLibraryPreviewResultDto = RecipeLibraryPreviewResult;
export type RecipeLibraryDeactivateInputDto = RecipeLibraryDeactivateInput;

export type ModerationCaseStatusDto = ModerationCaseStatus;
export type ModerationDecisionTypeDto = ModerationDecisionType;
export type ModerationStandardTypeDto = ModerationStandardType;
export type ModerationTargetTypeDto = ModerationTargetType;
export type ModerationCaseViewDto = ModerationCaseView;
export type ModerationSuggestionDto = ModerationSuggestion;
export type ModerationCaseDetailDto = ModerationCaseDetail;
export type ModerationDecisionCommandDto = ModerationDecisionCommand;

export type AlertSeverityDto = AlertSeverity;
export type AlertStatusDto = AlertStatus;
export type MetricStatusDto = MetricStatus;
export type MetricViewDto = MetricView;
export type AiStatsDto = AiStats;
export type RunSummaryDto = RunSummary;
export type RunStatsDto = RunStats;
export type AlertSummaryDto = AlertSummary;
export type AlertActionViewDto = AlertActionView;
export type AlertDetailDto = AlertDetail;
export type MonitoringSnapshotDto = MonitoringSnapshot;
export type AlertActionCommandDto = AlertActionCommand;

export function generateIdempotencyKey(prefix = 'cmd'): string {
  const g = globalThis as { crypto?: { randomUUID?: () => string } };
  if (typeof g.crypto?.randomUUID === 'function') {
    return `${prefix}-${g.crypto.randomUUID()}`;
  }
  const rand = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
  return `${prefix}-${rand}`;
}

export interface ApiClientHooks {
  readonly onUnauthenticated?: () => void;
  readonly onAccessRejected?: (status: 403 | 404, path: string, error: ApiHttpError) => void;
}

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

function parseRetryAfter(headerValue: string | null): number | undefined {
  if (!headerValue) {
    return undefined;
  }
  const seconds = Number(headerValue.trim());
  if (Number.isFinite(seconds) && seconds > 0) {
    return Math.ceil(seconds);
  }
  return undefined;
}

export const DEFAULT_API_TIMEOUT_MS = 20_000;

export class ApiClient {
  #csrfToken: string | null = null;
  private readonly fetchImpl: FetchLike;
  private readonly defaultTimeoutMs: number;
  private hooks: ApiClientHooks;

  constructor(
    options: {
      readonly fetchImpl?: FetchLike;
      readonly hooks?: ApiClientHooks;
      readonly timeoutMs?: number;
    } = {}
  ) {
    this.fetchImpl = options.fetchImpl ?? ((input, init) => fetch(input, init));
    this.defaultTimeoutMs =
      options.timeoutMs !== undefined && Number.isFinite(options.timeoutMs) && options.timeoutMs >= 0
        ? options.timeoutMs
        : DEFAULT_API_TIMEOUT_MS;
    this.hooks = options.hooks ?? {};
  }

  setHooks(hooks: ApiClientHooks): void {
    this.hooks = hooks;
  }

  setCsrfToken(token: string | null): void {
    this.#csrfToken = token;
  }

  hasCsrfToken(): boolean {
    return this.#csrfToken !== null && this.#csrfToken.length > 0;
  }

  clearSecurityState(): void {
    this.#csrfToken = null;
  }

  private async requestWithMeta<T>(
    method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
    path: string,
    options: {
      readonly body?: unknown;
      readonly skipGlobalAuthHooks?: boolean;
      readonly idempotencyKey?: string;
      readonly timeoutMs?: number;
    } = {}
  ): Promise<IdempotentResponseDto<T>> {
    const headers: Record<string, string> = {
      Accept: 'application/json'
    };

    const isMutating = method !== 'GET';
    if (isMutating && this.#csrfToken) {
      headers['X-CSRF-Token'] = this.#csrfToken;
    }
    if (options.idempotencyKey !== undefined) {
      headers['Idempotency-Key'] = options.idempotencyKey;
    }

    let encodedBody: string | undefined;
    if (options.body !== undefined) {
      headers['Content-Type'] = 'application/json';
      encodedBody = JSON.stringify(options.body);
    }

    const effectiveTimeoutMs = options.timeoutMs ?? this.defaultTimeoutMs;
    const signal =
      effectiveTimeoutMs > 0 &&
      typeof AbortSignal !== 'undefined' &&
      typeof AbortSignal.timeout === 'function'
        ? AbortSignal.timeout(effectiveTimeoutMs)
        : undefined;

    let response: Response;
    try {
      response = await this.fetchImpl(`/api/v1${path}`, {
        method,
        credentials: 'same-origin',
        headers,
        body: encodedBody,
        ...(signal ? { signal } : {})
      });
    } catch (error) {
      if (
        error instanceof Error &&
        (error.name === 'TimeoutError' || error.name === 'AbortError')
      ) {
        throw new ApiNetworkError('Hết thời gian chờ phản hồi từ máy chủ.', error);
      }
      throw new ApiNetworkError('Không kết nối được với máy chủ.', error);
    }

    if (response.status === 204) {
      return {
        data: undefined as T,
        status: 204,
        replayed: false
      };
    }

    let parsedJson: unknown = null;
    const contentType = response.headers.get('content-type') ?? '';
    if (contentType.includes('application/json')) {
      try {
        parsedJson = await response.json();
      } catch {
        parsedJson = null;
      }
    }

    if (!response.ok) {
      const retryAfterSec = parseRetryAfter(response.headers.get('retry-after'));
      const payload: ClientErrorPayload =
        typeof parsedJson === 'object' && parsedJson !== null
          ? {
              code:
                typeof (parsedJson as Record<string, unknown>).code === 'string'
                  ? ((parsedJson as Record<string, unknown>).code as string)
                  : `HTTP_${response.status}`,
              message:
                typeof (parsedJson as Record<string, unknown>).message === 'string'
                  ? ((parsedJson as Record<string, unknown>).message as string)
                  : 'Yêu cầu không thành công.',
              fieldErrors: Array.isArray((parsedJson as Record<string, unknown>).fieldErrors)
                ? ((parsedJson as Record<string, unknown>).fieldErrors as ClientFieldError[])
                : undefined,
              correlationId:
                typeof (parsedJson as Record<string, unknown>).correlationId === 'string'
                  ? ((parsedJson as Record<string, unknown>).correlationId as string)
                  : undefined
            }
          : {
              code: `HTTP_${response.status}`,
              message: 'Yêu cầu không thành công.'
            };

      const err = new ApiHttpError(response.status, payload, retryAfterSec);

      if (!options.skipGlobalAuthHooks) {
        if (response.status === 401) {
          this.clearSecurityState();
          this.hooks.onUnauthenticated?.();
        } else if (response.status === 403 || response.status === 404) {
          this.hooks.onAccessRejected?.(response.status, path, err);
        }
      }

      throw err;
    }

    const replayedHeader = response.headers.get('idempotency-replayed');
    return {
      data: parsedJson as T,
      status: response.status,
      replayed: replayedHeader?.toLowerCase() === 'true'
    };
  }

  private async request<T>(
    method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
    path: string,
    options: {
      readonly body?: unknown;
      readonly skipGlobalAuthHooks?: boolean;
      readonly idempotencyKey?: string;
      readonly timeoutMs?: number;
    } = {}
  ): Promise<T> {
    const res = await this.requestWithMeta<T>(method, path, options);
    return res.data;
  }

  /** A01: POST /api/v1/auth/register */
  register(input: RegisterRequestDto): Promise<RegisterResponseDto> {
    return this.request<RegisterResponseDto>('POST', '/auth/register', {
      body: input,
      skipGlobalAuthHooks: true
    });
  }

  /** A02: POST /api/v1/auth/login */
  async login(input: LoginRequestDto): Promise<SessionViewDto> {
    const session = await this.request<SessionViewDto>('POST', '/auth/login', {
      body: input,
      skipGlobalAuthHooks: true
    });
    this.#csrfToken = session.csrfToken;
    return session;
  }

  /** A03: POST /api/v1/auth/logout (strictly no body payload per controller contract) */
  async logout(): Promise<void> {
    await this.request<void>('POST', '/auth/logout', {
      skipGlobalAuthHooks: true
    });
    this.clearSecurityState();
  }

  /** A04: GET /api/v1/auth/session */
  async getSession(options: { readonly skipGlobalAuthHooks?: boolean } = {}): Promise<SessionViewDto> {
    const session = await this.request<SessionViewDto>('GET', '/auth/session', {
      skipGlobalAuthHooks: options.skipGlobalAuthHooks
    });
    this.#csrfToken = session.csrfToken;
    return session;
  }

  /** A05: GET /api/v1/me/profile */
  getProfile(): Promise<ProfileViewDto> {
    return this.request<ProfileViewDto>('GET', '/me/profile');
  }

  /** A06: PUT /api/v1/me/profile */
  updateProfile(input: ProfileWriteRequestDto): Promise<ProfileViewDto> {
    return this.request<ProfileViewDto>('PUT', '/me/profile', { body: input });
  }

  /** A07: GET /api/v1/me/scopes */
  listScopes(options: { readonly skipGlobalAuthHooks?: boolean } = {}): Promise<ScopeSelectionDto> {
    return this.request<ScopeSelectionDto>('GET', '/me/scopes', options);
  }

  /** A08: PUT /api/v1/me/current-scope */
  switchScope(
    input: SwitchScopeRequestDto,
    options: { readonly skipGlobalAuthHooks?: boolean } = {}
  ): Promise<ScopeSelectionDto> {
    return this.request<ScopeSelectionDto>('PUT', '/me/current-scope', {
      body: input,
      skipGlobalAuthHooks: options.skipGlobalAuthHooks
    });
  }

  /** A26: GET /api/v1/me/profile/grants */
  listProfileGrants(): Promise<ProfileGrantsListDto> {
    return this.request<ProfileGrantsListDto>('GET', '/me/profile/grants');
  }

  /** A27: PUT /api/v1/me/profile/grants/:groupId */
  setProfileGrant(
    groupId: string,
    input: SetProfileGrantRequestDto
  ): Promise<GrantViewDto> {
    return this.request<GrantViewDto>(
      'PUT',
      `/me/profile/grants/${encodeURIComponent(groupId)}`,
      { body: input }
    );
  }

  /** K01: GET /api/v1/catalog/options [BT-R03] */
  lookupActiveOptions(query: {
    readonly kind: CatalogOptionKindDto;
    readonly q?: string;
    readonly foodId?: string;
    readonly categoryId?: string;
    /** Chỉ cho kind=CONVERSION: kèm đơn vị tự tạo của nhóm này. */
    readonly scopeId?: string;
    readonly page?: number;
    readonly pageSize?: number;
  }): Promise<PageDto<CatalogOptionDto>> {
    const params = new URLSearchParams();
    params.set('kind', query.kind);
    if (query.q !== undefined && query.q.trim() !== '') {
      params.set('q', query.q.trim());
    }
    if (query.foodId) {
      params.set('foodId', query.foodId);
    }
    if (query.categoryId) {
      params.set('categoryId', query.categoryId);
    }
    if (query.scopeId) {
      params.set('scopeId', query.scopeId);
    }
    if (query.page !== undefined) {
      params.set('page', String(query.page));
    }
    if (query.pageSize !== undefined) {
      params.set('pageSize', String(query.pageSize));
    }
    return this.request<PageDto<CatalogOptionDto>>(
      'GET',
      `/catalog/options?${params.toString()}`
    );
  }

  /** POST /api/v1/scopes/:scopeId/units: tạo đơn vị của nhà mình; tên đã có thì nhận lại đơn vị đó. */
  createUnit(scopeId: string, name: string): Promise<CatalogOptionDto> {
    return this.request<CatalogOptionDto>('POST', `/scopes/${encodeURIComponent(scopeId)}/units`, { body: { name } });
  }

  /** DELETE /api/v1/scopes/:scopeId/units/:unitId */
  deleteUnit(scopeId: string, unitId: string): Promise<void> {
    return this.request<void>('DELETE', `/scopes/${encodeURIComponent(scopeId)}/units/${encodeURIComponent(unitId)}`);
  }

  /** A09: POST /api/v1/groups */
  createGroup(input: CreateGroupRequestDto): Promise<GroupViewDto> {
    return this.request<GroupViewDto>('POST', '/groups', { body: input });
  }

  /** A10: GET /api/v1/scopes/:scopeId/group */
  getGroup(scopeId: string): Promise<GroupViewDto> {
    return this.request<GroupViewDto>(
      'GET',
      `/scopes/${encodeURIComponent(scopeId)}/group`
    );
  }

  /** A11: GET /api/v1/scopes/:scopeId/group/members */
  listGroupMembers(
    scopeId: string,
    query: { readonly page?: number; readonly pageSize?: number } = {}
  ): Promise<PageDto<MemberViewDto>> {
    const params = new URLSearchParams();
    if (query.page !== undefined) {
      params.set('page', String(query.page));
    }
    if (query.pageSize !== undefined) {
      params.set('pageSize', String(query.pageSize));
    }
    const qs = params.toString();
    return this.request<PageDto<MemberViewDto>>(
      'GET',
      `/scopes/${encodeURIComponent(scopeId)}/group/members${qs ? `?${qs}` : ''}`
    );
  }

  /** A12: POST /api/v1/scopes/:scopeId/group/invitations */
  inviteMember(
    scopeId: string,
    input: InviteMemberRequestDto
  ): Promise<InviteMemberResponseDto> {
    return this.request<InviteMemberResponseDto>(
      'POST',
      `/scopes/${encodeURIComponent(scopeId)}/group/invitations`,
      { body: input }
    );
  }

  /** A13: GET /api/v1/me/invitations */
  listMyInvitations(
    query: {
      readonly status?: InvitationStatusDto;
      readonly page?: number;
      readonly pageSize?: number;
    } = {}
  ): Promise<PageDto<InvitationViewDto>> {
    const params = new URLSearchParams();
    if (query.status) {
      params.set('status', query.status);
    }
    if (query.page !== undefined) {
      params.set('page', String(query.page));
    }
    if (query.pageSize !== undefined) {
      params.set('pageSize', String(query.pageSize));
    }
    const qs = params.toString();
    return this.request<PageDto<InvitationViewDto>>(
      'GET',
      `/me/invitations${qs ? `?${qs}` : ''}`
    );
  }

  /** A28: GET /api/v1/scopes/:scopeId/group/invitations */
  listGroupInvitations(
    scopeId: string,
    query: {
      readonly status?: InvitationStatusDto;
      readonly page?: number;
      readonly pageSize?: number;
    } = {}
  ): Promise<PageDto<InvitationViewDto>> {
    const params = new URLSearchParams();
    if (query.status) {
      params.set('status', query.status);
    }
    if (query.page !== undefined) {
      params.set('page', String(query.page));
    }
    if (query.pageSize !== undefined) {
      params.set('pageSize', String(query.pageSize));
    }
    const qs = params.toString();
    return this.request<PageDto<InvitationViewDto>>(
      'GET',
      `/scopes/${encodeURIComponent(scopeId)}/group/invitations${qs ? `?${qs}` : ''}`
    );
  }

  /** A14: POST /api/v1/invitations/:invitationId/response */
  respondInvitation(
    invitationId: string,
    input: RespondInvitationRequestDto
  ): Promise<InvitationViewDto> {
    return this.request<InvitationViewDto>(
      'POST',
      `/invitations/${encodeURIComponent(invitationId)}/response`,
      { body: input }
    );
  }

  /** A15: DELETE /api/v1/scopes/:scopeId/group/invitations/:invitationId?expectedVersion=... */
  cancelInvitation(
    scopeId: string,
    invitationId: string,
    expectedVersion: number
  ): Promise<InvitationViewDto> {
    const params = new URLSearchParams({ expectedVersion: String(expectedVersion) });
    return this.request<InvitationViewDto>(
      'DELETE',
      `/scopes/${encodeURIComponent(scopeId)}/group/invitations/${encodeURIComponent(invitationId)}?${params.toString()}`
    );
  }

  /** A16: DELETE /api/v1/scopes/:scopeId/group/members/:accountId?expectedVersion=... */
  removeGroupMember(
    scopeId: string,
    accountId: string,
    expectedVersion: number
  ): Promise<GroupResultDto> {
    const params = new URLSearchParams({ expectedVersion: String(expectedVersion) });
    return this.request<GroupResultDto>(
      'DELETE',
      `/scopes/${encodeURIComponent(scopeId)}/group/members/${encodeURIComponent(accountId)}?${params.toString()}`
    );
  }

  /** A17: POST /api/v1/scopes/:scopeId/group/leave */
  leaveGroup(scopeId: string, input: LeaveGroupRequestDto): Promise<GroupResultDto> {
    return this.request<GroupResultDto>(
      'POST',
      `/scopes/${encodeURIComponent(scopeId)}/group/leave`,
      { body: input }
    );
  }

  /** A18: POST /api/v1/scopes/:scopeId/group/transfer-leader */
  transferGroupLeader(
    scopeId: string,
    input: TransferLeaderRequestDto
  ): Promise<GroupResultDto> {
    return this.request<GroupResultDto>(
      'POST',
      `/scopes/${encodeURIComponent(scopeId)}/group/transfer-leader`,
      { body: input }
    );
  }

  /** A19: GET /api/v1/admin/accounts */
  listAdminAccounts(
    query: {
      readonly q?: string;
      readonly status?: AccountStatusDto;
      readonly page?: number;
      readonly pageSize?: number;
    } = {}
  ): Promise<PageDto<AdminAccountViewDto>> {
    const params = new URLSearchParams();
    if (query.q !== undefined && query.q.trim() !== '') {
      params.set('q', query.q.trim());
    }
    if (query.status) {
      params.set('status', query.status);
    }
    if (query.page !== undefined) {
      params.set('page', String(query.page));
    }
    if (query.pageSize !== undefined) {
      params.set('pageSize', String(query.pageSize));
    }
    const qs = params.toString();
    return this.request<PageDto<AdminAccountViewDto>>(
      'GET',
      `/admin/accounts${qs ? `?${qs}` : ''}`
    );
  }

  /** A20: GET /api/v1/admin/accounts/:accountId */
  getAdminAccount(accountId: string): Promise<AdminAccountDetailViewDto> {
    return this.request<AdminAccountDetailViewDto>(
      'GET',
      `/admin/accounts/${encodeURIComponent(accountId)}`
    );
  }

  /** A21: POST /api/v1/admin/accounts */
  createAdminAccount(input: AdminCreateAccountRequestDto): Promise<AdminAccountViewDto> {
    return this.request<AdminAccountViewDto>('POST', '/admin/accounts', { body: input });
  }

  /** A22: PATCH /api/v1/admin/accounts/:accountId */
  updateAdminAccount(
    accountId: string,
    input: AdminUpdateAccountRequestDto
  ): Promise<AdminAccountViewDto> {
    return this.request<AdminAccountViewDto>(
      'PATCH',
      `/admin/accounts/${encodeURIComponent(accountId)}`,
      { body: input }
    );
  }

  /** A23: POST /api/v1/admin/accounts/:accountId/lock */
  lockAdminAccount(
    accountId: string,
    input: LockAccountRequestDto
  ): Promise<AccountStateResultDto> {
    return this.request<AccountStateResultDto>(
      'POST',
      `/admin/accounts/${encodeURIComponent(accountId)}/lock`,
      { body: input }
    );
  }

  /** A24: POST /api/v1/admin/accounts/:accountId/unlock */
  unlockAdminAccount(
    accountId: string,
    input: UnlockAccountRequestDto
  ): Promise<AccountStateResultDto> {
    return this.request<AccountStateResultDto>(
      'POST',
      `/admin/accounts/${encodeURIComponent(accountId)}/unlock`,
      { body: input }
    );
  }

  /** A29 [BT-R03]: GET /api/v1/admin/accounts/:accountId/deactivation-preview */
  previewAdminAccountDeactivation(accountId: string): Promise<ImpactViewDto> {
    return this.request<ImpactViewDto>(
      'GET',
      `/admin/accounts/${encodeURIComponent(accountId)}/deactivation-preview`
    );
  }

  /** A25: POST /api/v1/admin/accounts/:accountId/deactivate */
  deactivateAdminAccount(
    accountId: string,
    input: DeactivateAccountRequestDto
  ): Promise<AccountStateResultDto> {
    return this.request<AccountStateResultDto>(
      'POST',
      `/admin/accounts/${encodeURIComponent(accountId)}/deactivate`,
      { body: input }
    );
  }

  // ---- Phase 3: Shopping Lists (S00–S11) & Inventory (I01–I11) ----

  /** S01: GET /api/v1/scopes/:scopeId/shopping-lists */
  listShoppingLists(
    scopeId: string,
    query: {
      readonly periodType?: PeriodTypeDto;
      readonly status?: ListStatusDto;
      readonly fromDate?: string;
      readonly toDate?: string;
      readonly page?: number;
      readonly pageSize?: number;
    } = {}
  ): Promise<PageDto<ListSummaryDto>> {
    const params = new URLSearchParams();
    if (query.periodType) {
      params.set('periodType', query.periodType);
    }
    if (query.status) {
      params.set('status', query.status);
    }
    if (query.fromDate) {
      params.set('fromDate', query.fromDate);
    }
    if (query.toDate) {
      params.set('toDate', query.toDate);
    }
    if (query.page !== undefined) {
      params.set('page', String(query.page));
    }
    if (query.pageSize !== undefined) {
      params.set('pageSize', String(query.pageSize));
    }
    const qs = params.toString();
    return this.request<PageDto<ListSummaryDto>>(
      'GET',
      `/scopes/${encodeURIComponent(scopeId)}/shopping-lists${qs ? `?${qs}` : ''}`
    );
  }

  /** S02: GET /api/v1/scopes/:scopeId/shopping-lists/:listId */
  getShoppingList(
    scopeId: string,
    listId: string,
    query: {
      readonly categoryId?: string;
      readonly assignedTo?: string;
      readonly purchaseState?: PurchaseStateDto;
    } = {},
    options: { readonly skipGlobalAuthHooks?: boolean } = {}
  ): Promise<ShoppingListViewDto> {
    const params = new URLSearchParams();
    if (query.categoryId) {
      params.set('categoryId', query.categoryId);
    }
    if (query.assignedTo) {
      params.set('assignedTo', query.assignedTo);
    }
    if (query.purchaseState) {
      params.set('purchaseState', query.purchaseState);
    }
    const qs = params.toString();
    return this.request<ShoppingListViewDto>(
      'GET',
      `/scopes/${encodeURIComponent(scopeId)}/shopping-lists/${encodeURIComponent(listId)}${qs ? `?${qs}` : ''}`,
      options
    );
  }

  /** S03: POST /api/v1/scopes/:scopeId/shopping-lists */
  createShoppingList(
    scopeId: string,
    input: CreateListRequestDto
  ): Promise<ListWriteResultDto> {
    return this.request<ListWriteResultDto>(
      'POST',
      `/scopes/${encodeURIComponent(scopeId)}/shopping-lists`,
      { body: input }
    );
  }

  /** S04: PATCH /api/v1/scopes/:scopeId/shopping-lists/:listId */
  updateShoppingList(
    scopeId: string,
    listId: string,
    input: EditListRequestDto
  ): Promise<ListWriteResultDto> {
    return this.request<ListWriteResultDto>(
      'PATCH',
      `/scopes/${encodeURIComponent(scopeId)}/shopping-lists/${encodeURIComponent(listId)}`,
      { body: input }
    );
  }

  /** S05: POST /api/v1/scopes/:scopeId/shopping-lists/:listId/hide */
  hideShoppingList(
    scopeId: string,
    listId: string,
    input: HideListRequestDto
  ): Promise<HiddenResultDto> {
    return this.request<HiddenResultDto>(
      'POST',
      `/scopes/${encodeURIComponent(scopeId)}/shopping-lists/${encodeURIComponent(listId)}/hide`,
      { body: input }
    );
  }

  /** S06: POST /api/v1/scopes/:scopeId/shopping-lists/:listId/items */
  addShoppingItem(
    scopeId: string,
    listId: string,
    input: AddItemRequestDto
  ): Promise<ItemWriteResultDto> {
    return this.request<ItemWriteResultDto>(
      'POST',
      `/scopes/${encodeURIComponent(scopeId)}/shopping-lists/${encodeURIComponent(listId)}/items`,
      { body: input }
    );
  }

  /** S07: PATCH /api/v1/scopes/:scopeId/shopping-lists/:listId/items/:itemId */
  updateShoppingItem(
    scopeId: string,
    listId: string,
    itemId: string,
    input: EditItemRequestDto
  ): Promise<ItemWriteResultDto> {
    return this.request<ItemWriteResultDto>(
      'PATCH',
      `/scopes/${encodeURIComponent(scopeId)}/shopping-lists/${encodeURIComponent(listId)}/items/${encodeURIComponent(itemId)}`,
      { body: input }
    );
  }

  /** S08: POST /api/v1/scopes/:scopeId/shopping-lists/:listId/items/:itemId/hide */
  hideShoppingItem(
    scopeId: string,
    listId: string,
    itemId: string,
    input: HideItemRequestDto
  ): Promise<ItemWriteResultDto> {
    return this.request<ItemWriteResultDto>(
      'POST',
      `/scopes/${encodeURIComponent(scopeId)}/shopping-lists/${encodeURIComponent(listId)}/items/${encodeURIComponent(itemId)}/hide`,
      { body: input }
    );
  }

  /** S00 [BT-R03]: POST /api/v1/scopes/:scopeId/shopping-lists/:listId/scope-preview */
  previewShoppingListScopeChange(
    scopeId: string,
    listId: string,
    input: PreviewScopeChangeRequestDto
  ): Promise<ScopeChangePreviewDto> {
    return this.request<ScopeChangePreviewDto>(
      'POST',
      `/scopes/${encodeURIComponent(scopeId)}/shopping-lists/${encodeURIComponent(listId)}/scope-preview`,
      { body: input }
    );
  }

  /** S09: POST /api/v1/scopes/:scopeId/shopping-lists/:listId/scope */
  changeShoppingListScope(
    scopeId: string,
    listId: string,
    input: ChangeScopeRequestDto
  ): Promise<ScopeWriteResultDto> {
    return this.request<ScopeWriteResultDto>(
      'POST',
      `/scopes/${encodeURIComponent(scopeId)}/shopping-lists/${encodeURIComponent(listId)}/scope`,
      { body: input }
    );
  }

  /** S10: PUT /api/v1/scopes/:scopeId/shopping-lists/:listId/items/:itemId/assignee */
  assignShoppingItem(
    scopeId: string,
    listId: string,
    itemId: string,
    input: AssignItemRequestDto
  ): Promise<ItemWriteResultDto> {
    return this.request<ItemWriteResultDto>(
      'PUT',
      `/scopes/${encodeURIComponent(scopeId)}/shopping-lists/${encodeURIComponent(listId)}/items/${encodeURIComponent(itemId)}/assignee`,
      { body: input }
    );
  }

  /** S11: POST /api/v1/scopes/:scopeId/shopping-lists/:listId/purchases */
  confirmPurchase(
    scopeId: string,
    listId: string,
    input: PurchaseCommandDto,
    idempotencyKey: string
  ): Promise<IdempotentResponseDto<ChangeReceiptDto>> {
    return this.requestWithMeta<ChangeReceiptDto>(
      'POST',
      `/scopes/${encodeURIComponent(scopeId)}/shopping-lists/${encodeURIComponent(listId)}/purchases`,
      { body: input, idempotencyKey }
    );
  }

  /** I01: GET /api/v1/scopes/:scopeId/lots */
  listLots(
    scopeId: string,
    query: {
      readonly q?: string;
      readonly categoryId?: string;
      readonly location?: string;
      readonly state?: LotStateDto;
      readonly expiryFrom?: string;
      readonly expiryTo?: string;
      readonly page?: number;
      readonly pageSize?: number;
    } = {}
  ): Promise<PageDto<LotViewDto>> {
    const params = new URLSearchParams();
    if (query.q !== undefined && query.q.trim() !== '') {
      params.set('q', query.q.trim());
    }
    if (query.categoryId) {
      params.set('categoryId', query.categoryId);
    }
    if (query.location !== undefined && query.location.trim() !== '') {
      params.set('location', query.location.trim());
    }
    if (query.state) {
      params.set('state', query.state);
    }
    if (query.expiryFrom) {
      params.set('expiryFrom', query.expiryFrom);
    }
    if (query.expiryTo) {
      params.set('expiryTo', query.expiryTo);
    }
    if (query.page !== undefined) {
      params.set('page', String(query.page));
    }
    if (query.pageSize !== undefined) {
      params.set('pageSize', String(query.pageSize));
    }
    const qs = params.toString();
    return this.request<PageDto<LotViewDto>>(
      'GET',
      `/scopes/${encodeURIComponent(scopeId)}/lots${qs ? `?${qs}` : ''}`
    );
  }

  /** I02: GET /api/v1/scopes/:scopeId/lots/:lotId */
  getLot(
    scopeId: string,
    lotId: string,
    options: { readonly skipGlobalAuthHooks?: boolean } = {}
  ): Promise<LotDetailViewDto> {
    return this.request<LotDetailViewDto>(
      'GET',
      `/scopes/${encodeURIComponent(scopeId)}/lots/${encodeURIComponent(lotId)}`,
      options
    );
  }

  /** I03: GET /api/v1/scopes/:scopeId/lots/:lotId/storage-guide */
  getStorageGuide(scopeId: string, lotId: string): Promise<StorageGuideDto> {
    return this.request<StorageGuideDto>(
      'GET',
      `/scopes/${encodeURIComponent(scopeId)}/lots/${encodeURIComponent(lotId)}/storage-guide`
    );
  }

  /** I04: POST /api/v1/scopes/:scopeId/lots */
  addLot(
    scopeId: string,
    input: ManualLotCommandDto,
    idempotencyKey: string
  ): Promise<IdempotentResponseDto<ChangeReceiptDto>> {
    return this.requestWithMeta<ChangeReceiptDto>(
      'POST',
      `/scopes/${encodeURIComponent(scopeId)}/lots`,
      { body: input, idempotencyKey }
    );
  }

  /** I05: PATCH /api/v1/scopes/:scopeId/lots/:lotId */
  editLot(
    scopeId: string,
    lotId: string,
    input: EditLotCommandDto
  ): Promise<LotDetailViewDto> {
    return this.request<LotDetailViewDto>(
      'PATCH',
      `/scopes/${encodeURIComponent(scopeId)}/lots/${encodeURIComponent(lotId)}`,
      { body: input }
    );
  }

  /** I06: POST /api/v1/scopes/:scopeId/use-preview */
  previewUse(scopeId: string, input: UseNeedCommandDto): Promise<UseProposalDto> {
    return this.request<UseProposalDto>(
      'POST',
      `/scopes/${encodeURIComponent(scopeId)}/use-preview`,
      { body: input }
    );
  }

  /** I07: POST /api/v1/scopes/:scopeId/uses */
  confirmUse(
    scopeId: string,
    input: UseCommandDto,
    idempotencyKey: string
  ): Promise<IdempotentResponseDto<ChangeReceiptDto>> {
    return this.requestWithMeta<ChangeReceiptDto>(
      'POST',
      `/scopes/${encodeURIComponent(scopeId)}/uses`,
      { body: input, idempotencyKey }
    );
  }

  /** I08: POST /api/v1/scopes/:scopeId/discards */
  discardLots(
    scopeId: string,
    input: DiscardCommandDto,
    idempotencyKey: string
  ): Promise<IdempotentResponseDto<ChangeReceiptDto>> {
    return this.requestWithMeta<ChangeReceiptDto>(
      'POST',
      `/scopes/${encodeURIComponent(scopeId)}/discards`,
      { body: input, idempotencyKey }
    );
  }

  /** I09: POST /api/v1/scopes/:scopeId/corrections */
  correctLot(
    scopeId: string,
    input: CorrectionCommandDto,
    idempotencyKey: string
  ): Promise<IdempotentResponseDto<ChangeReceiptDto>> {
    return this.requestWithMeta<ChangeReceiptDto>(
      'POST',
      `/scopes/${encodeURIComponent(scopeId)}/corrections`,
      { body: input, idempotencyKey }
    );
  }

  /** I10: GET /api/v1/scopes/:scopeId/stock-changes/:changeId */
  getStockChange(scopeId: string, changeId: string): Promise<ChangeReceiptDto> {
    return this.request<ChangeReceiptDto>(
      'GET',
      `/scopes/${encodeURIComponent(scopeId)}/stock-changes/${encodeURIComponent(changeId)}`
    );
  }

  /** I11: GET /api/v1/scopes/:scopeId/lots/:lotId/changes */
  listLotChanges(
    scopeId: string,
    lotId: string,
    query: { readonly page?: number; readonly pageSize?: number } = {}
  ): Promise<PageDto<ChangeReceiptDto>> {
    const params = new URLSearchParams();
    if (query.page !== undefined) {
      params.set('page', String(query.page));
    }
    if (query.pageSize !== undefined) {
      params.set('pageSize', String(query.pageSize));
    }
    const qs = params.toString();
    return this.request<PageDto<ChangeReceiptDto>>(
      'GET',
      `/scopes/${encodeURIComponent(scopeId)}/lots/${encodeURIComponent(lotId)}/changes${qs ? `?${qs}` : ''}`
    );
  }

  /** P01: GET /api/v1/push/public-key (null = server has no VAPID keys, push off) */
  getPushPublicKey(): Promise<{ readonly publicKey: string | null }> {
    return this.request<{ readonly publicKey: string | null }>('GET', '/push/public-key');
  }

  /** P02: POST /api/v1/push/subscriptions (body = PushSubscription.toJSON()) */
  subscribePush(subscription: PushSubscriptionJSON): Promise<void> {
    return this.request<void>('POST', '/push/subscriptions', { body: subscription });
  }

  /** P03: POST /api/v1/push/subscriptions/remove */
  unsubscribePush(endpoint: string): Promise<void> {
    return this.request<void>('POST', '/push/subscriptions/remove', {
      body: { endpoint },
      skipGlobalAuthHooks: true
    });
  }

  /** N01: GET /api/v1/notifications */
  listInbox(
    query: {
      readonly type?: NotificationTypeDto;
      readonly unreadOnly?: boolean;
      readonly page?: number;
      readonly pageSize?: number;
    } = {},
    options: { readonly skipGlobalAuthHooks?: boolean } = {}
  ): Promise<PageDto<InboxEntryDto>> {
    const params = new URLSearchParams();
    if (query.type) {
      params.set('type', query.type);
    }
    if (query.unreadOnly !== undefined) {
      params.set('unreadOnly', query.unreadOnly ? 'true' : 'false');
    }
    if (query.page !== undefined) {
      params.set('page', String(query.page));
    }
    if (query.pageSize !== undefined) {
      params.set('pageSize', String(query.pageSize));
    }
    const qs = params.toString();
    return this.request<PageDto<InboxEntryDto>>(
      'GET',
      `/notifications${qs ? `?${qs}` : ''}`,
      options
    );
  }

  /** N02: PUT /api/v1/notifications/:notificationId/read */
  markNotificationRead(
    notificationId: string,
    options: { readonly skipGlobalAuthHooks?: boolean } = {}
  ): Promise<ReadResultDto> {
    return this.request<ReadResultDto>(
      'PUT',
      `/notifications/${encodeURIComponent(notificationId)}/read`,
      options
    );
  }

  /** N03: GET /api/v1/notifications/:notificationId/target */
  openNotification(
    notificationId: string,
    options: { readonly skipGlobalAuthHooks?: boolean } = {}
  ): Promise<NotificationTargetDto> {
    return this.request<NotificationTargetDto>(
      'GET',
      `/notifications/${encodeURIComponent(notificationId)}/target`,
      options
    );
  }

  /** R1: GET /api/v1/scopes/:scopeId/recipes */
  searchRecipes(
    scopeId: string,
    query: {
      readonly q?: string;
      readonly foodIds?: readonly string[];
      readonly useInventory?: boolean;
      readonly servings?: string;
      readonly cookDate?: string;
      readonly page?: number;
      readonly pageSize?: number;
    } = {},
    options: { readonly skipGlobalAuthHooks?: boolean } = {}
  ): Promise<RecipeSearchViewDto> {
    const params = new URLSearchParams();
    if (query.q !== undefined && query.q.trim() !== '') {
      params.set('q', query.q.trim());
    }
    if (query.foodIds && query.foodIds.length > 0) {
      params.set('foodIds', query.foodIds.join(','));
    }
    if (query.useInventory !== undefined) {
      params.set('useInventory', query.useInventory ? 'true' : 'false');
    }
    if (query.servings !== undefined && query.servings.trim() !== '') {
      params.set('servings', query.servings.trim());
    }
    if (query.cookDate !== undefined && query.cookDate.trim() !== '') {
      params.set('cookDate', query.cookDate.trim());
    }
    if (query.page !== undefined) {
      params.set('page', String(query.page));
    }
    if (query.pageSize !== undefined) {
      params.set('pageSize', String(query.pageSize));
    }
    const qs = params.toString();
    return this.request<RecipeSearchViewDto>(
      'GET',
      `/scopes/${encodeURIComponent(scopeId)}/recipes${qs ? `?${qs}` : ''}`,
      options
    );
  }

  /** R2: GET /api/v1/scopes/:scopeId/recipes/:recipeId */
  getRecipe(
    scopeId: string,
    recipeId: string,
    query: {
      readonly servings?: string;
      readonly cookDate?: string;
    } = {},
    options: { readonly skipGlobalAuthHooks?: boolean } = {}
  ): Promise<RecipeViewDto> {
    const params = new URLSearchParams();
    if (query.servings !== undefined && query.servings.trim() !== '') {
      params.set('servings', query.servings.trim());
    }
    if (query.cookDate !== undefined && query.cookDate.trim() !== '') {
      params.set('cookDate', query.cookDate.trim());
    }
    const qs = params.toString();
    return this.request<RecipeViewDto>(
      'GET',
      `/scopes/${encodeURIComponent(scopeId)}/recipes/${encodeURIComponent(recipeId)}${qs ? `?${qs}` : ''}`,
      options
    );
  }

  /** R3: POST /api/v1/scopes/:scopeId/recipes/suggestions */
  suggestRecipes(
    scopeId: string,
    input: SuggestCommandDto,
    options: { readonly skipGlobalAuthHooks?: boolean } = {}
  ): Promise<SuggestionViewDto> {
    return this.request<SuggestionViewDto>(
      'POST',
      `/scopes/${encodeURIComponent(scopeId)}/recipes/suggestions`,
      { ...options, body: input, timeoutMs: getAiSuggestTimeoutMs() }
    );
  }

  /** R4: POST /api/v1/scopes/:scopeId/recipes/saved-candidates */
  saveCandidate(
    scopeId: string,
    input: SaveCandidateCommandDto,
    options: { readonly skipGlobalAuthHooks?: boolean } = {}
  ): Promise<SavedRecipeDto> {
    return this.request<SavedRecipeDto>(
      'POST',
      `/scopes/${encodeURIComponent(scopeId)}/recipes/saved-candidates`,
      { ...options, body: input }
    );
  }

  /** R5: GET /api/v1/scopes/:scopeId/recipes/collection */
  listRecipeCollection(
    scopeId: string,
    query: {
      readonly kind: CollectionKindDto;
      readonly recipeId?: string;
      readonly page?: number;
      readonly pageSize?: number;
    },
    options: { readonly skipGlobalAuthHooks?: boolean } = {}
  ): Promise<PageDto<CollectionItemDto>> {
    const params = new URLSearchParams();
    params.set('kind', query.kind);
    if (query.recipeId) {
      params.set('recipeId', query.recipeId);
    }
    if (query.page !== undefined) {
      params.set('page', String(query.page));
    }
    if (query.pageSize !== undefined) {
      params.set('pageSize', String(query.pageSize));
    }
    return this.request<PageDto<CollectionItemDto>>(
      'GET',
      `/scopes/${encodeURIComponent(scopeId)}/recipes/collection?${params.toString()}`,
      options
    );
  }

  /** R6: PUT /api/v1/scopes/:scopeId/recipes/:recipeId/favorite */
  setRecipeFavorite(
    scopeId: string,
    recipeId: string,
    input: SetFavoriteCommandDto,
    options: { readonly skipGlobalAuthHooks?: boolean } = {}
  ): Promise<FlagViewDto> {
    return this.request<FlagViewDto>(
      'PUT',
      `/scopes/${encodeURIComponent(scopeId)}/recipes/${encodeURIComponent(recipeId)}/favorite`,
      { ...options, body: input }
    );
  }

  /** R7: PUT /api/v1/scopes/:scopeId/recipes/:recipeId/popular */
  setRecipePopular(
    scopeId: string,
    recipeId: string,
    input: SetPopularCommandDto,
    options: { readonly skipGlobalAuthHooks?: boolean } = {}
  ): Promise<FlagViewDto> {
    return this.request<FlagViewDto>(
      'PUT',
      `/scopes/${encodeURIComponent(scopeId)}/recipes/${encodeURIComponent(recipeId)}/popular`,
      { ...options, body: input }
    );
  }

  // ---- Phase 6: Meal Plans (D1–D6), Shortage Generation (E1–E2) & Food Reports (F1) ----

  /** D1: GET /api/v1/scopes/:scopeId/meal-plans */
  listMealPlans(
    scopeId: string,
    query: {
      readonly startDate?: string;
      readonly endDate?: string;
      readonly status?: PlanStatusDto;
      readonly page?: number;
      readonly pageSize?: number;
    } = {}
  ): Promise<PageDto<MealPlanSummaryDto>> {
    const params = new URLSearchParams();
    if (query.startDate) params.set('startDate', query.startDate);
    if (query.endDate) params.set('endDate', query.endDate);
    if (query.status) params.set('status', query.status);
    if (query.page !== undefined) params.set('page', String(query.page));
    if (query.pageSize !== undefined) params.set('pageSize', String(query.pageSize));
    const qs = params.toString();
    return this.request<PageDto<MealPlanSummaryDto>>(
      'GET',
      `/scopes/${encodeURIComponent(scopeId)}/meal-plans${qs ? `?${qs}` : ''}`
    );
  }

  /** D3: GET /api/v1/scopes/:scopeId/meal-plans/:planId */
  getMealPlan(scopeId: string, planId: string): Promise<MealPlanViewDto> {
    return this.request<MealPlanViewDto>(
      'GET',
      `/scopes/${encodeURIComponent(scopeId)}/meal-plans/${encodeURIComponent(planId)}`
    );
  }

  /** D2: POST /api/v1/scopes/:scopeId/meal-plans */
  createMealPlan(scopeId: string, input: MealPlanCreateCommandDto): Promise<MealPlanViewDto> {
    return this.request<MealPlanViewDto>(
      'POST',
      `/scopes/${encodeURIComponent(scopeId)}/meal-plans`,
      { body: input }
    );
  }

  /** D4: PUT /api/v1/scopes/:scopeId/meal-plans/:planId */
  replaceMealPlan(
    scopeId: string,
    planId: string,
    input: MealPlanReplaceCommandDto
  ): Promise<MealPlanViewDto> {
    return this.request<MealPlanViewDto>(
      'PUT',
      `/scopes/${encodeURIComponent(scopeId)}/meal-plans/${encodeURIComponent(planId)}`,
      { body: input }
    );
  }

  /** D5: DELETE /api/v1/scopes/:scopeId/meal-plans/:planId?expectedVersion=... */
  hideMealPlan(scopeId: string, planId: string, expectedVersion: number): Promise<void> {
    const params = new URLSearchParams({ expectedVersion: String(expectedVersion) });
    return this.request<void>(
      'DELETE',
      `/scopes/${encodeURIComponent(scopeId)}/meal-plans/${encodeURIComponent(planId)}?${params.toString()}`
    );
  }

  /** D6: GET /api/v1/scopes/:scopeId/meal-plans/:planId/requirements */
  getPlanRequirements(scopeId: string, planId: string): Promise<RequirementsViewDto> {
    return this.request<RequirementsViewDto>(
      'GET',
      `/scopes/${encodeURIComponent(scopeId)}/meal-plans/${encodeURIComponent(planId)}/requirements`
    );
  }

  /** E1: POST /api/v1/scopes/:scopeId/meal-plans/:planId/missing-preview */
  previewMissingGeneration(
    scopeId: string,
    planId: string,
    target: TargetSelectionDto
  ): Promise<ShortagePreviewDto> {
    return this.request<ShortagePreviewDto>(
      'POST',
      `/scopes/${encodeURIComponent(scopeId)}/meal-plans/${encodeURIComponent(planId)}/missing-preview`,
      { body: target }
    );
  }

  /** E2: POST /api/v1/scopes/:scopeId/meal-plans/:planId/missing-generations */
  confirmMissingGeneration(
    scopeId: string,
    planId: string,
    input: ConfirmMissingGenerationCommandDto,
    idempotencyKey: string
  ): Promise<GenerationReceiptDto> {
    return this.request<GenerationReceiptDto>(
      'POST',
      `/scopes/${encodeURIComponent(scopeId)}/meal-plans/${encodeURIComponent(planId)}/missing-generations`,
      {
        body: input,
        idempotencyKey
      }
    );
  }

  /** F1: GET /api/v1/scopes/:scopeId/reports/food */
  getFoodReport(
    scopeId: string,
    query: {
      readonly fromDate: string;
      readonly toDate: string;
      readonly categoryId?: string;
      readonly unitId?: string;
      readonly reportType?: ReportTypeDto;
      readonly bucket?: ReportBucketDto;
    }
  ): Promise<ReportViewDto> {
    const params = new URLSearchParams({
      fromDate: query.fromDate,
      toDate: query.toDate
    });
    if (query.categoryId) params.set('categoryId', query.categoryId);
    if (query.unitId) params.set('unitId', query.unitId);
    if (query.reportType) params.set('reportType', query.reportType);
    if (query.bucket) params.set('bucket', query.bucket);
    return this.request<ReportViewDto>(
      'GET',
      `/scopes/${encodeURIComponent(scopeId)}/reports/food?${params.toString()}`
    );
  }

  // ---- Phase 7: Admin Catalog (C01–C07), Recipe Library (C08–C14), Moderation (M01–M03), Monitoring (O01–O03) ----

  /** C01: GET /api/v1/admin/catalog/:type */
  listAdminCatalog(
    type: CatalogTypeSlugDto,
    query: {
      readonly q?: string;
      readonly status?: CatalogStatusDto;
      readonly categoryId?: string;
      readonly dimensionCode?: string;
      readonly page?: number;
      readonly pageSize?: number;
    } = {}
  ): Promise<PageDto<CatalogRecordDetailDto>> {
    const params = new URLSearchParams();
    if (query.q !== undefined && query.q.trim() !== '') params.set('q', query.q.trim());
    if (query.status) params.set('status', query.status);
    if (query.categoryId) params.set('categoryId', query.categoryId);
    if (query.dimensionCode) params.set('dimensionCode', query.dimensionCode);
    if (query.page !== undefined) params.set('page', String(query.page));
    if (query.pageSize !== undefined) params.set('pageSize', String(query.pageSize));
    const qs = params.toString();
    return this.request<PageDto<CatalogRecordDetailDto>>(
      'GET',
      `/admin/catalog/${encodeURIComponent(type)}${qs ? `?${qs}` : ''}`
    );
  }

  /** C02: GET /api/v1/admin/catalog/:type/:id */
  getAdminCatalogRecord(type: CatalogTypeSlugDto, id: string): Promise<CatalogRecordDetailDto> {
    return this.request<CatalogRecordDetailDto>(
      'GET',
      `/admin/catalog/${encodeURIComponent(type)}/${encodeURIComponent(id)}`
    );
  }

  /** C03: POST /api/v1/admin/catalog/:type/preview */
  previewAdminCatalogChange(
    type: CatalogTypeSlugDto,
    input: CatalogPreviewInputDto
  ): Promise<CatalogPreviewResultDto> {
    return this.request<CatalogPreviewResultDto>(
      'POST',
      `/admin/catalog/${encodeURIComponent(type)}/preview`,
      { body: input }
    );
  }

  /** C04: POST /api/v1/admin/catalog/:type */
  createAdminCatalogRecord(
    type: CatalogTypeSlugDto,
    input: CatalogCreateInputDto
  ): Promise<CatalogRecordDetailDto> {
    return this.request<CatalogRecordDetailDto>(
      'POST',
      `/admin/catalog/${encodeURIComponent(type)}`,
      { body: input }
    );
  }

  /** C05: PUT /api/v1/admin/catalog/:type/:id */
  updateAdminCatalogRecord(
    type: CatalogTypeSlugDto,
    id: string,
    input: CatalogUpdateInputDto
  ): Promise<CatalogRecordDetailDto> {
    return this.request<CatalogRecordDetailDto>(
      'PUT',
      `/admin/catalog/${encodeURIComponent(type)}/${encodeURIComponent(id)}`,
      { body: input }
    );
  }

  /** C06: POST /api/v1/admin/catalog/:type/:id/deactivate */
  deactivateAdminCatalogRecord(
    type: CatalogTypeSlugDto,
    id: string,
    input: CatalogDeactivateInputDto
  ): Promise<CatalogRecordDetailDto> {
    return this.request<CatalogRecordDetailDto>(
      'POST',
      `/admin/catalog/${encodeURIComponent(type)}/${encodeURIComponent(id)}/deactivate`,
      { body: input }
    );
  }

  /** C07: DELETE /api/v1/admin/catalog/:type/:id?expectedVersion=... */
  deleteAdminCatalogRecord(
    type: CatalogTypeSlugDto,
    id: string,
    expectedVersion: number
  ): Promise<void> {
    const params = new URLSearchParams({ expectedVersion: String(expectedVersion) });
    return this.request<void>(
      'DELETE',
      `/admin/catalog/${encodeURIComponent(type)}/${encodeURIComponent(id)}?${params.toString()}`
    );
  }

  /** C08: GET /api/v1/admin/recipes */
  listAdminRecipes(
    query: {
      readonly q?: string;
      readonly status?: RecipeStatusDto;
      readonly page?: number;
      readonly pageSize?: number;
    } = {}
  ): Promise<PageDto<RecipeLibrarySummaryDto>> {
    const params = new URLSearchParams();
    if (query.q !== undefined && query.q.trim() !== '') params.set('q', query.q.trim());
    if (query.status) params.set('status', query.status);
    if (query.page !== undefined) params.set('page', String(query.page));
    if (query.pageSize !== undefined) params.set('pageSize', String(query.pageSize));
    const qs = params.toString();
    return this.request<PageDto<RecipeLibrarySummaryDto>>(
      'GET',
      `/admin/recipes${qs ? `?${qs}` : ''}`
    );
  }

  /** C09: GET /api/v1/admin/recipes/:recipeId */
  getAdminRecipe(recipeId: string, revisionId?: string): Promise<RecipeLibraryDetailDto> {
    const params = new URLSearchParams();
    if (revisionId) params.set('revisionId', revisionId);
    const qs = params.toString();
    return this.request<RecipeLibraryDetailDto>(
      'GET',
      `/admin/recipes/${encodeURIComponent(recipeId)}${qs ? `?${qs}` : ''}`
    );
  }

  /** C10: POST /api/v1/admin/recipes/preview */
  previewAdminRecipe(input: RecipeLibraryPreviewCommandDto): Promise<RecipeLibraryPreviewResultDto> {
    return this.request<RecipeLibraryPreviewResultDto>('POST', '/admin/recipes/preview', {
      body: input
    });
  }

  /** C11: POST /api/v1/admin/recipes */
  publishAdminRecipe(input: RecipeDraftCommandDto): Promise<RecipeLibraryDetailDto> {
    return this.request<RecipeLibraryDetailDto>('POST', '/admin/recipes', { body: input });
  }

  /** C12: POST /api/v1/admin/recipes/:recipeId/revisions */
  publishAdminRecipeRevision(
    recipeId: string,
    input: RecipeLibraryPublishRevisionCommandDto
  ): Promise<RecipeLibraryDetailDto> {
    return this.request<RecipeLibraryDetailDto>(
      'POST',
      `/admin/recipes/${encodeURIComponent(recipeId)}/revisions`,
      { body: input }
    );
  }

  /** C13: POST /api/v1/admin/recipes/:recipeId/deactivate */
  deactivateAdminRecipe(
    recipeId: string,
    input: RecipeLibraryDeactivateInputDto
  ): Promise<RecipeLibrarySummaryDto> {
    return this.request<RecipeLibrarySummaryDto>(
      'POST',
      `/admin/recipes/${encodeURIComponent(recipeId)}/deactivate`,
      { body: input }
    );
  }

  /** C14: DELETE /api/v1/admin/recipes/:recipeId?expectedVersion=... */
  deleteAdminRecipe(recipeId: string, expectedVersion: number): Promise<void> {
    const params = new URLSearchParams({ expectedVersion: String(expectedVersion) });
    return this.request<void>(
      'DELETE',
      `/admin/recipes/${encodeURIComponent(recipeId)}?${params.toString()}`
    );
  }

  /** M01: GET /api/v1/admin/moderation-cases */
  listModerationCases(
    query: {
      readonly status?: ModerationCaseStatusDto;
      readonly targetType?: ModerationTargetTypeDto;
      readonly from?: string;
      readonly to?: string;
      readonly page?: number;
      readonly pageSize?: number;
    } = {}
  ): Promise<PageDto<ModerationCaseViewDto>> {
    const params = new URLSearchParams();
    if (query.status) params.set('status', query.status);
    if (query.targetType) params.set('targetType', query.targetType);
    if (query.from) params.set('from', query.from);
    if (query.to) params.set('to', query.to);
    if (query.page !== undefined) params.set('page', String(query.page));
    if (query.pageSize !== undefined) params.set('pageSize', String(query.pageSize));
    const qs = params.toString();
    return this.request<PageDto<ModerationCaseViewDto>>(
      'GET',
      `/admin/moderation-cases${qs ? `?${qs}` : ''}`
    );
  }

  /** M02: GET /api/v1/admin/moderation-cases/:caseId */
  getModerationCase(caseId: string): Promise<ModerationCaseDetailDto> {
    return this.request<ModerationCaseDetailDto>(
      'GET',
      `/admin/moderation-cases/${encodeURIComponent(caseId)}`
    );
  }

  /** M03: POST /api/v1/admin/moderation-cases/:caseId/decision */
  decideModerationCase(
    caseId: string,
    input: ModerationDecisionCommandDto
  ): Promise<ModerationCaseDetailDto> {
    return this.request<ModerationCaseDetailDto>(
      'POST',
      `/admin/moderation-cases/${encodeURIComponent(caseId)}/decision`,
      { body: input }
    );
  }

  /** O01: GET /api/v1/admin/monitoring/dashboard */
  getMonitoringDashboard(
    query: {
      readonly from?: string;
      readonly to?: string;
      readonly severity?: AlertSeverityDto;
      readonly subsystem?: string;
      readonly page?: number;
      readonly pageSize?: number;
    } = {}
  ): Promise<MonitoringSnapshotDto> {
    const params = new URLSearchParams();
    if (query.from) params.set('from', query.from);
    if (query.to) params.set('to', query.to);
    if (query.severity) params.set('severity', query.severity);
    if (query.subsystem !== undefined && query.subsystem.trim() !== '') {
      params.set('subsystem', query.subsystem.trim());
    }
    if (query.page !== undefined) params.set('page', String(query.page));
    if (query.pageSize !== undefined) params.set('pageSize', String(query.pageSize));
    const qs = params.toString();
    return this.request<MonitoringSnapshotDto>(
      'GET',
      `/admin/monitoring/dashboard${qs ? `?${qs}` : ''}`
    );
  }

  /** O02: GET /api/v1/admin/monitoring/alerts/:alertId */
  getMonitoringAlert(alertId: string): Promise<AlertDetailDto> {
    return this.request<AlertDetailDto>(
      'GET',
      `/admin/monitoring/alerts/${encodeURIComponent(alertId)}`
    );
  }

  /** O03: POST /api/v1/admin/monitoring/alerts/:alertId/actions */
  recordMonitoringAlertAction(
    alertId: string,
    input: AlertActionCommandDto
  ): Promise<AlertDetailDto> {
    return this.request<AlertDetailDto>(
      'POST',
      `/admin/monitoring/alerts/${encodeURIComponent(alertId)}/actions`,
      { body: input }
    );
  }
}
