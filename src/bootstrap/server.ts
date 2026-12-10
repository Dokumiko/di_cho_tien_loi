import fs from 'node:fs';
import type { Server } from 'node:http';
import { pathToFileURL } from 'node:url';
import { runMigrations } from '../adapters/sql/migrator.js';
import { verifyDatabaseUtf8 } from '../adapters/sql/pool.js';
import { seedDatabase } from '../adapters/sql/seed.js';
import { createApp } from './app.js';
import { loadConfig, type AppConfig } from './config.js';
import { createContainer, type AppContainer } from './container.js';

export interface StartedServer {
  readonly server: Server;
  readonly container: AppContainer;
  stop(): Promise<void>;
}

export async function startServer(config: AppConfig = loadConfig()): Promise<StartedServer> {
  const container = createContainer(config);

  try {
    await verifyDatabaseUtf8(container.pool);
    await runMigrations(container.pool);

    if (config.bootstrapAdminPassword !== null) {
      await seedDatabase(container.pool, {
        username: config.bootstrapAdminUsername,
        email: config.bootstrapAdminEmail,
        password: config.bootstrapAdminPassword
      });
    }

    const app = createApp(container);
    const server = await new Promise<Server>((resolve, reject) => {
      const httpServer = app.listen(config.port, () => resolve(httpServer));
      httpServer.on('error', reject);
    });

    // Start INT-01 background scheduler (REMINDER_CRON, default 17:00 VN + startup catch-up + 10s task drain) and TTL cleanup scheduler
    container.reminderScheduler.start();
    container.ttlCleanupScheduler.start();

    const stop = async (): Promise<void> => {
      await new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      });
      await container.close();
    };

    return { server, container, stop };
  } catch (error) {
    await container.close();
    throw error;
  }
}

function isDirectEntry(): boolean {
  const entry = process.argv[1];
  if (!entry) {
    return false;
  }
  return import.meta.url === pathToFileURL(entry).href;
}

if (isDirectEntry()) {
  if (fs.existsSync('.env')) {
    process.loadEnvFile('.env');
  }
  startServer()
    .then(({ container, stop }) => {
      const shutdown = (): void => {
        void stop().finally(() => process.exit(0));
      };
      process.on('SIGINT', shutdown);
      process.on('SIGTERM', shutdown);
      process.stdout.write(`Server listening on ${container.config.appBaseUrl}\n`);
    })
    .catch((error: unknown) => {
      process.stderr.write(
        `Failed to start server: ${error instanceof Error ? error.message : String(error)}\n`
      );
      process.exit(1);
    });
}
