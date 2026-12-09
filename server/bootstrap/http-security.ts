/**
 * @file HTTP security hardening: Host allowlist, Origin enforcement (zero CORS), CSP with same-host Demo `frame-src`,
 * short-lived `Idempotency-Key` deduplication and centralized error translation.
 */
import express from 'express';
import type { ErrorRequestHandler, Express, Request, Response, NextFunction } from 'express';
import multer from 'multer';
import { ZodError } from 'zod';
import { errorMessage, errorProperty } from '../../shared/error-message.ts';
import { AppError } from '../core/errors.ts';
import type { NetworkService } from '../domain/network-service.ts';
import { isHostAllowed, isOriginAllowed } from '../infra/network.ts';

type CachedResponse = {
  status: number;
  body: unknown;
  expiresAtMs: number;
};

const IDEMPOTENCY_TTL_MS = 5 * 60_000;

function buildCsp(requestHost: string | undefined): string {
  const hostOnly = (requestHost ?? '127.0.0.1').replace(/:\d+$/, '');
  const frameSrc = `frame-src 'self' http://${hostOnly}:* https://${hostOnly}:*`;
  return [
    "default-src 'self'",
    "img-src 'self' blob: data:",
    "media-src 'self' blob:",
    "style-src 'self' 'unsafe-inline'",
    frameSrc,
    "object-src 'none'",
    "frame-ancestors 'none'",
    "base-uri 'self'",
    "form-action 'self'",
  ].join('; ');
}

/** Installs Host/Origin guards, CSP headers, Idempotency-Key cache and JSON body limits. */
export function installHttpSecurity(app: Express, deps: { network: NetworkService; getPort: () => number }): void {
  const idempotencyCache = new Map<string, CachedResponse>();
  app.disable('x-powered-by');

  app.use((req: Request, res: Response, next: NextFunction) => {
    const port = deps.getPort();
    const requestHost = req.headers.host;
    if (!isHostAllowed(requestHost, port, deps.network.getConfig())) {
      next(new AppError(403, 'Host 標頭不在允許清單內'));
      return;
    }
    const isWriteMethod = req.method !== 'GET' && req.method !== 'HEAD' && req.method !== 'OPTIONS';
    if (req.headers.origin && (isWriteMethod || req.path.startsWith('/api'))) {
      if (!isOriginAllowed(req.headers.origin, requestHost)) {
        next(new AppError(403, '拒絕跨來源請求'));
        return;
      }
    }
    res.set({
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'DENY',
      'Referrer-Policy': 'no-referrer',
      'Content-Security-Policy': buildCsp(requestHost),
    });
    next();
  });

  app.use('/api', (_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });

  app.use('/api', (req: Request, res: Response, next: NextFunction) => {
    if (req.method === 'GET' || req.method === 'HEAD') {
      next();
      return;
    }
    const rawKey = req.headers['idempotency-key'];
    const key = typeof rawKey === 'string' ? rawKey.trim() : '';
    if (!key) {
      next();
      return;
    }
    const now = Date.now();
    for (const [k, v] of idempotencyCache) {
      if (v.expiresAtMs < now) idempotencyCache.delete(k);
    }
    const cacheKey = `${req.method}:${req.originalUrl}:${key}`;
    const cached = idempotencyCache.get(cacheKey);
    if (cached && cached.expiresAtMs >= now) {
      res.status(cached.status).json(cached.body);
      return;
    }
    const originalJson = res.json.bind(res);
    res.json = ((body: unknown) => {
      if (res.statusCode >= 200 && res.statusCode < 300) {
        idempotencyCache.set(cacheKey, {
          status: res.statusCode,
          body,
          expiresAtMs: Date.now() + IDEMPOTENCY_TTL_MS,
        });
      }
      return originalJson(body);
    }) as typeof res.json;
    next();
  });

  app.use(express.json({ limit: '5mb' }));
}

/** Final Express error handler translating Zod, Multer and AppError failures into `{ error }` JSON. */
export const reportError: ErrorRequestHandler = (error: unknown, _req, res, next) => {
  if (res.headersSent) {
    next(error);
    return;
  }
  if (error instanceof ZodError) {
    const msg = error.issues.map(issue => `${issue.path.join('.') || '資料'}：${issue.message}`).join('；');
    res.status(422).json({ error: msg });
    return;
  }
  if (error instanceof multer.MulterError) {
    res.status(422).json({ error: error.code === 'LIMIT_FILE_SIZE' ? '單檔大小超過 50 MB 上限' : error.message });
    return;
  }
  if (error instanceof AppError) {
    res.status(error.status).json({ error: error.message, ...(error.details ?? {}) });
    return;
  }
  if (error instanceof SyntaxError && errorProperty(error, 'status') === 400) {
    res.status(400).json({ error: 'JSON 格式錯誤' });
    return;
  }
  const statusVal = errorProperty(error, 'status');
  const status = typeof statusVal === 'number' && statusVal >= 400 && statusVal < 600 ? statusVal : 500;
  res.status(status).json({ error: errorMessage(error, '伺服器內部錯誤') });
};
