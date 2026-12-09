/**
 * @file Wires SQLite database, WorkspaceBus and all repositories into a single `Repositories` handle.
 */
import { join } from 'node:path';
import { AuthRepo } from './auth-repo.ts';
import { SqliteDatabase } from './database.ts';
import { MetaRepo } from './meta-repo.ts';
import { NodeRepo } from './node-repo.ts';
import { WorkspaceBus } from './workspace-bus.ts';
import { WritebackRepo } from './writeback-repo.ts';

/** All persistence repositories wired around one `SqliteDatabase` and `WorkspaceBus`. */
export type Repositories = {
  db: SqliteDatabase;
  bus: WorkspaceBus;
  auth: AuthRepo;
  nodes: NodeRepo;
  writebacks: WritebackRepo;
  meta: MetaRepo;
};

/** Opens the KumaNode database under `dataDirectory` (or `:memory:` for unit tests) and seeds the default owner. */
export function openRepositories(options: { dbPath?: string; dataDirectory: string }): Repositories {
  const dbPath = options.dbPath ?? join(options.dataDirectory, 'kumanode.sqlite');
  const db = new SqliteDatabase(dbPath, options.dataDirectory);
  const bus = new WorkspaceBus(db);
  const auth = new AuthRepo(db);
  const nodes = new NodeRepo(db, bus);
  const writebacks = new WritebackRepo(db, bus);
  const meta = new MetaRepo(db);
  auth.ensureDefaultOwner();
  return { db, bus, auth, nodes, writebacks, meta };
}
