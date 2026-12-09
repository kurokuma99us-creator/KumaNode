/**
 * @file `kn node update --dep` replaces the whole prerequisite list; `--dep -` clears it (same convention as
 * `--label -` / `--executor -`), and mixing `--dep -` with real refs is rejected before anything is sent.
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { startServer } from '../server/index.ts';

const CLI_BIN = resolve(import.meta.dirname, '..', 'dist-cli', 'kn.mjs');

type NodeSnapshot = { id: string; title: string; labels: string[]; dependencies: string[]; revision: number };

function runKn(
  args: string[],
  cwd: string,
  env: Record<string, string>,
): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise(resolvePromise => {
    const child = spawn(process.execPath, [CLI_BIN, ...args], {
      cwd,
      env: { ...process.env, ...env },
      windowsHide: true,
    });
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

test('kn node update: --dep replaces prerequisites, --dep - clears them, mixing both is an error', async () => {
  const dataDir = mkdtempSync(join(tmpdir(), 'kn-deps-data-'));
  const homeDir = mkdtempSync(join(tmpdir(), 'kn-deps-home-'));
  const running = await startServer({
    port: 0,
    dataDirectory: dataDir,
    writeDiscovery: false,
    enableDemoListeners: false,
    enableBackupScheduler: false,
  });
  try {
    const base = running.url;
    const post = (path: string, body: unknown) =>
      fetch(`${base}${path}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
    const { project } = (await (await post('/api/projects', { title: '前置依賴測試', demoPort: 4954 })).json()) as {
      project: { id: string };
    };
    const ids: string[] = [];
    for (const title of ['素材', '介面', '整合']) {
      const res = await post(`/api/projects/${project.id}/nodes`, { title, kind: 'task' });
      assert.equal(res.status, 201, await res.clone().text());
      ids.push(((await res.json()) as { node: NodeSnapshot }).node.id);
    }
    const stored = async () =>
      (await (await fetch(`${base}/api/projects/${project.id}/nodes/N-3`)).json()) as {
        node: NodeSnapshot;
        dependencies: NodeSnapshot[];
      };
    const env = { KN_URL: base, KUMANODE_HOME: homeDir };
    const kn = (...args: string[]) => runKn([...args, '--project', project.id], homeDir, env);

    // Set: repeated --dep replaces the whole list.
    const set = await kn('node', 'update', 'N-3', '--dep', 'N-1', '--dep', 'N-2', '--label', '里程碑', '--json');
    assert.equal(set.code, 0, set.stderr);
    assert.deepEqual((JSON.parse(set.stdout) as { node: NodeSnapshot }).node.dependencies, [ids[0], ids[1]]);

    // Clear: `--dep -` sends an empty list and the server stores it; other fields stay as they were.
    const cleared = await kn('node', 'update', 'N-3', '--dep', '-', '--json');
    assert.equal(cleared.code, 0, cleared.stderr);
    const clearedNode = (JSON.parse(cleared.stdout) as { node: NodeSnapshot }).node;
    assert.deepEqual(clearedNode.dependencies, []);
    assert.equal(clearedNode.title, '整合');
    assert.deepEqual(clearedNode.labels, ['里程碑']);
    const afterClear = await stored();
    assert.deepEqual(afterClear.node.dependencies, []);
    assert.deepEqual(afterClear.dependencies, []);

    // Clearing an already empty list is a harmless no-op.
    const again = await kn('node', 'update', 'N-3', '--dep', '-', '--json');
    assert.equal(again.code, 0, again.stderr);
    assert.deepEqual((JSON.parse(again.stdout) as { node: NodeSnapshot }).node.dependencies, []);

    // Conflict: `--dep -` together with a real ref fails in the CLI and nothing is sent.
    const reset = await kn('node', 'update', 'N-3', '--dep', 'N-1', '--json');
    assert.equal(reset.code, 0, reset.stderr);
    const before = await stored();
    const conflict = await kn('node', 'update', 'N-3', '--dep', '-', '--dep', 'N-2');
    assert.equal(conflict.code, 1);
    assert.ok(conflict.stderr.includes('--dep - 會清空前置依賴，不能和其他 --dep <ref> 一起使用'), conflict.stderr);
    const after = await stored();
    assert.deepEqual(after.node.dependencies, [ids[0]]);
    assert.equal(after.node.revision, before.node.revision);

    // Help output documents the clear form.
    const help = await runKn(['node', 'update', '--help'], homeDir, env);
    assert.equal(help.code, 0, help.stderr);
    assert.ok(help.stdout.includes('[--dep <ref>]...'), help.stdout);
    assert.ok(help.stdout.includes('--dep - 清空'), help.stdout);
  } finally {
    await running.close();
    rmSync(dataDir, { recursive: true, force: true });
    rmSync(homeDir, { recursive: true, force: true });
  }
});
