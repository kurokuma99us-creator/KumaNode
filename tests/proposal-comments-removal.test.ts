/**
 * @file Proposal discussion comments were removed: the v6 migration drops stored comments from every version
 * and leaves the rest of the version untouched.
 */
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { openRepositories } from '../server/db/index.ts';
import { CURRENT_SCHEMA_VERSION } from '../server/db/schema.ts';

test('sqlite migration v5 → v6: stored proposal comments are removed, other version fields stay', () => {
  const dir = mkdtempSync(join(tmpdir(), 'kn-v5-migrate-'));
  const dbPath = join(dir, 'kumanode.sqlite');
  const withComments = JSON.stringify([
    {
      version: 1,
      summary: '摘要',
      state: 'changes',
      decision: '請改',
      comments: [{ id: 'c1', text: '舊留言', time: 't', memberId: 'm' }],
    },
    { version: 2, summary: '摘要 2', state: 'pending', decision: '', comments: [] },
  ]);
  const withoutComments = JSON.stringify([{ version: 1, summary: '無留言', state: 'pending', decision: '' }]);
  try {
    const v5 = new DatabaseSync(dbPath);
    v5.exec(`
      CREATE TABLE proposals (id TEXT PRIMARY KEY, project_id TEXT NOT NULL, node_id TEXT NOT NULL, kind TEXT NOT NULL, title TEXT NOT NULL, versions_json TEXT NOT NULL DEFAULT '[]', revision INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
      CREATE TABLE members (id TEXT PRIMARY KEY, name TEXT NOT NULL, role TEXT NOT NULL, created_at TEXT NOT NULL, disabled_at TEXT);
      PRAGMA user_version = 5;
    `);
    const row = (id: string, json: string) =>
      `INSERT INTO proposals (id, project_id, node_id, kind, title, versions_json, created_at, updated_at) VALUES ('${id}', 'p', 'n', 'plan', '計畫', '${json}', 't', 't');`;
    v5.exec([row('with', withComments), row('without', withoutComments), row('broken', 'not json')].join('\n'));
    v5.close();

    const repos = openRepositories({ dataDirectory: dir, dbPath });
    try {
      assert.equal(Number(repos.db.db.prepare('PRAGMA user_version').get()?.user_version), CURRENT_SCHEMA_VERSION);
      const raw = (id: string) =>
        String(repos.db.db.prepare('SELECT versions_json FROM proposals WHERE id = ?').get(id)?.versions_json);
      assert.deepEqual(JSON.parse(raw('with')), [
        { version: 1, summary: '摘要', state: 'changes', decision: '請改' },
        { version: 2, summary: '摘要 2', state: 'pending', decision: '' },
      ]);
      assert.equal(raw('without'), withoutComments);
      assert.equal(raw('broken'), 'not json');
    } finally {
      repos.db.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
