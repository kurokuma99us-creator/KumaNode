/**
 * @file Public `kn` CLI, install-script, manifest and Windows remote workbench download routes. They serve program
 * code only, no workspace data, so they need no token (a fresh machine has none yet); the global Host allowlist still
 * applies.
 */
import { Router } from 'express';
import type { Request } from 'express';
import type { Services } from '../bootstrap/services.ts';
import { AppError } from '../core/errors.ts';
import {
  buildCliManifest,
  buildPowerShellInstaller,
  buildShellInstaller,
  isCliBundleAvailable,
  isRegularFile,
  requestOrigin,
} from '../domain/cli-install.ts';

function originOf(req: Request): string {
  return requestOrigin({
    host: req.headers.host,
    forwardedProto: req.headers['x-forwarded-proto'],
    protocol: req.protocol,
  });
}

/** Creates the router for `/api/cli/{manifest,kn.mjs,install.ps1,install.sh,KumaNodeRemote.exe}`. */
export function createCliRouter(services: Services): Router {
  const router = Router();

  const requireBundle = () => {
    if (!isCliBundleAvailable(services.cliBundlePath)) {
      throw new AppError(404, '伺服器尚未建置 kn 指令，請在伺服器上執行 npm run build:cli');
    }
  };

  router.get('/api/cli/manifest', (_req, res) => {
    res.json(buildCliManifest(services.cliBundlePath, services.remoteClientPath));
  });

  router.get('/api/cli/KumaNodeRemote.exe', (_req, res) => {
    if (!isRegularFile(services.remoteClientPath)) {
      throw new AppError(404, '伺服器尚未建置遠端工作檯，請在伺服器上執行 npm run build:remote');
    }
    res.set({
      'Content-Type': 'application/octet-stream',
      'Content-Disposition': 'attachment; filename="KumaNodeRemote.exe"',
    });
    res.sendFile(services.remoteClientPath);
  });

  router.get('/api/cli/kn.mjs', (_req, res) => {
    requireBundle();
    res.set({
      'Content-Type': 'text/javascript; charset=utf-8',
      'Content-Disposition': 'attachment; filename="kn.mjs"',
    });
    res.sendFile(services.cliBundlePath);
  });

  router.get('/api/cli/install.ps1', (req, res) => {
    requireBundle();
    res.type('text/plain; charset=utf-8').send(buildPowerShellInstaller(originOf(req)));
  });

  router.get('/api/cli/install.sh', (req, res) => {
    requireBundle();
    res.type('text/plain; charset=utf-8').send(buildShellInstaller(originOf(req)));
  });

  return router;
}
