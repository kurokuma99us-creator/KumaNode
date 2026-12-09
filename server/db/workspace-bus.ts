/**
 * @file In-process event bus assigning monotonic versions to SSE workspace patches after transaction commit.
 */
import { EventEmitter } from 'node:events';
import type { WorkspacePatch } from '../../shared/domain/platform.ts';
import type { SqliteDatabase } from './database.ts';

type WithoutVersion<T> = T extends { version: number } ? Omit<T, 'version'> : never;
export type WorkspaceChange = WithoutVersion<WorkspacePatch>;

/** Publishes transaction-safe incremental patches to SSE subscribers. */
export class WorkspaceBus {
  readonly changes = new EventEmitter().setMaxListeners(0);
  workspaceVersion = 0;
  private readonly database: SqliteDatabase;
  private pending: WorkspaceChange[] = [];
  private flushScheduled = false;

  constructor(database: SqliteDatabase) {
    this.database = database;
  }

  queuePatch(patch: WorkspaceChange): void {
    if (this.database.inTransaction) {
      this.pending.push(patch);
      if (!this.flushScheduled) {
        this.flushScheduled = true;
        this.database.afterCommit(() => {
          this.flushScheduled = false;
          for (const item of this.pending.splice(0)) {
            this.publish(item);
          }
        });
        this.database.onRollback(() => {
          this.flushScheduled = false;
          this.pending.length = 0;
        });
      }
      return;
    }
    this.publish(patch);
  }

  private publish(change: WorkspaceChange): void {
    const versioned = { ...change, version: ++this.workspaceVersion } as WorkspacePatch;
    this.changes.emit('patch', versioned);
  }
}
