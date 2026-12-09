/**
 * @file Express composition root mounting HTTP security, all domain routers, static SPA assets and error handler.
 */
import express from 'express';
import type { Express } from 'express';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { installHttpSecurity, reportError } from './bootstrap/http-security.ts';
import type { Services } from './bootstrap/services.ts';
import { createAuthRouter } from './routes/auth-routes.ts';
import { createCliRouter } from './routes/cli-routes.ts';
import { createNodeRouter } from './routes/node-routes.ts';
import { createPlatformRouter } from './routes/platform-routes.ts';
import { createToolRouter } from './routes/tool-routes.ts';
import { createWritebackRouter } from './routes/writeback-routes.ts';

/** Builds the Express application wired to `services`. */
export function createApp(services: Services, options?: { staticDir?: string }): Express {
  const app = express();
  installHttpSecurity(app, { network: services.network, getPort: services.getPort });

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, service: 'kuma-node', port: services.getPort(), pid: process.pid });
  });

  app.use(createAuthRouter(services));
  app.use(createNodeRouter(services));
  app.use(createWritebackRouter(services));
  app.use(createPlatformRouter(services));
  app.use(createToolRouter(services));
  app.use(createCliRouter(services));

  const staticDir = resolve(options?.staticDir ?? join(process.cwd(), 'dist'));
  if (existsSync(staticDir)) {
    app.use(express.static(staticDir, { index: 'index.html' }));
    app.get(/^\/(?!api\/|events$).*$/, (_req, res) => {
      res.sendFile(join(staticDir, 'index.html'));
    });
  }

  app.use(reportError);
  return app;
}
