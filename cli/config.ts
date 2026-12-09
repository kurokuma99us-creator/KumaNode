/**
 * @file CLI error model with standardized exit codes (0 ok, 1 error, 2 unreachable, 3 wait timeout, 4 auth) and
 * `~/.kumanode/` config, runtime discovery and remote asset cache paths.
 */
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

export const EXIT_OK = 0;
export const EXIT_ERROR = 1;
export const EXIT_UNREACHABLE = 2;
export const EXIT_WAIT_TIMEOUT = 3;
export const EXIT_AUTH = 4;

export const SERVER_UNREACHABLE_MESSAGE = 'KumaNode 伺服器未啟動或無法連線，請停止目前工作並告知使用者';

/** Typed CLI error mapped directly to process exit code. */
export class CliError extends Error {
  readonly exitCode: number;

  constructor(exitCode: number, message: string) {
    super(message);
    this.name = 'CliError';
    this.exitCode = exitCode;
  }
}

export type CliSavedConfig = {
  url: string;
  token: string;
};

/** Base directory for `~/.kumanode` (overridable via `KUMANODE_HOME` for tests). */
export function knHomeDir(env: NodeJS.ProcessEnv = process.env): string {
  return env.KUMANODE_HOME?.trim() || join(homedir(), '.kumanode');
}

export function configFilePath(env: NodeJS.ProcessEnv = process.env): string {
  return join(knHomeDir(env), 'config.json');
}

export function runtimeFilePath(env: NodeJS.ProcessEnv = process.env): string {
  return join(knHomeDir(env), 'runtime.json');
}

export function assetCacheRoot(env: NodeJS.ProcessEnv = process.env): string {
  return join(knHomeDir(env), 'cache');
}

export function loadSavedConfig(env: NodeJS.ProcessEnv = process.env): CliSavedConfig | null {
  const file = configFilePath(env);
  if (!existsSync(file)) return null;
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8')) as Partial<CliSavedConfig>;
    if (typeof parsed.url === 'string' && parsed.url.trim()) {
      return {
        url: parsed.url.trim().replace(/\/+$/, ''),
        token: typeof parsed.token === 'string' ? parsed.token : '',
      };
    }
    return null;
  } catch {
    return null;
  }
}

export function saveConfig(config: CliSavedConfig, env: NodeJS.ProcessEnv = process.env): void {
  const file = configFilePath(env);
  mkdirSync(knHomeDir(env), { recursive: true });
  writeFileSync(
    file,
    `${JSON.stringify({ url: config.url.replace(/\/+$/, ''), token: config.token }, null, 2)}\n`,
    'utf8',
  );
}

export function clearConfig(env: NodeJS.ProcessEnv = process.env): void {
  rmSync(configFilePath(env), { force: true });
}

/** Resolves server URL and optional Bearer token using strict priority order. */
export function resolveConnection(env: NodeJS.ProcessEnv = process.env): { url: string; token?: string } {
  const saved = loadSavedConfig(env);
  const envUrl = env.KN_URL?.trim().replace(/\/+$/, '');
  const envToken = env.KN_TOKEN?.trim();

  if (envUrl) {
    return { url: envUrl, ...(envToken ? { token: envToken } : saved?.token ? { token: saved.token } : {}) };
  }
  if (saved) {
    return { url: saved.url, ...(envToken ? { token: envToken } : saved.token ? { token: saved.token } : {}) };
  }
  const rtFile = runtimeFilePath(env);
  if (existsSync(rtFile)) {
    try {
      const rt = JSON.parse(readFileSync(rtFile, 'utf8')) as { url?: string; port?: number };
      if (typeof rt.url === 'string' && rt.url.trim()) {
        return { url: rt.url.trim().replace(/\/+$/, ''), ...(envToken ? { token: envToken } : {}) };
      }
      if (typeof rt.port === 'number') {
        return { url: `http://127.0.0.1:${rt.port}`, ...(envToken ? { token: envToken } : {}) };
      }
    } catch {
      // Fall through to default local URL
    }
  }
  return { url: 'http://127.0.0.1:4886', ...(envToken ? { token: envToken } : {}) };
}
