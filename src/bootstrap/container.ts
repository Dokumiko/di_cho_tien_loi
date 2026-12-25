import type { Pool } from 'pg';
import type { IAccessGuard, IdentityRepository } from '../contracts/access.js';
import type { AuditPort } from '../contracts/audit.js';
import type { CatalogLookup } from '../contracts/catalog.js';
import type {
  CatalogUnitRepository,
  RecipeLibraryReadRepository
} from '../contracts/catalog-admin.js';
import type { Clock } from '../contracts/common.js';
import type { ContentFlagPort } from '../contracts/content-flag.js';
import type { GroupRepository, InvitationNotificationPort } from '../contracts/group.js';
import type {
  FoodInventoryRepository,
  InventoryReadRepository,
  PurchaseReceiverPort,
  ReminderWakePort
} from '../contracts/inventory.js';
import type { NotificationRepository } from '../contracts/inbox.js';
import type {
  MealPlanRepository,
  MissingGenerationRepository
} from '../contracts/meal.js';
import type { FoodReportReadRepository } from '../contracts/reports.js';
import type {
  ModerationRepository,
  ModerationTargetHandler
} from '../contracts/moderation.js';
import type { ModerationTargetType } from '../contracts/content-flag.js';
import type { MonitoringRepository, MonitoringSink } from '../contracts/monitoring.js';
import type { IProfileConstraintReader, ProfileRepository } from '../contracts/profile.js';
import type {
  AIRecipeProvider,
  AiRequestRepository,
  AiUsageReader
} from '../contracts/ai-recipes.js';
import type {
  CollectionRepository,
  RecipeLibraryWritePort,
  RecipeRepository,
  RecipeSourcePort
} from '../contracts/recipes.js';
import type {
  ExpiryNotificationWriter,
  ReminderRepository,
  ReminderRunReader
} from '../contracts/reminders.js';
import type {
  AssignmentNotificationPort,
  IOpenAssignmentPort,
  ShoppingListWritePort,
  ShoppingRepository
} from '../contracts/shopping.js';
import type { TransactionManager } from '../contracts/tx.js';
import { CatalogAdminService } from '../application/admin/catalog-admin-service.js';
import { CustomUnitService } from '../application/catalog/custom-unit-service.js';
import { CatalogQueryService } from '../application/admin/catalog-query-service.js';
import { buildModerationHandlerRegistry } from '../application/admin/moderation-handlers.js';
import { ModerationService } from '../application/admin/moderation-service.js';
import { MonitoringService } from '../application/admin/monitoring-service.js';
import { RecipeLibraryService } from '../application/admin/recipe-library-service.js';
import { AccessGuard } from '../application/identity/access-guard.js';
import { AdminAccountService } from '../application/identity/admin-account-service.js';
import { AuthenticationService } from '../application/identity/authentication-service.js';
import { GroupService } from '../application/identity/group-service.js';
import { LoginLimiter } from '../application/identity/login-limiter.js';
import { MembershipService } from '../application/identity/membership-service.js';
import { ProfileConstraintReader } from '../application/identity/profile-constraint-reader.js';
import { ProfileService } from '../application/identity/profile-service.js';
import { RegistrationService } from '../application/identity/registration-service.js';
import { WorkspaceScopeService } from '../application/identity/workspace-scope-service.js';
import { InventoryService } from '../application/inventory/inventory-service.js';
import { MealPlanningService } from '../application/meal/meal-planning-service.js';
import { MissingGenerationService } from '../application/meal/missing-generation-service.js';
import { AIRecipeContextService } from '../application/recipes/ai-recipe-context-service.js';
import { AIRecipeFacade } from '../application/recipes/ai-recipe-facade.js';
import { AiRateLimiter } from '../application/recipes/ai-rate-limiter.js';
import { RecipeCollectionService } from '../application/recipes/recipe-collection-service.js';
import { RecipeService } from '../application/recipes/recipe-service.js';
import { RecipeSourceReader } from '../application/recipes/recipe-source-reader.js';
import { ExpiryReminderService } from '../application/reminders/expiry-reminder-service.js';
import { InboxService } from '../application/reminders/inbox-service.js';
import { ReportQueryService } from '../application/reports/report-query-service.js';
import { ShoppingService } from '../application/shopping/shopping-service.js';
import { FefoAllocator } from '../domain/inventory/fefo-allocator.js';
import { ShortageCalculator } from '../domain/meal/shortage-calculator.js';
import { RecipeValidationService } from '../domain/recipes/recipe-validation-service.js';
import { SystemClock } from '../domain/shared/clock.js';
import { DeterministicMockAIProvider } from '../adapters/ai/deterministic-mock-ai-provider.js';
import { HttpJsonAIProvider } from '../adapters/ai/http-json-ai-provider.js';
import { ReminderScheduler } from '../adapters/schedule/reminder-scheduler.js';
import { TtlCleanupScheduler } from '../adapters/schedule/ttl-cleanup-scheduler.js';
import { PostgresAiRequestRepository } from '../adapters/sql/pg-ai-request-repository.js';
import { PostgresAuditAdapter } from '../adapters/sql/pg-audit-adapter.js';
import { PostgresCatalogLookup } from '../adapters/sql/pg-catalog-lookup.js';
import { PostgresCustomUnitRepository } from '../adapters/sql/pg-custom-unit-repository.js';
import { PostgresCatalogUnitRepository } from '../adapters/sql/pg-catalog-unit-repository.js';
import { PostgresRecipeLibraryReadRepository } from '../adapters/sql/pg-recipe-library-read-repository.js';
import { PostgresCollectionRepository } from '../adapters/sql/pg-collection-repository.js';
import { PostgresContentFlagAdapter } from '../adapters/sql/pg-content-flag-adapter.js';
import { PostgresFoodInventoryRepository } from '../adapters/sql/pg-food-inventory-repository.js';
import { PostgresFoodReportReadRepository } from '../adapters/sql/pg-food-report-read-repository.js';
import {
  PostgresGroupRepository,
  PostgresInvitationNotificationAdapter
} from '../adapters/sql/pg-group-repository.js';
import { PostgresIdentityRepository } from '../adapters/sql/pg-identity-repository.js';
import { PostgresMealPlanRepository } from '../adapters/sql/pg-meal-plan-repository.js';
import { PostgresMissingGenerationRepository } from '../adapters/sql/pg-missing-generation-repository.js';
import { createPostgresModerationTargetHandlers } from '../adapters/sql/pg-moderation-handlers.js';
import { PostgresModerationRepository } from '../adapters/sql/pg-moderation-repository.js';
import { PostgresMonitoringRepository } from '../adapters/sql/pg-monitoring-repository.js';
import { PostgresMonitoringSinkAdapter } from '../adapters/sql/pg-monitoring-sink.js';
import { PostgresNotificationRepository } from '../adapters/sql/pg-notification-repository.js';
import { PostgresOpenAssignmentAdapter } from '../adapters/sql/pg-open-assignment-adapter.js';
import { PostgresProfileRepository } from '../adapters/sql/pg-profile-repository.js';
import { PostgresRecipeRepository } from '../adapters/sql/pg-recipe-repository.js';
import {
  PostgresExpiryNotificationWriter,
  PostgresReminderRepository
} from '../adapters/sql/pg-reminder-repository.js';
import {
  PostgresAssignmentNotificationAdapter,
  PostgresShoppingRepository
} from '../adapters/sql/pg-shopping-repository.js';
import { PostgresTransactionManager } from '../adapters/sql/pg-tx-manager.js';
import { createPgPool } from '../adapters/sql/pool.js';
import { AccountController } from '../presentation/web/controllers/account-controller.js';
import { AdminAccountController } from '../presentation/web/controllers/admin-account-controller.js';
import { CustomUnitController } from '../presentation/web/controllers/custom-unit-controller.js';
import { CatalogController } from '../presentation/web/controllers/catalog-controller.js';
import { CatalogOptionsController } from '../presentation/web/controllers/catalog-options-controller.js';
import { RecipeLibraryController } from '../presentation/web/controllers/recipe-library-controller.js';
import { GroupController } from '../presentation/web/controllers/group-controller.js';
import { InboxController } from '../presentation/web/controllers/inbox-controller.js';
import { PushController } from '../presentation/web/controllers/push-controller.js';
import { PushSubscriptionService } from '../application/reminders/push-subscription-service.js';
import { formatSafeWebPushError, WebPushGateway } from '../adapters/push/web-push-gateway.js';
import { PostgresPushSubscriptionRepository } from '../adapters/sql/pg-push-subscription-repository.js';
import type { PushNotifier, PushSubscriptionStore } from '../contracts/push.js';
import { InventoryController } from '../presentation/web/controllers/inventory-controller.js';
import { MealPlanController } from '../presentation/web/controllers/meal-plan-controller.js';
import { MissingGenerationController } from '../presentation/web/controllers/missing-generation-controller.js';
import { ModerationController } from '../presentation/web/controllers/moderation-controller.js';
import { MonitoringController } from '../presentation/web/controllers/monitoring-controller.js';
import { ProfileController } from '../presentation/web/controllers/profile-controller.js';
import { RecipeController } from '../presentation/web/controllers/recipe-controller.js';
import { ReportController } from '../presentation/web/controllers/report-controller.js';
import { ShoppingController } from '../presentation/web/controllers/shopping-controller.js';
import type { AppConfig } from './config.js';

/**
 * Composition root wiring contracts -> SQL/infrastructure adapters -> application services -> controllers
 * (TKCT-BT-1.0, Package_Diagram).
 */

export interface AppContainer {
  readonly config: AppConfig;
  readonly pool: Pool;
  readonly clock: Clock;
  readonly txManager: TransactionManager;
  readonly auditPort: AuditPort;
  readonly contentFlagPort: ContentFlagPort;
  readonly monitoringSink: MonitoringSink;
  readonly identityRepo: IdentityRepository;
  readonly loginLimiter: LoginLimiter;
  readonly accessGuard: IAccessGuard;
  readonly registrationService: RegistrationService;
  readonly authenticationService: AuthenticationService;
  readonly accountController: AccountController;
  readonly catalogLookup: CatalogLookup;
  readonly catalogQueryService: CatalogQueryService;
  readonly catalogOptionsController: CatalogOptionsController;
  readonly customUnitController: CustomUnitController;
  readonly profileRepo: ProfileRepository;
  readonly profileService: ProfileService;
  readonly workspaceScopeService: WorkspaceScopeService;
  readonly profileConstraintReader: IProfileConstraintReader;
  readonly profileController: ProfileController;
  readonly groupRepo: GroupRepository;
  readonly invitationNotifier: InvitationNotificationPort;
  readonly openAssignmentPort: IOpenAssignmentPort;
  readonly groupService: GroupService;
  readonly membershipService: MembershipService;
  readonly groupController: GroupController;
  readonly adminAccountService: AdminAccountService;
  readonly adminAccountController: AdminAccountController;
  readonly shoppingRepo: ShoppingRepository;
  readonly inventoryReadRepo: InventoryReadRepository;
  readonly foodInventoryRepo: FoodInventoryRepository;
  readonly fefoAllocator: FefoAllocator;
  readonly inventoryService: InventoryService;
  readonly inventoryController: InventoryController;
  readonly assignmentNotifier: AssignmentNotificationPort;
  readonly shoppingService: ShoppingService;
  readonly shoppingController: ShoppingController;
  readonly reminderRepo: ReminderRepository;
  readonly reminderRunReader: ReminderRunReader;
  readonly expiryNotificationWriter: ExpiryNotificationWriter;
  readonly expiryReminderService: ExpiryReminderService;
  readonly reminderScheduler: ReminderScheduler;
  readonly ttlCleanupScheduler: TtlCleanupScheduler;
  readonly notificationRepo: NotificationRepository;
  readonly inboxService: InboxService;
  readonly inboxController: InboxController;
  readonly pushController: PushController;
  readonly recipeRepo: RecipeRepository;
  readonly recipeLibraryWritePort: RecipeLibraryWritePort;
  readonly recipeService: RecipeService;
  readonly recipeValidationService: RecipeValidationService;
  readonly aiRecipeContextService: AIRecipeContextService;
  readonly aiRateLimiter: AiRateLimiter;
  readonly aiProvider: AIRecipeProvider;
  readonly aiRequestRepo: AiRequestRepository;
  readonly aiUsageReader: AiUsageReader;
  readonly aiRecipeFacade: AIRecipeFacade;
  readonly recipeSourcePort: RecipeSourcePort;
  readonly collectionRepo: CollectionRepository;
  readonly recipeCollectionService: RecipeCollectionService;
  readonly recipeController: RecipeController;
  readonly mealPlanRepo: MealPlanRepository;
  readonly mealPlanningService: MealPlanningService;
  readonly mealPlanController: MealPlanController;
  readonly shortageCalculator: ShortageCalculator;
  readonly shoppingListWritePort: ShoppingListWritePort;
  readonly missingGenerationRepo: MissingGenerationRepository;
  readonly missingGenerationService: MissingGenerationService;
  readonly missingGenerationController: MissingGenerationController;
  readonly foodReportReadRepo: FoodReportReadRepository;
  readonly reportQueryService: ReportQueryService;
  readonly reportController: ReportController;
  readonly catalogUnitRepo: CatalogUnitRepository;
  readonly recipeLibraryReadRepo: RecipeLibraryReadRepository;
  readonly catalogAdminService: CatalogAdminService;
  readonly catalogController: CatalogController;
  readonly recipeLibraryService: RecipeLibraryService;
  readonly recipeLibraryController: RecipeLibraryController;
  readonly moderationRepo: ModerationRepository;
  readonly moderationHandlers: ReadonlyMap<ModerationTargetType, ModerationTargetHandler>;
  readonly moderationService: ModerationService;
  readonly moderationController: ModerationController;
  readonly monitoringRepo: MonitoringRepository;
  readonly monitoringService: MonitoringService;
  readonly monitoringController: MonitoringController;
  close(): Promise<void>;
}

export interface ContainerOverrides {
  readonly pool?: Pool;
  readonly clock?: Clock;
  readonly auditPort?: AuditPort;
  readonly monitoringSink?: MonitoringSink;
  readonly identityRepo?: IdentityRepository;
  readonly profileRepo?: ProfileRepository;
  readonly groupRepo?: GroupRepository;
  readonly invitationNotifier?: InvitationNotificationPort;
  readonly openAssignmentPort?: IOpenAssignmentPort;
  readonly shoppingRepo?: ShoppingRepository;
  readonly inventoryReadRepo?: InventoryReadRepository;
  readonly foodInventoryRepo?: FoodInventoryRepository;
  readonly purchaseReceiver?: PurchaseReceiverPort;
  readonly reminderWakePort?: ReminderWakePort;
  readonly reminderRepo?: ReminderRepository;
  readonly reminderRunReader?: ReminderRunReader;
  readonly expiryNotificationWriter?: ExpiryNotificationWriter;
  readonly reminderBatchLimit?: number;
  readonly reminderBackoffSeconds?: readonly number[];
  readonly notificationRepo?: NotificationRepository;
  readonly recipeRepo?: RecipeRepository;
  readonly recipeLibraryWritePort?: RecipeLibraryWritePort;
  readonly collectionRepo?: CollectionRepository;
  readonly mealPlanRepo?: MealPlanRepository;
  readonly shoppingListWritePort?: ShoppingListWritePort;
  readonly missingGenerationRepo?: MissingGenerationRepository;
  readonly foodReportReadRepo?: FoodReportReadRepository;
  readonly aiProvider?: AIRecipeProvider;
  readonly aiRequestRepo?: AiRequestRepository;
  readonly aiUsageReader?: AiUsageReader;
  readonly aiRateLimiter?: AiRateLimiter;
  readonly assignmentNotifier?: AssignmentNotificationPort;
  readonly loginLimiter?: LoginLimiter;
  readonly catalogLookup?: CatalogLookup;
  readonly catalogUnitRepo?: CatalogUnitRepository;
  readonly recipeLibraryReadRepo?: RecipeLibraryReadRepository;
  readonly moderationRepo?: ModerationRepository;
  readonly moderationHandlers?: ReadonlyMap<ModerationTargetType, ModerationTargetHandler>;
  readonly monitoringRepo?: MonitoringRepository;
  readonly onMonitoringError?: (error: unknown, operation: 'recordSample' | 'raiseAlert') => void;
  /** Replaces the Web Push subscription store and/or notifier (tests); `null` forces push off. */
  readonly pushSubscriptionStore?: PushSubscriptionStore | null;
  readonly pushNotifier?: PushNotifier | null;
  readonly pushGateway?: (PushNotifier & PushSubscriptionStore) | null;
}

export function createContainer(
  config: AppConfig,
  overrides: ContainerOverrides = {}
): AppContainer {
  const ownsPool = !overrides.pool;
  const pool = overrides.pool ?? createPgPool({ connectionString: config.databaseUrl });
  const clock = overrides.clock ?? new SystemClock(config.appTimeZone);
  const txManager = new PostgresTransactionManager(pool);
  const auditPort = overrides.auditPort ?? new PostgresAuditAdapter(clock);
  const contentFlagPort = new PostgresContentFlagAdapter(clock);
  const monitoringSink =
    overrides.monitoringSink ??
    new PostgresMonitoringSinkAdapter(pool, clock, {
      onInternalError: overrides.onMonitoringError
    });

  // Phase 1 (T-05): Identity, Session, Rate Limiter & AccessGuard (H1)
  const identityRepo = overrides.identityRepo ?? new PostgresIdentityRepository(pool);
  const loginLimiter =
    overrides.loginLimiter ??
    new LoginLimiter(clock, {
      maxAttempts: config.loginRateLimitMax,
      windowSec: config.loginRateLimitWindowSec
    });
  const accessGuard = new AccessGuard(identityRepo, clock);
  const registrationService = new RegistrationService(
    txManager,
    identityRepo,
    auditPort,
    clock
  );
  const authenticationService = new AuthenticationService(
    txManager,
    identityRepo,
    loginLimiter,
    auditPort,
    clock,
    { sessionTtlHours: config.sessionTtlHours }
  );
  const accountController = new AccountController(
    registrationService,
    authenticationService,
    accessGuard,
    {
      sessionCookieName: config.sessionCookieName,
      sessionTtlHours: config.sessionTtlHours,
      cookieSecure: config.cookieSecure
    }
  );

  // Phase 1 (T-06): CatalogLookup (H2) & K01 [BT-R03]
  const catalogLookup = overrides.catalogLookup ?? new PostgresCatalogLookup(pool, clock);
  const catalogQueryService = new CatalogQueryService(catalogLookup, accessGuard);
  const customUnitController = new CustomUnitController(
    new CustomUnitService(accessGuard, txManager, new PostgresCustomUnitRepository())
  );
  const catalogOptionsController = new CatalogOptionsController(
    catalogQueryService,
    accessGuard,
    config.sessionCookieName
  );

  // Phase 1 (T-07): Profile, Workspace Scope, Grants [BT-R01] & IProfileConstraintReader (H1)
  const profileRepo = overrides.profileRepo ?? new PostgresProfileRepository(pool);
  const profileService = new ProfileService(
    txManager,
    profileRepo,
    accessGuard,
    contentFlagPort,
    auditPort,
    clock
  );
  const workspaceScopeService = new WorkspaceScopeService(
    txManager,
    identityRepo,
    profileRepo,
    accessGuard,
    auditPort
  );
  const profileConstraintReader = new ProfileConstraintReader(profileRepo);
  const profileController = new ProfileController(profileService, workspaceScopeService);

  // Phase 2 (T-09 & T-10): Family Group, Invitations & Membership Lifecycle (UC-04, A09-A18, A28, TX-05)
  const groupRepo = overrides.groupRepo ?? new PostgresGroupRepository(pool);
  const invitationNotifier =
    overrides.invitationNotifier ?? new PostgresInvitationNotificationAdapter();
  const openAssignmentPort =
    overrides.openAssignmentPort ?? new PostgresOpenAssignmentAdapter();
  const groupService = new GroupService(
    txManager,
    groupRepo,
    invitationNotifier,
    accessGuard,
    auditPort,
    clock,
    { invitationTtlDays: config.invitationTtlDays }
  );
  const membershipService = new MembershipService(
    txManager,
    groupRepo,
    openAssignmentPort,
    profileService,
    accessGuard,
    auditPort,
    clock
  );
  const groupController = new GroupController(groupService, membershipService);

  // Phase 2 (T-11): Admin Account Management (UC-15, ST-38, A19-A25, A29 [BT-R03], SQ-15, TX-05)
  const adminAccountService = new AdminAccountService(
    txManager,
    identityRepo,
    groupRepo,
    registrationService,
    openAssignmentPort,
    profileService,
    accessGuard,
    auditPort,
    clock
  );
  const adminAccountController = new AdminAccountController(adminAccountService);

  // Phase 3 & 4 (T-13..T-15, T-18): Shopping Lists, Inventory, INT-01 Reminders & Scheduler
  const shoppingRepo = overrides.shoppingRepo ?? new PostgresShoppingRepository(pool);
  const pgInventoryRepo = new PostgresFoodInventoryRepository(pool, clock);
  const foodInventoryRepo = overrides.foodInventoryRepo ?? pgInventoryRepo;
  const inventoryReadRepo = overrides.inventoryReadRepo ?? pgInventoryRepo;

  // Phase 4 (T-18): INT-01 ExpiryReminderService, ReminderScheduler (R01-R03, TX-04) & H4 ReminderRunReader
  const pgReminderRepo = new PostgresReminderRepository(pool, clock);
  const reminderRepo = overrides.reminderRepo ?? pgReminderRepo;
  const reminderRunReader = overrides.reminderRunReader ?? pgReminderRepo;
  const expiryNotificationWriter =
    overrides.expiryNotificationWriter ?? new PostgresExpiryNotificationWriter();
  // PWA Web Push: on only when all VAPID keys are configured (see .env.example)
  const vapidReady = Boolean(config.vapidPublicKey && config.vapidPrivateKey && config.vapidSubject);
  const defaultPushRepo = vapidReady ? new PostgresPushSubscriptionRepository(pool) : null;
  const pushSubscriptionStore =
    overrides.pushSubscriptionStore !== undefined
      ? overrides.pushSubscriptionStore
      : overrides.pushGateway !== undefined
        ? overrides.pushGateway
        : defaultPushRepo;
  const pushNotifier =
    overrides.pushNotifier !== undefined
      ? overrides.pushNotifier
      : overrides.pushGateway !== undefined
        ? overrides.pushGateway
        : vapidReady && defaultPushRepo
          ? new WebPushGateway(
              defaultPushRepo,
              {
                publicKey: config.vapidPublicKey!,
                privateKey: config.vapidPrivateKey!,
                subject: config.vapidSubject!
              },
              {
                onError: (error) => {
                  const safe = formatSafeWebPushError(error);
                  const statusPart =
                    safe.statusCode !== undefined ? ` statusCode=${safe.statusCode}` : '';
                  console.warn(
                    `[web-push] gửi thất bại: name=${safe.name}${statusPart} message=${safe.message}`
                  );
                }
              }
            )
          : null;
  const pushController = new PushController(
    new PushSubscriptionService(pushSubscriptionStore, config.vapidPublicKey)
  );
  const expiryReminderService = new ExpiryReminderService(
    inventoryReadRepo,
    reminderRepo,
    expiryNotificationWriter,
    accessGuard,
    txManager,
    clock,
    auditPort,
    monitoringSink,
    {
      batchLimit: overrides.reminderBatchLimit,
      backoffSeconds: overrides.reminderBackoffSeconds,
      timeZone: config.appTimeZone,
      pushNotifier
    }
  );
  const reminderScheduler = new ReminderScheduler(
    expiryReminderService,
    reminderRepo,
    clock,
    {
      reminderCron: config.reminderCron,
      drainIntervalMs: config.reminderDrainIntervalMs,
      timeZone: config.appTimeZone
    }
  );
  const ttlCleanupScheduler = new TtlCleanupScheduler(pool, clock, {
    sessionRetentionDays: config.sessionRetentionDays,
    sampleRetentionDays: config.sampleRetentionDays,
    unreferencedAiRetentionDays: config.unreferencedAiRetentionDays
  });

  const reminderWakePort: ReminderWakePort = overrides.reminderWakePort ?? reminderScheduler;
  const fefoAllocator = new FefoAllocator();
  const inventoryService = new InventoryService(
    txManager,
    inventoryReadRepo,
    foodInventoryRepo,
    catalogLookup,
    accessGuard,
    auditPort,
    clock,
    reminderWakePort,
    fefoAllocator
  );
  const inventoryController = new InventoryController(inventoryService);
  const purchaseReceiver = overrides.purchaseReceiver ?? inventoryService;
  const assignmentNotifier =
    overrides.assignmentNotifier ?? new PostgresAssignmentNotificationAdapter();
  const shoppingService = new ShoppingService(
    txManager,
    shoppingRepo,
    foodInventoryRepo,
    purchaseReceiver,
    assignmentNotifier,
    catalogLookup,
    contentFlagPort,
    accessGuard,
    auditPort,
    clock,
    reminderWakePort
  );
  const shoppingController = new ShoppingController(shoppingService);
  const notificationRepo =
    overrides.notificationRepo ?? new PostgresNotificationRepository(pool);
  const inboxService = new InboxService(txManager, notificationRepo, accessGuard, clock);
  const inboxController = new InboxController(inboxService);

  // Phase 5 (T-20, T-21 & T-22): Recipes, AI Suggestions, Collection & H4 Ports (UC-10..12, R1-R7, [BT-R02])
  const pgRecipeRepo = new PostgresRecipeRepository(pool);
  const recipeRepo = overrides.recipeRepo ?? pgRecipeRepo;
  const recipeLibraryWritePort = overrides.recipeLibraryWritePort ?? pgRecipeRepo;
  const recipeService = new RecipeService(
    recipeRepo,
    inventoryReadRepo,
    catalogLookup,
    fefoAllocator,
    accessGuard,
    clock
  );
  const recipeValidationService = new RecipeValidationService(
    catalogLookup,
    fefoAllocator,
    clock
  );
  const aiRecipeContextService = new AIRecipeContextService(
    accessGuard,
    profileConstraintReader,
    inventoryReadRepo,
    catalogLookup,
    clock
  );
  const aiRateLimiter =
    overrides.aiRateLimiter ??
    new AiRateLimiter(clock, {
      maxRequests: config.aiRateLimitMax,
      windowSec: config.aiRateLimitWindowSec
    });
  const aiProvider: AIRecipeProvider =
    overrides.aiProvider ??
    (config.aiProviderMode === 'http'
      ? new HttpJsonAIProvider({
          apiUrl: config.aiApiUrl!,
          apiKey: config.aiApiKey!,
          model: config.aiModel!,
          defaultTimeoutMs: config.aiProviderTimeoutMs
        })
      : new DeterministicMockAIProvider());
  const pgAiRequestRepo = new PostgresAiRequestRepository(pool, clock);
  const aiRequestRepo = overrides.aiRequestRepo ?? pgAiRequestRepo;
  const aiUsageReader = overrides.aiUsageReader ?? pgAiRequestRepo;
  const aiRecipeFacade = new AIRecipeFacade(
    accessGuard,
    aiRateLimiter,
    aiRecipeContextService,
    aiProvider,
    recipeValidationService,
    recipeRepo,
    aiRequestRepo,
    txManager,
    monitoringSink,
    clock,
    { providerTimeoutMs: config.aiProviderTimeoutMs }
  );
  const recipeSourcePort: RecipeSourcePort = new RecipeSourceReader(
    recipeRepo,
    aiRecipeContextService,
    recipeValidationService,
    clock
  );
  const collectionRepo = overrides.collectionRepo ?? new PostgresCollectionRepository(pool);
  const recipeCollectionService = new RecipeCollectionService(
    txManager,
    accessGuard,
    recipeSourcePort,
    recipeRepo,
    collectionRepo,
    auditPort,
    clock
  );
  const recipeController = new RecipeController(
    recipeService,
    aiRecipeFacade,
    recipeCollectionService
  );

  // Phase 6 (T-24 & T-25): Meal Planning, Requirements & Shortage Generation (UC-08/09, D1-D6, E1-E2, TX-03)
  const mealPlanRepo = overrides.mealPlanRepo ?? new PostgresMealPlanRepository(pool);
  const mealPlanningService = new MealPlanningService(
    txManager,
    mealPlanRepo,
    recipeSourcePort,
    inventoryReadRepo,
    catalogLookup,
    accessGuard,
    auditPort,
    clock
  );
  const mealPlanController = new MealPlanController(mealPlanningService);

  const shortageCalculator = new ShortageCalculator();
  const shoppingListWritePort: ShoppingListWritePort =
    overrides.shoppingListWritePort ?? shoppingService;
  const missingGenerationRepo =
    overrides.missingGenerationRepo ?? new PostgresMissingGenerationRepository(pool);
  const missingGenerationService = new MissingGenerationService(
    txManager,
    mealPlanRepo,
    missingGenerationRepo,
    recipeSourcePort,
    inventoryReadRepo,
    shoppingListWritePort,
    catalogLookup,
    shortageCalculator,
    accessGuard,
    auditPort,
    clock
  );
  const missingGenerationController = new MissingGenerationController(missingGenerationService);

  // Phase 6 (T-26): Food Reports (UC-13, F1, SQ-13)
  const foodReportReadRepo =
    overrides.foodReportReadRepo ?? new PostgresFoodReportReadRepository(pool);
  const reportQueryService = new ReportQueryService(accessGuard, foodReportReadRepo, clock);
  const reportController = new ReportController(reportQueryService);

  // Phase 7 (T-27): Admin Catalog & Recipe Library (UC-14, C01-C14, SD-14A/B, SQ-14c)
  const catalogUnitRepo: CatalogUnitRepository =
    overrides.catalogUnitRepo ?? new PostgresCatalogUnitRepository(pool);
  const recipeLibraryReadRepo: RecipeLibraryReadRepository =
    overrides.recipeLibraryReadRepo ?? new PostgresRecipeLibraryReadRepository(pool);
  const catalogAdminService = new CatalogAdminService(
    txManager,
    catalogUnitRepo,
    accessGuard,
    auditPort,
    clock
  );
  const catalogController = new CatalogController(catalogAdminService);
  const recipeLibraryService = new RecipeLibraryService(
    txManager,
    catalogUnitRepo,
    recipeLibraryReadRepo,
    recipeLibraryWritePort,
    catalogLookup,
    accessGuard,
    auditPort,
    clock
  );
  const recipeLibraryController = new RecipeLibraryController(recipeLibraryService);

  // Phase 7 (T-28): Content Moderation (UC-14 M01–M03, SQ-14d) & Monitoring (UC-16 O01–O03, SQ-16a/b)
  const moderationRepo: ModerationRepository =
    overrides.moderationRepo ?? new PostgresModerationRepository(pool, clock);
  const moderationHandlers =
    overrides.moderationHandlers ??
    buildModerationHandlerRegistry(createPostgresModerationTargetHandlers(pool, clock));
  const moderationService = new ModerationService(
    txManager,
    moderationRepo,
    moderationHandlers,
    catalogLookup,
    accessGuard,
    auditPort,
    clock
  );
  const moderationController = new ModerationController(moderationService);

  const monitoringRepo: MonitoringRepository =
    overrides.monitoringRepo ?? new PostgresMonitoringRepository(pool, clock);
  const monitoringService = new MonitoringService(
    txManager,
    monitoringRepo,
    aiUsageReader,
    reminderRunReader,
    accessGuard,
    auditPort,
    clock
  );
  const monitoringController = new MonitoringController(monitoringService, clock);

  return {
    config,
    pool,
    clock,
    txManager,
    auditPort,
    contentFlagPort,
    monitoringSink,
    identityRepo,
    loginLimiter,
    accessGuard,
    registrationService,
    authenticationService,
    accountController,
    catalogLookup,
    catalogQueryService,
    catalogOptionsController,
    customUnitController,
    profileRepo,
    profileService,
    workspaceScopeService,
    profileConstraintReader,
    profileController,
    groupRepo,
    invitationNotifier,
    openAssignmentPort,
    groupService,
    membershipService,
    groupController,
    adminAccountService,
    adminAccountController,
    shoppingRepo,
    inventoryReadRepo,
    foodInventoryRepo,
    fefoAllocator,
    inventoryService,
    inventoryController,
    assignmentNotifier,
    shoppingService,
    shoppingController,
    reminderRepo,
    reminderRunReader,
    expiryNotificationWriter,
    expiryReminderService,
    reminderScheduler,
    ttlCleanupScheduler,
    notificationRepo,
    inboxService,
    inboxController,
    pushController,
    recipeRepo,
    recipeLibraryWritePort,
    recipeService,
    recipeValidationService,
    aiRecipeContextService,
    aiRateLimiter,
    aiProvider,
    aiRequestRepo,
    aiUsageReader,
    aiRecipeFacade,
    recipeSourcePort,
    collectionRepo,
    recipeCollectionService,
    recipeController,
    mealPlanRepo,
    mealPlanningService,
    mealPlanController,
    shortageCalculator,
    shoppingListWritePort,
    missingGenerationRepo,
    missingGenerationService,
    missingGenerationController,
    foodReportReadRepo,
    reportQueryService,
    reportController,
    catalogUnitRepo,
    recipeLibraryReadRepo,
    catalogAdminService,
    catalogController,
    recipeLibraryService,
    recipeLibraryController,
    moderationRepo,
    moderationHandlers,
    moderationService,
    moderationController,
    monitoringRepo,
    monitoringService,
    monitoringController,
    async close(): Promise<void> {
      await reminderScheduler.stop();
      await ttlCleanupScheduler.stop();
      if (ownsPool) {
        await pool.end();
      }
    }
  };
}
