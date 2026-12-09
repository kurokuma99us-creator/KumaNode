/**
 * @file Loopback-issued browser tokens: tagged `origin: 'loopback'`, pruned once idle, revocable all at once, and
 * migrated from v4 databases by label; explicitly issued tokens are never touched.
 */
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { LOOPBACK_TOKEN_IDLE_DAYS } from '../shared/domain/auth.ts';
import { openRepositories } from '../server/db/index.ts';
import { CURRENT_SCHEMA_VERSION } from '../server/db/schema.ts';
import { startServer } from '../server/index.ts';

const DAY_MS = 24 * 60 * 60 * 1000;

function extractCookie(res: Response): string {
  return (res.headers.get('set-cookie') ?? '').split(';')[0] ?? '';
}

test('loopback browser tokens: tagged, pruned when idle, revoke-all keeps issued tokens', async () => {
  const dataDir = mkdtempSync(join(tmpdir(), 'kn-loopback-tokens-'));
  const running = await startServer({
    port: 0,
    dataDirectory: dataDir,
    writeDiscovery: false,
    enableDemoListeners: false,
    enableBackupScheduler: false,
  });
  try {
    const base = running.url;
    const { auth } = running.services;
    const owner = auth.getDefaultOwner();
    const cli = auth.issueToken({ memberId: owner.id, kind: 'cli', label: 'my-cli' });
    const paired = auth.issueToken({ memberId: owner.id, kind: 'browser', label: '本機瀏覽器' });
    assert.equal(cli.token.origin, 'issued');
    assert.equal(paired.token.origin, 'issued');

    // Three fresh cookie jars → three loopback tokens; a returning cookie is reused.
    const boot = () => fetch(`${base}/api/auth/local-session`, { method: 'POST', headers: { Origin: base } });
    const first = extractCookie(await boot());
    await boot();
    await boot();
    const reuse = await fetch(`${base}/api/auth/local-session`, {
      method: 'POST',
      headers: { Origin: base, Cookie: first },
    });
    assert.equal(reuse.headers.get('set-cookie'), null);
    const loopback = () => auth.listTokens().filter(t => t.origin === 'loopback');
    assert.equal(loopback().length, 3);

    // Nothing is idle yet; jumping past the idle window prunes only loopback tokens.
    assert.equal(auth.pruneIdleLoopbackTokens(), 0);
    assert.equal(auth.pruneIdleLoopbackTokens(Date.now() + (LOOPBACK_TOKEN_IDLE_DAYS + 1) * DAY_MS), 3);
    assert.deepEqual(
      auth
        .listTokens()
        .map(t => t.id)
        .sort(),
      [cli.token.id, paired.token.id].sort(),
    );

    // Revoke-all via the owner route removes loopback tokens and leaves explicitly issued ones.
    const again = extractCookie(await boot());
    await boot();
    const revoke = await fetch(`${base}/api/tokens/loopback`, {
      method: 'DELETE',
      headers: { Origin: base, Cookie: again },
    });
    assert.equal(revoke.status, 200);
    assert.deepEqual(await revoke.json(), { revoked: 2 });
    assert.equal(loopback().length, 0);
    assert.equal(auth.listTokens().length, 2);

    // The revoked browser simply gets a new cookie on its next bootstrap.
    const reissued = await fetch(`${base}/api/auth/local-session`, {
      method: 'POST',
      headers: { Origin: base, Cookie: again },
    });
    assert.ok(extractCookie(reissued).startsWith('kn_session='));
    assert.equal(loopback().length, 1);
  } finally {
    await running.close();
    rmSync(dataDir, { recursive: true, force: true });
  }
});

test('sqlite migration v4 → v5: owner 本機瀏覽器 browser tokens become loopback, others stay issued', () => {
  const dir = mkdtempSync(join(tmpdir(), 'kn-v4-migrate-'));
  const dbPath = join(dir, 'kumanode.sqlite');
  try {
    const v4 = new DatabaseSync(dbPath);
    v4.exec(`
      CREATE TABLE members (id TEXT PRIMARY KEY, name TEXT NOT NULL, role TEXT NOT NULL, created_at TEXT NOT NULL, disabled_at TEXT);
      CREATE TABLE access_tokens (id TEXT PRIMARY KEY, member_id TEXT NOT NULL REFERENCES members(id) ON DELETE CASCADE, kind TEXT NOT NULL, label TEXT NOT NULL, hash TEXT NOT NULL UNIQUE, created_at TEXT NOT NULL, last_used_at TEXT);
      INSERT INTO members (id, name, role, created_at) VALUES ('m-owner', '擁有者', 'owner', '2026-01-01T00:00:00Z');
      INSERT INTO members (id, name, role, created_at) VALUES ('m-mate', '隊友', 'member', '2026-01-01T00:00:00Z');
      INSERT INTO access_tokens VALUES ('t-local', 'm-owner', 'browser', '本機瀏覽器', 'h1', '2026-01-01T00:00:00Z', NULL);
      INSERT INTO access_tokens VALUES ('t-phone', 'm-owner', 'browser', '手機', 'h2', '2026-01-01T00:00:00Z', NULL);
      INSERT INTO access_tokens VALUES ('t-cli', 'm-owner', 'cli', '本機瀏覽器', 'h3', '2026-01-01T00:00:00Z', NULL);
      INSERT INTO access_tokens VALUES ('t-mate', 'm-mate', 'browser', '本機瀏覽器', 'h4', '2026-01-01T00:00:00Z', NULL);
      PRAGMA user_version = 4;
    `);
    v4.close();

    const repos = openRepositories({ dataDirectory: dir, dbPath });
    try {
      assert.equal(Number(repos.db.db.prepare('PRAGMA user_version').get()?.user_version), CURRENT_SCHEMA_VERSION);
      const origins = Object.fromEntries(repos.auth.listPublicTokens().map(t => [t.id, t.origin]));
      assert.deepEqual(origins, { 't-local': 'loopback', 't-phone': 'issued', 't-cli': 'issued', 't-mate': 'issued' });
    } finally {
      repos.db.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
