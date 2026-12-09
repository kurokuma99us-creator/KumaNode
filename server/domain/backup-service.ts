/**
 * @file Scheduled and on-demand `VACUUM INTO` database + incremental asset backups with retention pruning and
 * 3-day stale warning status.
 */
import { copyFileSync, existsSync, mkdirSync, readdirSync, rmSync, statSync } from 'node:fs';
import { join, parse, resolve } from 'node:path';
import type { BackupConfig, BackupStatus } from '../../shared/domain/platform.ts';
import { errorMessage, errorProperty } from '../../shared/error-message.ts';
import { nowIso } from '../../shared/time.ts';
import { AppError } from '../core/errors.ts';
import type { Repositories } from '../db/index.ts';
import { log } from '../infra/log.ts';

const BACKUP_CONFIG_KEY = 'backup:config';
const BACKUP_STATE_KEY = 'backup:state';
const WARNING_THRESHOLD_MS = 3 * 24 * 60 * 60 * 1000;
const SCHEDULER_TICK_MS = 15 * 60_000;
/** First retry delay after a failed scheduled backup; doubles per consecutive failure, capped at `intervalHours`. */
const RETRY_BASE_MS = 30 * 60_000;
const MAX_REPORTED_COPY_FAILURES = 5;

type PersistedBackupState = {
  lastSuccessAt: string | null;
  lastError: string | null;
  lastBackupPath: string | null;
};

function defaultBackupConfig(): BackupConfig {
  return {
    directory: '',
    intervalHours: 24,
    retentionCount: 14,
    includeDemos: false,
  };
}

type CopyFailure = { path: string; message: string };

function isDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

/**
 * Ensures `dir` exists. Some network mounts (e.g. WinFsp/RaiDrive) intermittently reject `mkdir` on a folder that
 * already exists with EPERM; an existing directory is therefore accepted regardless of the mkdir error.
 */
function ensureDirectory(dir: string): void {
  try {
    mkdirSync(dir, { recursive: true });
  } catch (error) {
    if (isDirectory(dir)) return;
    throw error;
  }
}

/**
 * Copies files missing from `destDir`. A failing folder or file is recorded and skipped so one bad entry never aborts
 * the whole backup; the next run retries whatever is still missing.
 */
function copyTreeIncremental(srcDir: string, destDir: string, failures: CopyFailure[]): void {
  if (!existsSync(srcDir)) return;
  try {
    ensureDirectory(destDir);
  } catch (error) {
    failures.push({ path: destDir, message: errorMessage(error) });
    return;
  }
  for (const entry of readdirSync(srcDir, { withFileTypes: true })) {
    const srcPath = join(srcDir, entry.name);
    const destPath = join(destDir, entry.name);
    if (entry.isDirectory()) {
      copyTreeIncremental(srcPath, destPath, failures);
    } else if (entry.isFile() && !existsSync(destPath)) {
      try {
        copyFileSync(srcPath, destPath);
      } catch (error) {
        failures.push({ path: destPath, message: errorMessage(error) });
      }
    }
  }
}

/** Turns a failure to create the backup target into an actionable message (unmounted drive, permissions). */
function describeTargetError(targetRoot: string, error: unknown): string {
  const code = errorProperty(error, 'code');
  const codeText = typeof code === 'string' ? `（${code}）` : '';
  const driveRoot = parse(targetRoot).root;
  if (driveRoot && !existsSync(driveRoot)) {
    return `無法存取備份目錄 ${targetRoot}：${driveRoot} 不存在或尚未掛載${codeText}`;
  }
  if (code === 'EPERM' || code === 'EACCES') {
    return `無法存取備份目錄 ${targetRoot}：沒有寫入權限${codeText}`;
  }
  return `無法存取備份目錄 ${targetRoot}：${errorMessage(error)}`;
}

function summarizeCopyFailures(failures: CopyFailure[]): string {
  const shown = failures
    .slice(0, MAX_REPORTED_COPY_FAILURES)
    .map(f => `${f.path}（${f.message}）`)
    .join('；');
  const more = failures.length > MAX_REPORTED_COPY_FAILURES ? ` 等 ${failures.length} 項` : '';
  return `資料庫已備份，但 ${failures.length} 個檔案或資料夾未能複製，下次備份會重試：${shown}${more}`;
}

function stampForDir(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
}

/** Manages server backup configuration, scheduled snapshots, retention pruning and warning computation. */
export class BackupService {
  private readonly repos: Repositories;
  private timer: ReturnType<typeof setInterval> | null = null;
  /** In-memory scheduler backoff: consecutive scheduled failures and the earliest next attempt (epoch ms). */
  private consecutiveFailures = 0;
  private nextRetryAtMs = 0;

  constructor(repos: Repositories) {
    this.repos = repos;
  }

  getConfig(): BackupConfig {
    const raw = this.repos.meta.getSetting(BACKUP_CONFIG_KEY);
    if (!raw) return defaultBackupConfig();
    try {
      const parsed = JSON.parse(raw) as Partial<BackupConfig>;
      return {
        directory: typeof parsed.directory === 'string' ? parsed.directory : '',
        intervalHours:
          typeof parsed.intervalHours === 'number' && parsed.intervalHours >= 1 ? parsed.intervalHours : 24,
        retentionCount:
          typeof parsed.retentionCount === 'number' && parsed.retentionCount >= 1 ? parsed.retentionCount : 14,
        includeDemos: Boolean(parsed.includeDemos),
      };
    } catch {
      return defaultBackupConfig();
    }
  }

  private getState(): PersistedBackupState {
    const raw = this.repos.meta.getSetting(BACKUP_STATE_KEY);
    if (!raw) return { lastSuccessAt: null, lastError: null, lastBackupPath: null };
    try {
      const parsed = JSON.parse(raw) as Partial<PersistedBackupState>;
      return {
        lastSuccessAt: typeof parsed.lastSuccessAt === 'string' ? parsed.lastSuccessAt : null,
        lastError: typeof parsed.lastError === 'string' ? parsed.lastError : null,
        lastBackupPath: typeof parsed.lastBackupPath === 'string' ? parsed.lastBackupPath : null,
      };
    } catch {
      return { lastSuccessAt: null, lastError: null, lastBackupPath: null };
    }
  }

  private saveState(state: PersistedBackupState): void {
    this.repos.meta.setSetting(BACKUP_STATE_KEY, JSON.stringify(state));
  }

  getStatus(): BackupStatus {
    const config = this.getConfig();
    const state = this.getState();
    let warning: string | null = null;
    if (!config.directory.trim()) {
      warning = '尚未設定備份目錄，資料目前僅存於單機硬碟';
    } else if (!state.lastSuccessAt) {
      warning = '已設定備份目錄，但尚未執行過成功備份';
    } else if (Date.now() - Date.parse(state.lastSuccessAt) > WARNING_THRESHOLD_MS) {
      warning = '已超過 3 天沒有成功備份，請檢查備份設定';
    } else if (state.lastError) {
      warning = state.lastError.startsWith('資料庫已備份') ? state.lastError : `最近一次備份失敗：${state.lastError}`;
    }
    return {
      config,
      lastSuccessAt: state.lastSuccessAt,
      lastError: state.lastError,
      lastBackupPath: state.lastBackupPath,
      warning,
    };
  }

  updateConfig(config: BackupConfig): BackupStatus {
    const cleaned: BackupConfig = {
      directory: config.directory.trim(),
      intervalHours: Math.max(1, Math.min(720, Math.round(config.intervalHours))),
      retentionCount: Math.max(1, Math.min(365, Math.round(config.retentionCount))),
      includeDemos: Boolean(config.includeDemos),
    };
    this.repos.meta.setSetting(BACKUP_CONFIG_KEY, JSON.stringify(cleaned));
    const status = this.getStatus();
    this.repos.bus.queuePatch({ kind: 'backup', backup: status });
    return status;
  }

  /**
   * Runs an immediate consistent backup (`VACUUM INTO` + incremental assets copy + pruning). Asset copy problems are
   * reported in `lastError` without failing the backup; a failed snapshot folder is removed so it never piles up.
   */
  runBackupNow(overrideDir?: string): BackupStatus {
    const config = this.getConfig();
    const targetRoot = (overrideDir ?? config.directory).trim();
    if (!targetRoot) {
      throw new AppError(422, '請先在系統設定指定備份目錄');
    }
    const resolvedRoot = resolve(targetRoot);
    const snapshotDir = join(resolvedRoot, `kn-backup-${stampForDir(new Date())}`);
    let snapshotCreated = false;
    const copyFailures: CopyFailure[] = [];
    try {
      try {
        ensureDirectory(snapshotDir);
      } catch (error) {
        throw new Error(describeTargetError(resolvedRoot, error), { cause: error });
      }
      snapshotCreated = true;
      this.repos.db.vacuumInto(join(snapshotDir, 'kumanode.sqlite'));
    } catch (error) {
      if (snapshotCreated) this.removeFailedSnapshot(snapshotDir);
      this.recordFailure(snapshotDir, error);
    }

    copyTreeIncremental(join(this.repos.db.dataDirectory, 'assets'), join(resolvedRoot, 'assets'), copyFailures);
    if (config.includeDemos) {
      copyTreeIncremental(join(this.repos.db.dataDirectory, 'demos'), join(resolvedRoot, 'demos'), copyFailures);
    }
    try {
      this.pruneOldSnapshots(resolvedRoot, config.retentionCount);
    } catch (error) {
      log.warn('backup.prune', 'old snapshots could not be pruned', { rootDir: resolvedRoot, error });
    }

    const lastError = copyFailures.length > 0 ? summarizeCopyFailures(copyFailures) : null;
    this.saveState({ lastSuccessAt: nowIso(), lastError, lastBackupPath: snapshotDir });
    this.consecutiveFailures = 0;
    this.nextRetryAtMs = 0;
    if (copyFailures.length > 0) {
      log.warn('backup.run', 'backup completed with copy failures', {
        snapshotDir,
        failureCount: copyFailures.length,
        failures: copyFailures.slice(0, MAX_REPORTED_COPY_FAILURES),
      });
    } else {
      log.info('backup.run', 'backup completed', { snapshotDir });
    }
    const status = this.getStatus();
    this.repos.bus.queuePatch({ kind: 'backup', backup: status });
    return status;
  }

  private removeFailedSnapshot(snapshotDir: string): void {
    try {
      rmSync(snapshotDir, { recursive: true, force: true });
    } catch (error) {
      log.warn('backup.run', 'failed snapshot folder could not be removed', { snapshotDir, error });
    }
  }

  private recordFailure(snapshotDir: string, error: unknown): never {
    const message = errorMessage(error, '備份失敗');
    const prev = this.getState();
    this.saveState({ ...prev, lastError: message });
    log.error('backup.run', 'backup failed', { snapshotDir, error });
    const status = this.getStatus();
    this.repos.bus.queuePatch({ kind: 'backup', backup: status });
    throw new AppError(500, `備份失敗：${message}`);
  }

  private pruneOldSnapshots(rootDir: string, keepCount: number): void {
    if (!existsSync(rootDir)) return;
    const dirs = readdirSync(rootDir)
      .filter(name => /^kn-backup-\d{8}-\d{6}$/.test(name))
      .map(name => {
        const full = join(rootDir, name);
        return { name, full, mtimeMs: statSync(full).mtimeMs };
      })
      .sort((a, b) => b.mtimeMs - a.mtimeMs);
    for (const stale of dirs.slice(keepCount)) {
      rmSync(stale.full, { recursive: true, force: true });
    }
  }

  /** Starts a periodic background check (every 15 minutes) that runs backups when `intervalHours` has elapsed. */
  startScheduler(): void {
    if (this.timer) return;
    this.timer = setInterval(() => this.runScheduledTick(), SCHEDULER_TICK_MS);
    this.timer.unref();
  }

  /**
   * One scheduler check: backs up when due, and after a failure waits 30 min, 1 h, 2 h… (capped at `intervalHours`)
   * instead of retrying on every tick. Returns whether a backup was attempted.
   */
  runScheduledTick(nowMs: number = Date.now()): boolean {
    const config = this.getConfig();
    if (!config.directory.trim()) return false;
    const state = this.getState();
    const dueMs = config.intervalHours * 3600_000;
    const due = !state.lastSuccessAt || nowMs - Date.parse(state.lastSuccessAt) >= dueMs;
    if (!due || nowMs < this.nextRetryAtMs) return false;
    try {
      this.runBackupNow();
    } catch {
      this.consecutiveFailures += 1;
      const delayMs = Math.min(dueMs, RETRY_BASE_MS * 2 ** (this.consecutiveFailures - 1));
      this.nextRetryAtMs = nowMs + delayMs;
      log.warn('backup.scheduler', 'scheduled backup failed; retry postponed', {
        consecutiveFailures: this.consecutiveFailures,
        nextRetryAt: new Date(this.nextRetryAtMs).toISOString(),
      });
    }
    return true;
  }

  stopScheduler(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }
}
