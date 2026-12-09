/**
 * @file Repository for key-value server settings and multi-file rule storage (`rule_files`).
 */
import type { RuleFile } from '../../shared/domain/rules.ts';
import type { SqliteDatabase } from './database.ts';

type RawRow = Record<string, unknown>;

/** Persistence layer for settings and multi-file rule drafts. */
export class MetaRepo {
  private readonly database: SqliteDatabase;

  constructor(database: SqliteDatabase) {
    this.database = database;
  }

  getSetting(key: string): string | undefined {
    const row = this.database.db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as RawRow | undefined;
    return row ? String(row.value) : undefined;
  }

  setSetting(key: string, value: string): void {
    this.database.db
      .prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
      .run(key, value);
  }

  deleteSetting(key: string): void {
    this.database.db.prepare('DELETE FROM settings WHERE key = ?').run(key);
  }

  /** Lists all stored rule files for a scope (`common:<kind>` or `project:<projectId>`) sorted by path. */
  listRuleFiles(scope: string): RuleFile[] {
    const rows = this.database.db
      .prepare('SELECT path, content FROM rule_files WHERE scope = ? ORDER BY path ASC')
      .all(scope) as RawRow[];
    return rows.map(row => ({
      path: String(row.path),
      content: String(row.content ?? ''),
    }));
  }

  /** Inserts or updates one rule file within a scope. */
  upsertRuleFile(scope: string, file: RuleFile, updatedAt: string): void {
    this.database.db
      .prepare(
        `INSERT INTO rule_files (scope, path, content, updated_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(scope, path) DO UPDATE SET
           content = excluded.content,
           updated_at = excluded.updated_at`,
      )
      .run(scope, file.path, file.content, updatedAt);
  }

  /** Deletes one rule file within a scope. */
  deleteRuleFile(scope: string, path: string): void {
    this.database.db.prepare('DELETE FROM rule_files WHERE scope = ? AND path = ?').run(scope, path);
  }

  /** Replaces all rule files in a scope atomically. */
  replaceRuleFiles(scope: string, files: RuleFile[], updatedAt: string): void {
    this.database.transaction(() => {
      this.database.db.prepare('DELETE FROM rule_files WHERE scope = ?').run(scope);
      const stmt = this.database.db.prepare(
        'INSERT INTO rule_files (scope, path, content, updated_at) VALUES (?, ?, ?, ?)',
      );
      for (const file of files) {
        stmt.run(scope, file.path, file.content, updatedAt);
      }
    });
  }

  /** Deletes all rule files belonging to a scope (used when a project is deleted). */
  deleteRuleScope(scope: string): void {
    this.database.db.prepare('DELETE FROM rule_files WHERE scope = ?').run(scope);
  }
}
