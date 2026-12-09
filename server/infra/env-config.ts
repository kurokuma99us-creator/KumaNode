/**
 * @file Environment configuration, default ports and `~/.kumanode/runtime.json` local server discovery helpers.
 */
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { log } from './log.ts';

export const DEFAULT_PORT = 4886;
export const DEFAULT_DEMO_PORT_START = 4900;

/** Runtime discovery payload written for local `kn` CLI instances. */
export type RuntimeDiscoveryInfo = {
  port: number;
  url: string;
  pid: number;
  startedAt: string;
};

/** Resolves the server data directory (`KUMANODE_DATA` env or `<cwd>/data`). */
export function resolveDataDirectory(env: NodeJS.ProcessEnv = process.env): string {
  const custom = env.KUMANODE_DATA?.trim();
  return resolve(custom || join(process.cwd(), 'data'));
}

/** Resolves the HTTP listen port (`KUMANODE_PORT` env or `4886`). */
export function resolvePort(env: NodeJS.ProcessEnv = process.env): number {
  const raw = env.KUMANODE_PORT?.trim();
  if (!raw) return DEFAULT_PORT;
  const parsed = Number(raw);
  if (Number.isInteger(parsed) && parsed >= 1024 && parsed <= 65535) return parsed;
  log.warn('env-config.resolvePort', 'invalid KUMANODE_PORT; using default', { raw, fallback: DEFAULT_PORT });
  return DEFAULT_PORT;
}

/** Path to `~/.kumanode/runtime.json` (overridable via `KUMANODE_HOME` for isolated tests). */
export function runtimeFilePath(env: NodeJS.ProcessEnv = process.env): string {
  const base = env.KUMANODE_HOME?.trim() || join(homedir(), '.kumanode');
  return join(base, 'runtime.json');
}

/** Writes `~/.kumanode/runtime.json` atomically so local `kn` discovers the running server port. */
export function writeRuntimeDiscovery(info: RuntimeDiscoveryInfo, env: NodeJS.ProcessEnv = process.env): void {
  const target = runtimeFilePath(env);
  try {
    mkdirSync(join(target, '..'), { recursive: true });
    writeFileSync(target, `${JSON.stringify(info, null, 2)}\n`, 'utf8');
  } catch (error) {
    log.warn('env-config.writeRuntimeDiscovery', 'failed to write runtime.json', { target, error });
  }
}

/** Removes `~/.kumanode/runtime.json` if it belongs to this process. */
export function removeRuntimeDiscovery(pid: number = process.pid, env: NodeJS.ProcessEnv = process.env): void {
  const target = runtimeFilePath(env);
  try {
    const text = readFileSync(target, 'utf8');
    const parsed = JSON.parse(text) as Partial<RuntimeDiscoveryInfo>;
    if (parsed.pid !== pid) return;
    rmSync(target, { force: true });
  } catch (error) {
    log.debug('env-config.removeRuntimeDiscovery', 'runtime.json already absent or unreadable', { target, error });
  }
}
