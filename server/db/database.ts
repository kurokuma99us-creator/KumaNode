/**
 * @file SQLite wrapper (`node:sqlite`, WAL, foreign keys on) with nested-safe transactions and `VACUUM INTO` backup.
 */
import { existsSync, mkdirSync, renameSync, rmSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { log } from '../infra/log.ts';
import { applySchema, CURRENT_SCHEMA_VERSION, migrateSchema } from './schema.ts';

function checkDatabaseVersion(dbPath: string): void {
  if (dbPath === ':memory:' || !existsSync(dbPath)) return;
  let probe: DatabaseSync | undefined;
  let unversioned = false;
  let version = 0;
  try {
    probe = new DatabaseSync(dbPath);
    version = Number(probe.prepare('PRAGMA user_version').get()?.user_version ?? 0);
    if (version > CURRENT_SCHEMA_VERSION) {
      throw new Error(
        `資料庫版本 ${version} 高於目前 KumaNode 支援的版本 ${CURRENT_SCHEMA_VERSION}，請更新 KumaNode（${dbPath}）`,
      );
    }
    if (version >= 1) return;
    const existing = probe
      .prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' LIMIT 1")
      .get();
    unversioned = !!existing;
    if (unversioned) probe.exec('PRAGMA wal_checkpoint(TRUNCATE)');
  } finally {
    probe?.close();
  }
  if (!unversioned) return;
  const backup = `${dbPath}.v${version}.bak`;
  rmSync(backup, { force: true });
  renameSync(dbPath, backup);
  for (const suffix of ['-wal', '-shm']) rmSync(dbPath + suffix, { force: true });
  log.warn('database.checkDatabaseVersion', 'unversioned database backed up and recreated', { version, backup });
}

/** Nested-safe SQLite database facade shared across all repositories. */
export class SqliteDatabase {
  readonly db: DatabaseSync;
  readonly path: string;
  readonly dataDirectory: string;
  private txDepth = 0;
  private txUndo: (() => void)[] = [];
  private txAfterCommit: (() => void)[] = [];
  private txOnRollback: (() => void)[] = [];

  constructor(dbPath: string, dataDirectory?: string) {
    this.path = dbPath === ':memory:' ? dbPath : resolve(dbPath);
    this.dataDirectory = dataDirectory
      ? resolve(dataDirectory)
      : dbPath === ':memory:'
        ? process.cwd()
        : dirname(this.path);
    if (this.path !== ':memory:') {
      mkdirSync(dirname(this.path), { recursive: true });
      checkDatabaseVersion(this.path);
    }
    mkdirSync(this.dataDirectory, { recursive: true });
    this.db = new DatabaseSync(this.path);
    this.db.exec('PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 4000; PRAGMA foreign_keys = ON');
    const version = Number(this.db.prepare('PRAGMA user_version').get()?.user_version ?? 0);
    if (version === 0) {
      applySchema(this.db);
    } else if (version < CURRENT_SCHEMA_VERSION) {
      migrateSchema(this.db, version);
    }
  }

  get inTransaction(): boolean {
    return this.txDepth > 0;
  }

  registerUndo(undo: () => void): void {
    if (this.txDepth > 0) this.txUndo.push(undo);
  }

  afterCommit(hook: () => void): void {
    if (this.txDepth > 0) {
      this.txAfterCommit.push(hook);
      return;
    }
    hook();
  }

  onRollback(hook: () => void): void {
    if (this.txDepth > 0) this.txOnRollback.push(hook);
  }

  transaction<T>(execute: () => T): T {
    if (this.txDepth > 0) return execute();
    this.db.exec('BEGIN IMMEDIATE');
    this.txDepth++;
    let result: T;
    let commitHooks: (() => void)[] = [];
    try {
      result = execute();
      this.db.exec('COMMIT');
      commitHooks = this.txAfterCommit.splice(0);
      this.txUndo.length = 0;
      this.txOnRollback.length = 0;
    } catch (error) {
      const rollbackHooks = this.txOnRollback.splice(0);
      const undoCallbacks = this.txUndo.splice(0).reverse();
      this.txAfterCommit.length = 0;
      try {
        this.db.exec('ROLLBACK');
      } catch (rbErr) {
        log.warn('database.transaction', 'rollback failed', { error: rbErr });
      }
      for (const hook of rollbackHooks) {
        try {
          hook();
        } catch (hookErr) {
          log.warn('database.transaction', 'onRollback hook failed', { error: hookErr });
        }
      }
      for (const undo of undoCallbacks) {
        try {
          undo();
        } catch (undoErr) {
          log.warn('database.transaction', 'undo callback failed', { error: undoErr });
        }
      }
      throw error;
    } finally {
      this.txDepth--;
    }
    for (const hook of commitHooks) hook();
    return result;
  }

  /** Creates a consistent offline SQLite snapshot via `VACUUM INTO`. */
  vacuumInto(targetFile: string): void {
    mkdirSync(dirname(targetFile), { recursive: true });
    rmSync(targetFile, { force: true });
    const escaped = targetFile.replace(/'/g, "''");
    this.db.exec(`VACUUM INTO '${escaped}'`);
  }

  close(): void {
    this.db.close();
  }
}
