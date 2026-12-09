/**
 * @file Stage 2 verification: content-addressed Demo dedup, root-absolute HTML rejection, per-project dedicated
 * Demo port origin isolation, path-traversal guard and zero-touch read-only Git inspection.
 */
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { startServer } from '../server/index.ts';

const CLI_BIN = resolve(import.meta.dirname, '..', 'dist-cli', 'kn.mjs');

function gitInitTempRepo(): string {
  const dir = mkdtempSync(join(tmpdir(), 'kn-git-ro-'));
  execFileSync('git', ['init', '-b', 'main'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.email', 'test@kumanode.local'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.name', 'Tester'], { cwd: dir, stdio: 'ignore' });
  writeFileSync(join(dir, 'index.txt'), 'hello\n', 'utf8');
  execFileSync('git', ['add', '.'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['commit', '-m', 'init N-0'], { cwd: dir, stdio: 'ignore' });
  return dir;
}

function runKn(
  args: string[],
  opts: { cwd: string; env: Record<string, string>; input?: string },
): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise(resolvePromise => {
    const child = spawn(process.execPath, [CLI_BIN, ...args], {
      cwd: opts.cwd,
      env: { ...process.env, ...opts.env },
      windowsHide: true,
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', chunk => {
      stdout += String(chunk);
    });
    child.stderr.on('data', chunk => {
      stderr += String(chunk);
    });
    if (opts.input !== undefined) {
      child.stdin.end(opts.input, 'utf8');
    } else {
      child.stdin.end();
    }
    child.on('close', code => {
      resolvePromise({ code: code ?? 1, stdout, stderr });
    });
  });
}

test('stage 2: Demo publish dedup, root-absolute rejection, isolated ports and read-only Git zero-touch', async () => {
  const dataDir = mkdtempSync(join(tmpdir(), 'kn-demo-data-'));
  const homeDir = mkdtempSync(join(tmpdir(), 'kn-demo-home-'));
  const repoDir = gitInitTempRepo();
  const running = await startServer({
    port: 0,
    dataDirectory: dataDir,
    writeDiscovery: false,
    enableDemoListeners: true,
    enableBackupScheduler: false,
  });

  try {
    const base = running.url;
    const p1Res = await fetch(`${base}/api/projects`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Game One', localPath: repoDir, demoPort: 4931 }),
    });
    const { project: p1 } = (await p1Res.json()) as { project: { id: string; demoPort: number } };

    const p2Res = await fetch(`${base}/api/projects`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Game Two', demoPort: 4932 }),
    });
    const { project: p2 } = (await p2Res.json()) as { project: { id: string; demoPort: number } };

    assert.notEqual(p1.demoPort, p2.demoPort);
    // Allow dedicated Demo listeners to finish async bind
    await new Promise(r => setTimeout(r, 150));

    const env = { KN_URL: base, KUMANODE_HOME: homeDir };

    // 1. Reject entry HTML containing root-absolute src="/..."
    const badDist = join(repoDir, 'bad-dist');
    mkdirSync(badDist, { recursive: true });
    writeFileSync(join(badDist, 'index.html'), '<!doctype html><script src="/assets/main.js"></script>', 'utf8');
    const badRes = await runKn(['demo', 'publish', badDist, '--project', p1.id], { cwd: repoDir, env });
    assert.equal(badRes.code, 1);
    assert.ok(badRes.stderr.includes("base: './'"));

    // 2. Reject manifest path traversal (`..` or absolute)
    const traversal = await fetch(`${base}/api/projects/${p1.id}/demos/prepare`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        files: [{ path: '../evil.txt', sha256: 'a'.repeat(64), size: 5 }],
      }),
    });
    assert.equal(traversal.status, 422);

    // 3. Valid publish, identical re-publish (0 uploaded), and 1-file change (1 uploaded)
    const dist = join(repoDir, 'dist');
    mkdirSync(join(dist, 'assets'), { recursive: true });
    writeFileSync(join(dist, 'index.html'), '<!doctype html><script src="./assets/game.js"></script>', 'utf8');
    writeFileSync(join(dist, 'assets', 'game.js'), 'console.log("v1");', 'utf8');

    const pub1 = await runKn(['demo', 'publish', dist, '--project', p1.id, '--json'], { cwd: repoDir, env });
    assert.equal(pub1.code, 0, pub1.stderr);
    const json1 = JSON.parse(pub1.stdout) as { publish: { id: string }; uploadedBlobs: number; playUrl: string };
    assert.equal(json1.uploadedBlobs, 2);

    const pub2 = await runKn(['demo', 'publish', dist, '--project', p1.id, '--json'], { cwd: repoDir, env });
    assert.equal(pub2.code, 0, pub2.stderr);
    const json2 = JSON.parse(pub2.stdout) as { uploadedBlobs: number };
    assert.equal(json2.uploadedBlobs, 0);

    writeFileSync(join(dist, 'assets', 'game.js'), 'console.log("v2");', 'utf8');
    const pub3 = await runKn(['demo', 'publish', dist, '--project', p1.id, '--json'], { cwd: repoDir, env });
    assert.equal(pub3.code, 0, pub3.stderr);
    const json3 = JSON.parse(pub3.stdout) as { publish: { id: string }; uploadedBlobs: number };
    assert.equal(json3.uploadedBlobs, 1);

    // Verify Demo port serves the published HTML with nosniff and no-cache
    const served = await fetch(`http://127.0.0.1:${p1.demoPort}/${json3.publish.id}/`);
    assert.equal(served.status, 200);
    assert.equal(served.headers.get('x-content-type-options'), 'nosniff');
    assert.ok((await served.text()).includes('./assets/game.js'));

    // `/latest/` ignores dirty or non-integration publishes, then serves the newest clean integration build in place
    const latestNone = await fetch(`http://127.0.0.1:${p1.demoPort}/latest/`);
    assert.equal(latestNone.status, 404);
    const outsideRepo = join(homeDir, 'outside-repo');
    mkdirSync(outsideRepo, { recursive: true });
    const pubMain = await runKn(
      ['demo', 'publish', dist, '--project', p1.id, '--branch', 'main', '--commit', 'a'.repeat(40)],
      { cwd: outsideRepo, env },
    );
    assert.equal(pubMain.code, 0, pubMain.stderr);
    assert.match(pubMain.stdout, /\/latest\//);
    const latestRedirect = await fetch(`http://127.0.0.1:${p1.demoPort}/latest`, { redirect: 'manual' });
    assert.equal(latestRedirect.headers.get('location'), '/latest/');
    const latestServed = await fetch(`http://127.0.0.1:${p1.demoPort}/latest/assets/game.js`);
    assert.equal(latestServed.status, 200);
    assert.equal(await latestServed.text(), 'console.log("v2");');
    writeFileSync(join(dist, 'assets', 'game.js'), 'console.log("v3");', 'utf8');
    const pubBranch = await runKn(['demo', 'publish', dist, '--project', p1.id, '--branch', 'feat/x'], {
      cwd: outsideRepo,
      env,
    });
    assert.equal(pubBranch.code, 0, pubBranch.stderr);
    assert.match(pubBranch.stdout, /不會出現在固定網址/);
    const latestStill = await fetch(`http://127.0.0.1:${p1.demoPort}/latest/assets/game.js`);
    assert.equal(await latestStill.text(), 'console.log("v2");');
    writeFileSync(join(dist, 'assets', 'game.js'), 'console.log("v2");', 'utf8');

    // Manual stop closes the Demo listener; manual start rebinds it
    const stopRes = await fetch(`${base}/api/projects/${p1.id}/demos/server/stop`, { method: 'POST' });
    assert.equal(stopRes.status, 200);
    const stopped = (await stopRes.json()) as { runtime: { running: boolean; stopped?: boolean } };
    assert.equal(stopped.runtime.running, false);
    assert.equal(stopped.runtime.stopped, true);
    await assert.rejects(fetch(`http://127.0.0.1:${p1.demoPort}/${json3.publish.id}/`));
    const galleryStopped = (await (await fetch(`${base}/api/demos`)).json()) as {
      gallery: { projectId: string; portRunning: boolean; portStopped?: boolean }[];
    };
    const p1Summary = galleryStopped.gallery.find(g => g.projectId === p1.id);
    assert.equal(p1Summary?.portRunning, false);
    assert.equal(p1Summary?.portStopped, true);

    const startRes = await fetch(`${base}/api/projects/${p1.id}/demos/server/start`, { method: 'POST' });
    assert.equal(startRes.status, 200);
    const started = (await startRes.json()) as { runtime: { running: boolean; stopped?: boolean } };
    assert.equal(started.runtime.running, true);
    assert.equal(started.runtime.stopped, undefined);
    const servedAgain = await fetch(`http://127.0.0.1:${p1.demoPort}/${json3.publish.id}/`);
    assert.equal(servedAgain.status, 200);

    // Cross-origin write from Demo port origin to main API MUST be rejected (403)
    const demoToMain = await fetch(`${base}/api/projects`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: `http://127.0.0.1:${p1.demoPort}` },
      body: JSON.stringify({ title: 'CrossOriginHack' }),
    });
    assert.equal(demoToMain.status, 403);

    // 4. Read-only Git inspection: switch to another branch & leave dirty files; .git/index mtime MUST NOT change
    execFileSync('git', ['checkout', '-b', 'feat/N-1-gameplay'], { cwd: repoDir, stdio: 'ignore' });
    writeFileSync(join(repoDir, 'untracked.txt'), 'dirty\n', 'utf8');
    const indexPath = join(repoDir, '.git', 'index');
    const mtimeBefore = statSync(indexPath).mtimeMs;

    const gitSnapRes = await fetch(`${base}/api/projects/${p1.id}/git`);
    assert.equal(gitSnapRes.status, 200);
    const snap = (await gitSnapRes.json()) as {
      worktrees: { branch: string; dirtyCount: number; matchedShortCodes: string[] }[];
      commits: { sha: string }[];
    };
    assert.equal(snap.worktrees.length, 1);
    assert.equal(snap.worktrees[0]?.branch, 'feat/N-1-gameplay');
    assert.ok((snap.worktrees[0]?.dirtyCount ?? 0) >= 1);
    assert.ok(snap.worktrees[0]?.matchedShortCodes.includes('N-1'));
    assert.equal(snap.commits.length, 1);

    const diffRes = await fetch(`${base}/api/projects/${p1.id}/git/commits/${snap.commits[0]?.sha}`);
    assert.equal(diffRes.status, 200);

    const mtimeAfter = statSync(indexPath).mtimeMs;
    assert.equal(mtimeAfter, mtimeBefore, '.git/index mtime must remain untouched after read-only Git queries');
  } finally {
    await running.close();
    rmSync(dataDir, { recursive: true, force: true });
    rmSync(homeDir, { recursive: true, force: true });
    rmSync(repoDir, { recursive: true, force: true });
  }
});
