/**
 * @file Backup resilience: per-file copy failures do not abort a backup, failed snapshots are removed, unreachable
 * targets get an actionable message, and the scheduler backs off after failures instead of retrying every tick.
 */
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { openRepositories } from '../server/db/index.ts';
import { BackupService } from '../server/domain/backup-service.ts';

function setup() {
  const dataDir = mkdtempSync(join(tmpdir(), 'kn-backup-res-data-'));
  const backupDir = mkdtempSync(join(tmpdir(), 'kn-backup-res-target-'));
  const repos = openRepositories({ dataDirectory: dataDir });
  const service = new BackupService(repos);
  const cleanup = () => {
    repos.db.close();
    rmSync(dataDir, { recursive: true, force: true });
    rmSync(backupDir, { recursive: true, force: true });
  };
  return { dataDir, backupDir, repos, service, cleanup };
}

function snapshots(dir: string): string[] {
  return readdirSync(dir).filter(name => name.startsWith('kn-backup-'));
}

test('a folder that cannot be copied is reported but the backup still succeeds', () => {
  const { dataDir, backupDir, service, cleanup } = setup();
  try {
    mkdirSync(join(dataDir, 'assets', 'proj-a'), { recursive: true });
    mkdirSync(join(dataDir, 'assets', 'proj-b'), { recursive: true });
    writeFileSync(join(dataDir, 'assets', 'proj-a', 'a.png'), 'a');
    writeFileSync(join(dataDir, 'assets', 'proj-b', 'b.png'), 'b');
    // A plain file where the proj-a folder should go makes its mkdir fail.
    mkdirSync(join(backupDir, 'assets'), { recursive: true });
    writeFileSync(join(backupDir, 'assets', 'proj-a'), 'blocker');

    service.updateConfig({ directory: backupDir, intervalHours: 24, retentionCount: 14, includeDemos: false });
    const status = service.runBackupNow();

    assert.ok(status.lastSuccessAt);
    assert.equal(existsSync(join(backupDir, 'assets', 'proj-b', 'b.png')), true);
    assert.match(status.lastError ?? '', /1 個檔案或資料夾未能複製/);
    assert.match(status.warning ?? '', /資料庫已備份/);
    assert.equal(snapshots(backupDir).length, 1);
  } finally {
    cleanup();
  }
});

test('a failed snapshot folder is removed and the failure is surfaced as a warning', () => {
  const { backupDir, repos, service, cleanup } = setup();
  try {
    repos.db.vacuumInto = () => {
      throw new Error('disk vanished');
    };
    assert.throws(() => service.runBackupNow(backupDir), /備份失敗：disk vanished/);
    assert.deepEqual(snapshots(backupDir), []);
    const status = service.getStatus();
    assert.equal(status.lastError, 'disk vanished');
  } finally {
    cleanup();
  }
});

test('an unreachable backup target gets an actionable message', () => {
  const { backupDir, service, cleanup } = setup();
  try {
    const fileAsRoot = join(backupDir, 'not-a-folder');
    writeFileSync(fileAsRoot, 'x');
    assert.throws(() => service.runBackupNow(join(fileAsRoot, 'nested')), /無法存取備份目錄/);
  } finally {
    cleanup();
  }
});

test('scheduler backs off after failures and resets after a success', () => {
  const { backupDir, repos, service, cleanup } = setup();
  try {
    service.updateConfig({ directory: backupDir, intervalHours: 24, retentionCount: 14, includeDemos: false });
    const realVacuum = repos.db.vacuumInto.bind(repos.db);
    repos.db.vacuumInto = () => {
      throw new Error('offline');
    };
    const t0 = Date.now();
    const min = 60_000;

    assert.equal(service.runScheduledTick(t0), true);
    // Within the first 30-minute backoff window the scheduler does not retry.
    assert.equal(service.runScheduledTick(t0 + 15 * min), false);
    assert.equal(service.runScheduledTick(t0 + 30 * min), true);
    // Second failure doubles the wait to 1 hour.
    assert.equal(service.runScheduledTick(t0 + 30 * min + 45 * min), false);
    assert.equal(service.runScheduledTick(t0 + 30 * min + 60 * min), true);

    repos.db.vacuumInto = realVacuum;
    const t1 = t0 + 30 * min + 60 * min + 2 * 60 * min;
    assert.equal(service.runScheduledTick(t1), true);
    assert.equal(snapshots(backupDir).length, 1);
    assert.equal(service.getStatus().lastError, null);
    // After a success, the next attempt waits for the normal interval.
    assert.equal(service.runScheduledTick(Date.now() + 15 * min), false);
  } finally {
    cleanup();
  }
});
