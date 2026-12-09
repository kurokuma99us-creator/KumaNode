/**
 * @file Project 工具 tab: `tools/<id>/kn-tool.json` discovery, manifest validation, starting a tool's server in the
 * project root, reporting externally started tools and stopping KN-started ones.
 */
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { parseToolManifest, toolUrl } from '../shared/domain/tools.ts';
import { startServer } from '../server/index.ts';

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = createServer();
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const address = srv.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      srv.close(() => resolve(port));
    });
  });
}

test('tools: manifest validation keeps names, argv commands and safe ports', () => {
  assert.ok('error' in parseToolManifest(null));
  assert.ok('error' in parseToolManifest({ name: 'x', command: 'node a.mjs', port: 5175 }));
  assert.ok('error' in parseToolManifest({ name: 'x', command: ['node'], port: 80 }));
  const ok = parseToolManifest({ name: ' 技能管理器 ', command: ['node', 'tools/a/serve.mjs'], port: 5175 });
  assert.ok('manifest' in ok);
  assert.equal(ok.manifest.name, '技能管理器');
  assert.equal(ok.manifest.path, '/');
});

test('tools: open URL follows the page host so remote devices get the LAN address', () => {
  assert.equal(
    toolUrl({ port: 5175, path: '/' }, { protocol: 'http:', hostname: '192.168.1.20' }),
    'http://192.168.1.20:5175/',
  );
  assert.equal(toolUrl({ port: 5175, path: '/x' }, { protocol: 'http:', hostname: '::1' }), 'http://[::1]:5175/x');
});

test('tools: discover, start in project root, detect external servers and stop', async () => {
  const dataDir = mkdtempSync(join(tmpdir(), 'kn-tools-data-'));
  const repoDir = mkdtempSync(join(tmpdir(), 'kn-tools-repo-'));
  const port = await freePort();
  const externalPort = await freePort();

  mkdirSync(join(repoDir, 'tools', 'echo'), { recursive: true });
  // Answers with its working directory, proving KN runs the command from the project root.
  writeFileSync(
    join(repoDir, 'tools', 'echo', 'serve.mjs'),
    `import { createServer } from 'node:http';
const port = Number(process.argv[2]);
createServer((req, res) => res.end(process.cwd())).listen(port, '127.0.0.1', () => console.log('ready ' + port));`,
    'utf8',
  );
  writeFileSync(
    join(repoDir, 'tools', 'echo', 'kn-tool.json'),
    JSON.stringify({
      name: '回聲工具',
      description: '測試用',
      command: ['node', 'tools/echo/serve.mjs', String(port)],
      port,
    }),
    'utf8',
  );
  mkdirSync(join(repoDir, 'tools', 'outside'), { recursive: true });
  writeFileSync(
    join(repoDir, 'tools', 'outside', 'kn-tool.json'),
    JSON.stringify({ name: '外部工具', command: ['node', 'missing.mjs'], port: externalPort }),
    'utf8',
  );
  mkdirSync(join(repoDir, 'tools', 'broken'), { recursive: true });
  writeFileSync(join(repoDir, 'tools', 'broken', 'kn-tool.json'), '{ not json', 'utf8');
  mkdirSync(join(repoDir, 'tools', 'no-manifest'), { recursive: true });

  const running = await startServer({
    port: 0,
    dataDirectory: dataDir,
    writeDiscovery: false,
    enableDemoListeners: false,
    enableBackupScheduler: false,
  });
  const external = createServer(socket => socket.end());
  await new Promise<void>(r => external.listen(externalPort, '127.0.0.1', () => r()));

  try {
    const base = running.url;
    const created = await fetch(`${base}/api/projects`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Tools Game', localPath: repoDir }),
    });
    const { project } = (await created.json()) as { project: { id: string } };
    const list = async () =>
      (await (await fetch(`${base}/api/projects/${project.id}/tools`)).json()) as {
        tools: { id: string; state: string; name: string; port: number }[];
        problems: { dir: string }[];
      };

    const first = await list();
    assert.deepEqual(first.tools.map(t => [t.id, t.state]).sort(), [
      ['echo', 'stopped'],
      ['outside', 'external'],
    ]);
    assert.deepEqual(
      first.problems.map(p => p.dir),
      ['tools/broken'],
    );

    // 工具中心 lists the same tools across projects; projects without a local checkout are left out.
    await fetch(`${base}/api/projects`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'No Checkout' }),
    });
    const hub = (await (await fetch(`${base}/api/tools`)).json()) as {
      projects: { projectId: string; tools: { id: string }[] }[];
    };
    assert.deepEqual(
      hub.projects.map(p => [p.projectId, p.tools.map(t => t.id).sort()]),
      [[project.id, ['echo', 'outside']]],
    );

    const blocked = await fetch(`${base}/api/projects/${project.id}/tools/outside/start`, { method: 'POST' });
    assert.equal(blocked.status, 409);
    const missing = await fetch(`${base}/api/projects/${project.id}/tools/no-manifest/start`, { method: 'POST' });
    assert.equal(missing.status, 404);

    const started = await fetch(`${base}/api/projects/${project.id}/tools/echo/start`, { method: 'POST' });
    assert.equal(started.status, 200);
    const { tool } = (await started.json()) as { tool: { state: string; pid?: number } };
    assert.equal(tool.state, 'running');
    assert.ok(tool.pid);
    const body = await (await fetch(`http://127.0.0.1:${port}/`)).text();
    assert.equal(body.toLowerCase(), repoDir.toLowerCase());

    const stopped = await fetch(`${base}/api/projects/${project.id}/tools/echo/stop`, { method: 'POST' });
    assert.equal(stopped.status, 200);
    const after = (await list()) as { tools: { id: string; state: string; lastExitCode?: number | null }[] };
    const echo = after.tools.find(t => t.id === 'echo');
    assert.equal(echo?.state, 'stopped');
    // A deliberate stop is not reported as a crashed run.
    assert.equal(echo?.lastExitCode, undefined);
  } finally {
    await new Promise<void>(r => external.close(() => r()));
    await running.close();
    rmSync(dataDir, { recursive: true, force: true });
    rmSync(repoDir, { recursive: true, force: true });
  }
});
