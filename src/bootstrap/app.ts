import fs from 'node:fs';
import path from 'node:path';
import express, { type Express, type Router } from 'express';
import { AppError } from '../contracts/errors.js';
import { createAccountRouter } from '../presentation/web/controllers/account-controller.js';
import { createAdminAccountRouter } from '../presentation/web/controllers/admin-account-controller.js';
import { createCatalogRouter } from '../presentation/web/controllers/catalog-controller.js';
import { createCustomUnitRouter } from '../presentation/web/controllers/custom-unit-controller.js';
import { createCatalogOptionsRouter } from '../presentation/web/controllers/catalog-options-controller.js';
import { createRecipeLibraryRouter } from '../presentation/web/controllers/recipe-library-controller.js';
import { createGroupRouter } from '../presentation/web/controllers/group-controller.js';
import { createInboxRouter } from '../presentation/web/controllers/inbox-controller.js';
import { createPushRouter } from '../presentation/web/controllers/push-controller.js';
import { createInventoryRouter } from '../presentation/web/controllers/inventory-controller.js';
import { createMealPlanRouter } from '../presentation/web/controllers/meal-plan-controller.js';
import { createMissingGenerationRouter } from '../presentation/web/controllers/missing-generation-controller.js';
import { createModerationRouter } from '../presentation/web/controllers/moderation-controller.js';
import { createMonitoringRouter } from '../presentation/web/controllers/monitoring-controller.js';
import { createProfileRouter } from '../presentation/web/controllers/profile-controller.js';
import { createRecipeRouter } from '../presentation/web/controllers/recipe-controller.js';
import { createReportRouter } from '../presentation/web/controllers/report-controller.js';
import { createShoppingRouter } from '../presentation/web/controllers/shopping-controller.js';
import {
  correlationMiddleware,
  noStoreMiddleware
} from '../presentation/web/middleware/correlation.js';
import { createOriginAndCsrfMiddleware } from '../presentation/web/middleware/csrf.js';
import { errorHandler } from '../presentation/web/middleware/error-handler.js';
import { createOperationSampleMiddleware } from '../presentation/web/middleware/operation-sample-middleware.js';
import { rejectBodyOnNoPayloadMethods } from '../presentation/web/controllers/request-validators.js';
import type { AppContainer } from './container.js';

/**
 * Same-origin Express application factory (TKCT-BT-1.0, Q5/Q7 & H5).
 * Serves REST `/api/v1` and static frontend assets from `public/` on the same origin.
 */

export interface CreateAppOptions {
  readonly publicDir?: string;
  readonly clientDistDir?: string;
  readonly mountApiRoutes?: (apiRouter: Router, container: AppContainer) => void;
}

function resolveDefaultPublicDir(): string {
  const cwdPublic = path.resolve(process.cwd(), 'public');
  if (fs.existsSync(cwdPublic)) {
    return cwdPublic;
  }
  return path.resolve(import.meta.dirname, '../../public');
}

function resolveDefaultClientDistDir(): string {
  const cwdClientDist = path.resolve(process.cwd(), 'dist/presentation/web/client');
  if (fs.existsSync(cwdClientDist)) {
    return cwdClientDist;
  }
  return path.resolve(import.meta.dirname, '../presentation/web/client');
}

export function createApp(container: AppContainer, options: CreateAppOptions = {}): Express {
  const app = express();
  app.disable('x-powered-by');
  if (container.config.trustProxy !== false) {
    app.set('trust proxy', container.config.trustProxy);
  }

  app.use(correlationMiddleware);

  // Baseline security headers for same-origin web + REST API
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'same-origin');
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'"
    );
    next();
  });

  app.use(express.json({ limit: '1mb' }));

  app.get('/health', (_req, res) => {
    res.status(200).json({
      status: 'ok',
      timestamp: container.clock.nowInstant()
    });
  });

  const apiRouter = express.Router();
  apiRouter.use(noStoreMiddleware);
  apiRouter.use(createOperationSampleMiddleware(container.monitoringSink));
  apiRouter.use(rejectBodyOnNoPayloadMethods);
  apiRouter.use(
    createOriginAndCsrfMiddleware({
      allowedOrigin: container.config.appBaseUrl
    })
  );

  apiRouter.use(createAccountRouter(container.accountController));
  apiRouter.use(
    createCatalogOptionsRouter(
      container.catalogOptionsController,
      container.accessGuard,
      container.config.sessionCookieName
    )
  );
  apiRouter.use(
    createProfileRouter(
      container.profileController,
      container.accessGuard,
      container.config.sessionCookieName
    )
  );
  apiRouter.use(
    createGroupRouter(
      container.groupController,
      container.accessGuard,
      container.config.sessionCookieName
    )
  );
  apiRouter.use(
    createAdminAccountRouter(
      container.adminAccountController,
      container.accessGuard,
      container.config.sessionCookieName
    )
  );
  apiRouter.use(
    createShoppingRouter(
      container.shoppingController,
      container.accessGuard,
      container.config.sessionCookieName
    )
  );
  apiRouter.use(
    createInventoryRouter(
      container.inventoryController,
      container.accessGuard,
      container.config.sessionCookieName
    )
  );
  apiRouter.use(
    createInboxRouter(
      container.inboxController,
      container.accessGuard,
      container.config.sessionCookieName
    )
  );
  apiRouter.use(
    createPushRouter(
      container.pushController,
      container.accessGuard,
      container.config.sessionCookieName
    )
  );
  apiRouter.use(
    createRecipeRouter(
      container.recipeController,
      container.accessGuard,
      container.config.sessionCookieName
    )
  );
  apiRouter.use(
    createMealPlanRouter(
      container.mealPlanController,
      container.accessGuard,
      container.config.sessionCookieName
    )
  );
  apiRouter.use(
    createMissingGenerationRouter(
      container.missingGenerationController,
      container.accessGuard,
      container.config.sessionCookieName
    )
  );
  apiRouter.use(
    createCustomUnitRouter(
      container.customUnitController,
      container.accessGuard,
      container.config.sessionCookieName
    )
  );
  apiRouter.use(
    createReportRouter(
      container.reportController,
      container.accessGuard,
      container.config.sessionCookieName
    )
  );
  apiRouter.use(
    createCatalogRouter(
      container.catalogController,
      container.accessGuard,
      container.config.sessionCookieName
    )
  );
  apiRouter.use(
    createRecipeLibraryRouter(
      container.recipeLibraryController,
      container.accessGuard,
      container.config.sessionCookieName
    )
  );
  apiRouter.use(
    createModerationRouter(
      container.moderationController,
      container.accessGuard,
      container.config.sessionCookieName
    )
  );
  apiRouter.use(
    createMonitoringRouter(
      container.monitoringController,
      container.accessGuard,
      container.config.sessionCookieName
    )
  );

  if (options.mountApiRoutes) {
    options.mountApiRoutes(apiRouter, container);
  }

  apiRouter.use((_req, _res, next) => {
    next(AppError.notFound());
  });

  app.use('/api/v1', apiRouter);

  // Same-origin non-sensitive UI polling config sourced from AppConfig (strict CSP 'self', no inline script)
  app.get('/client-config.js', (_req, res) => {
    const clientConfig = {
      uiListPollIntervalMs: container.config.uiListPollIntervalMs,
      uiMonitorPollIntervalMs: container.config.uiMonitorPollIntervalMs,
      // Trình duyệt chờ thêm 10 giây so với máy chủ chờ AI, để nhận được món dự phòng khi AI quá hạn
      aiSuggestTimeoutMs: container.config.aiProviderTimeoutMs + 10_000
    };
    res.setHeader('Content-Type', 'text/javascript; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.status(200).send(
      `window.__DCTL_CLIENT_CONFIG__ = Object.freeze(${JSON.stringify(clientConfig)});\n`
    );
  });

  const clientDistDir = options.clientDistDir ?? resolveDefaultClientDistDir();
  if (fs.existsSync(clientDistDir)) {
    app.use('/client', express.static(clientDistDir));
  }

  const publicDir = options.publicDir ?? resolveDefaultPublicDir();
  if (fs.existsSync(publicDir)) {
    app.use(
      express.static(publicDir, {
        index: 'index.html',
        setHeaders: (res, filePath) => {
          if (path.basename(filePath) === 'sw.js') {
            res.setHeader('Cache-Control', 'no-cache');
          }
        }
      })
    );
  }

  app.use(errorHandler);
  return app;
}
