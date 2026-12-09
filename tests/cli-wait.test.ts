/**
 * @file `kn wait` splits long waits into short server long-poll rounds (Node fetch drops header-less responses after
 * 300 s) and still returns the decision that arrives in a later round.
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { startServer } from '../server/index.ts';

const CLI_BIN = resolve(import.meta.dirname, '..', 'dist-cli', 'kn.mjs');

function runKn(args: string[], env: Record<string, string>): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise(resolvePromise => {
    const child = spawn(process.execPath, [CLI_BIN, ...args], { env: { ...process.env, ...env }, windowsHide: true });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', c => {
      stdout += String(c);
    });
    child.stderr.on('data', c => {
      stderr += String(c);
    });
    child.stdin.end();
    child.on('close', code => resolvePromise({ code: code ?? 1, stdout, stderr }));
  });
}

test('kn wait keeps polling in short rounds until the decision or the overall timeout', async () => {
  const dataDir = mkdtempSync(join(tmpdir(), 'kn-wait-data-'));
  const homeDir = mkdtempSync(join(tmpdir(), 'kn-wait-home-'));
  const running = await startServer({
    port: 0,
    dataDirectory: dataDir,
    writeDiscovery: false,
    enableDemoListeners: false,
    enableBackupScheduler: false,
  });
  try {
    const base = running.url;
    const json = async (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) =>
      fetch(`${base}${path}`, {
        method,
        headers: { 'Content-Type': 'application/json', ...headers },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    const { project } = (await (await json('POST', '/api/projects', { title: '等待測試', demoPort: 4951 })).json()) as {
      project: { id: string };
    };
    const { proposal } = (await (
      await json('POST', `/api/projects/${project.id}/nodes/N-0/proposals`, { kind: 'review', summary: '請審' })
    ).json()) as { proposal: { id: string } };
    const env = { KN_URL: base, KUMANODE_HOME: homeDir, KN_WAIT_ROUND_SEC: '0.3' };

    // Undecided: several rounds, then the overall timeout (exit 3), not after the first round.
    const started = Date.now();
    const pending = await runKn(['wait', proposal.id, '--timeout', '1.2', '--project', project.id], env);
    assert.equal(pending.code, 3, pending.stderr);
    assert.ok(Date.now() - started >= 1100, `returned after ${Date.now() - started} ms`);

    // Decided during a later round: the CLI prints the decision.
    const cookie = (
      (await fetch(`${base}/api/auth/local-session`, { method: 'POST', headers: { Origin: base } })).headers.get(
        'set-cookie',
      ) ?? ''
    ).split(';')[0];
    const waiter = runKn(['wait', proposal.id, '--timeout', '10', '--project', project.id], env);
    await new Promise(r => setTimeout(r, 1000));
    const decided = await json(
      'POST',
      `/api/proposals/${proposal.id}/decide`,
      { state: 'approved', decision: '' },
      { Cookie: cookie ?? '', Origin: base },
    );
    assert.equal(decided.status, 200, await decided.text());
    const done = await waiter;
    assert.equal(done.code, 0, done.stderr);
    assert.ok(done.stdout.includes('已通過'), done.stdout);
  } finally {
    await running.close();
    rmSync(dataDir, { recursive: true, force: true });
    rmSync(homeDir, { recursive: true, force: true });
  }
});
