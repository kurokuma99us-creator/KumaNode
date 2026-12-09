/**
 * @file Shared route helpers: request authentication extraction, path parameter validation and 50 MB upload middleware.
 */
import type { Request } from 'express';
import multer from 'multer';
import type { AuthIdentity } from '../../shared/domain/auth.ts';
import type { Services } from '../bootstrap/services.ts';
import { AppError } from '../core/errors.ts';
import { MAX_ASSET_BYTES } from '../domain/asset-service.ts';

/** Authenticates a request via `AuthService` against the server's active port. */
export function authenticate(req: Request, services: Services): AuthIdentity {
  return services.auth.authenticateRequest(req, services.getPort());
}

/** Reads a required non-empty route parameter safely under `noUncheckedIndexedAccess`. */
export function requireParam(req: Request, name: string): string {
  const raw = req.params[name];
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (!value?.trim()) throw new AppError(400, `缺少必要參數：${name}`);
  return value.trim();
}

/** In-memory multer uploader enforcing the 50 MB per-file limit. */
export const assetUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_ASSET_BYTES },
  // Browsers and Node's FormData send raw UTF-8 filenames; multer's latin1 default garbles Chinese names.
  defParamCharset: 'utf8',
});
