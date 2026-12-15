/**
 * @file KumaNode HTTP server entrypoint: starts main server (`127.0.0.1:4886` by default, live rebind on remote toggle),
 * dedicated per-project Demo ports, runtime discovery file and graceful shutdown.
 */
import { realpathSync } from 'node:fs';
import { createServer } from 'node:http';
import type { Server } from 'node:http';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { nowIso } from '../shared/time.ts';
import { createApp } from './app.ts';
import { createServices } from './bootstrap/services.ts';
import {
  removeRuntimeDiscovery,
  resolveDataDirectory,
  resolvePort,
  writeRuntimeDiscovery,
} from './infra/env-config.ts';
import { configureLog, log } from './infra/log.ts';

/** Running KumaNode instance handle returned by `startServer`. */
export type RunningServer = {
  port: number;
  url: string;
  services: ReturnType<typeof createServices>;
  close: () => Promise<void>;
};

/** Starts KumaNode HTTP server and per-project Demo listeners. */
export async function startServer(options?: {
  port?: number;
  dataDirectory?: string;
  dbPath?: string;
  writeDiscovery?: boolean;
  enableDemoListeners?: boolean;
  enableBackupScheduler?: boolean;
  enableRulesAutoImport?: boolean;
  rulesAutoImportIntervalMs?: number;
  staticDir?: string;
  cliBundlePath?: string;
  remoteClientPath?: string;
}): Promise<RunningServer> {
  const dataDirectory = options?.dataDirectory ?? resolveDataDirectory();
  configureLog({ directory: join(dataDirectory, 'logs') });

  let activePort = options?.port ?? resolvePort();
  const services = createServices({
    dataDirectory,
    dbPath: options?.dbPath,
    getPort: () => activePort,
    enableDemoListeners: options?.enableDemoListeners ?? true,
    enableBackupScheduler: options?.enableBackupScheduler ?? true,
    enableRulesAutoImport: options?.enableRulesAutoImport ?? true,
    rulesAutoImportIntervalMs: options?.rulesAutoImportIntervalMs,
    cliBundlePath: options?.cliBundlePath,
    remoteClientPath: options?.remoteClientPath,
  });

  const app = createApp(services, { staticDir: options?.staticDir });
  let httpServer: Server | null = null;

  const listenOn = async (host: string, port: number): Promise<number> => {
    if (httpServer) {
      const prev = httpServer;
      httpServer = null;
      prev.closeAllConnections();
      await new Promise<void>(resolveClose => prev.close(() => resolveClose()));
    }
    const server = createServer(app);
    await new Promise<void>((resolveListen, rejectListen) => {
      server.once('error', rejectListen);
      server.listen(port, host, () => resolveListen());
    });
    const addr = server.address();
    if (addr && typeof addr === 'object') {
      activePort = addr.port;
    }
    httpServer = server;
    return activePort;
  };

  services.network.setRebindHandler(async nextConfig => {
    const nextHost = nextConfig.remoteEnabled ? '0.0.0.0' : '127.0.0.1';
    await listenOn(nextHost, activePort);
    await services.demos.rebindAll();
    log.announce('server.rebind', `KumaNode 已切換監聽位址至 ${nextHost}:${activePort}`);
  });

  const initialHost = services.network.getConfig().remoteEnabled ? '0.0.0.0' : '127.0.0.1';
  await listenOn(initialHost, activePort);
  await services.demos.startAllProjectServers();

  const url = `http://127.0.0.1:${activePort}`;
  if (options?.writeDiscovery ?? true) {
    writeRuntimeDiscovery({
      port: activePort,
      url,
      pid: process.pid,
      startedAt: nowIso(),
    });
  }

  log.announce('server.start', `KumaNode 運行於 ${url}（監聽 ${initialHost}:${activePort}）`, {
    dataDirectory,
    port: activePort,
  });

  const close = async () => {
    if (options?.writeDiscovery ?? true) removeRuntimeDiscovery(process.pid);
    if (httpServer) {
      const target = httpServer;
      httpServer = null;
      target.closeAllConnections();
      await new Promise<void>(resolveClose => target.close(() => resolveClose()));
    }
    await services.close();
  };

  return { port: activePort, url, services, close };
}

/**
 * Compares by real path: Node resolves the main module through junctions/symlinks for `import.meta.url`
 * while `process.argv[1]` keeps the path as typed, so a launch via a junction would otherwise never start.
 */
function isMainModule(): boolean {
  const entry = process.argv[1];
  if (!entry) return false;
  const toRealPath = (path: string): string => {
    try {
      return realpathSync(path);
    } catch {
      return resolve(path);
    }
  };
  const self = toRealPath(fileURLToPath(import.meta.url));
  return toRealPath(resolve(entry)).toLowerCase() === self.toLowerCase();
}
if (isMainModule()) {
  startServer()
    .then(running => {
      const shutdown = () => {
        running
          .close()
          .then(() => process.exit(0))
          .catch(() => process.exit(1));
      };
      process.on('SIGINT', shutdown);
      process.on('SIGTERM', shutdown);
    })
    .catch(error => {
      log.error('server.boot', 'failed to start KumaNode', { error });
      process.exit(1);
    });
}
