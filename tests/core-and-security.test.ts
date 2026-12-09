/**
 * @file Stage 1A + 1B verification: security guards (Host/Origin/loopback/browser-only approvals), unified node tree
 * cycles & auto-transitions, `--wait` long polling and `VACUUM INTO` backup restore fidelity.
 */
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { request as httpRequest } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { openRepositories } from '../server/db/index.ts';
import { startServer } from '../server/index.ts';

function rawHttpGet(
  port: number,
  path: string,
  headers: Record<string, string>,
): Promise<{ status: number; headers: Record<string, string | string[] | undefined> }> {
  return new Promise((resolvePromise, rejectPromise) => {
    const req = httpRequest({ hostname: '127.0.0.1', port, path, method: 'GET', headers }, res => {
      res.resume();
      res.on('end', () => resolvePromise({ status: res.statusCode ?? 0, headers: res.headers }));
    });
    req.on('error', rejectPromise);
    req.end();
  });
}

function extractCookie(res: Response): string {
  const raw = res.headers.get('set-cookie') ?? '';
  return raw.split(';')[0] ?? '';
}

test('stage 1A/1B: security guards, browser-only decisions, node tree, wait loop and VACUUM INTO backup', async () => {
  const dataDir = mkdtempSync(join(tmpdir(), 'kn-core-test-'));
  const backupDir = mkdtempSync(join(tmpdir(), 'kn-backup-test-'));
  const running = await startServer({
    port: 0,
    dataDirectory: dataDir,
    writeDiscovery: false,
    enableDemoListeners: false,
    enableBackupScheduler: false,
  });

  try {
    const base = running.url;

    // 1. Host header & Origin enforcement (no CORS headers)
    const badHost = await rawHttpGet(running.port, '/api/health', { Host: 'evil.example:4886' });
    assert.equal(badHost.status, 403);
    assert.equal(badHost.headers['access-control-allow-origin'], undefined);

    const badOrigin = await fetch(`${base}/api/projects`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: `http://127.0.0.1:${running.port + 10}` },
      body: JSON.stringify({ title: 'ShouldFail' }),
    });
    assert.equal(badOrigin.status, 403);

    // 2. Loopback request carrying X-Forwarded-For is NOT treated as true loopback -> 401
    const proxied = await fetch(`${base}/api/projects`, {
      headers: { 'X-Forwarded-For': '203.0.113.5' },
    });
    assert.equal(proxied.status, 401);

    // 3. Create project (N-0) and unlimited-depth children N-1 -> N-2 -> N-3
    const projRes = await fetch(`${base}/api/projects`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: '核心測試專案' }),
    });
    assert.equal(projRes.status, 201);
    const { project, rootNode } = (await projRes.json()) as {
      project: { id: string };
      rootNode: { id: string; shortCode: string };
    };
    assert.equal(rootNode.shortCode, 'N-0');

    const n1Res = await fetch(`${base}/api/projects/${project.id}/nodes`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ parentRef: 'N-0', title: '第一層' }),
    });
    const { node: n1 } = (await n1Res.json()) as { node: { id: string; shortCode: string } };
    assert.equal(n1.shortCode, 'N-1');

    const n2Res = await fetch(`${base}/api/projects/${project.id}/nodes`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ parentRef: 'N-1', title: '第二層' }),
    });
    const { node: n2 } = (await n2Res.json()) as { node: { id: string; shortCode: string } };
    assert.equal(n2.shortCode, 'N-2');

    // Moving N-1 under its own descendant N-2 must be rejected with 422
    const cycleMove = await fetch(`${base}/api/projects/${project.id}/nodes/N-1/move`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ parentRef: 'N-2' }),
    });
    assert.equal(cycleMove.status, 422);

    // 4. `node start` transitions todo -> doing and records NodeSession
    const startRes = await fetch(`${base}/api/projects/${project.id}/nodes/N-2/start`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ client: 'claude-code', git: { cwd: dataDir, branch: 'feat/N-2-core' } }),
    });
    assert.equal(startRes.status, 200);
    const started = (await startRes.json()) as { node: { status: string }; sessions: { client: string }[] };
    assert.equal(started.node.status, 'doing');
    assert.equal(started.sessions.length, 1);

    // 5. Blocker transitions doing -> blocked; resolving returns -> doing
    const blkRes = await fetch(`${base}/api/projects/${project.id}/nodes/N-2/progress`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ kind: 'blocker', text: '缺少美術圖檔' }),
    });
    const { progress: blocker } = (await blkRes.json()) as { progress: { id: string } };
    const afterBlk = (await (await fetch(`${base}/api/projects/${project.id}/nodes/N-2`)).json()) as {
      node: { status: string };
    };
    assert.equal(afterBlk.node.status, 'blocked');

    await fetch(`${base}/api/progress/${blocker.id}/resolve`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    const afterResolve = (await (await fetch(`${base}/api/projects/${project.id}/nodes/N-2`)).json()) as {
      node: { status: string };
    };
    assert.equal(afterResolve.node.status, 'doing');

    // 6. Submit plan proposal and verify browser-only approval enforcement (Principle 5)
    const planRes = await fetch(`${base}/api/projects/${project.id}/nodes/N-2/proposals`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ kind: 'plan', title: '系統設計', summary: '先確認介面結構' }),
    });
    assert.equal(planRes.status, 201);
    const { proposal } = (await planRes.json()) as { proposal: { id: string } };

    // Cookie-less loopback call to decide MUST get 403
    const noCookieDecide = await fetch(`${base}/api/proposals/${proposal.id}/decide`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ state: 'approved', decision: '偷渡核准' }),
    });
    assert.equal(noCookieDecide.status, 403);

    // CLI Bearer token call to decide MUST get 403
    const owner = running.services.auth.getDefaultOwner();
    const cliTok = running.services.auth.issueToken({ memberId: owner.id, kind: 'cli', label: 'test-cli' });
    const bearerDecide = await fetch(`${base}/api/proposals/${proposal.id}/decide`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${cliTok.plaintext}` },
      body: JSON.stringify({ state: 'approved', decision: 'CLI 嘗試核准' }),
    });
    assert.equal(bearerDecide.status, 403);

    // Obtain legitimate browser cookie via POST /api/auth/local-session
    const localBoot = await fetch(`${base}/api/auth/local-session`, {
      method: 'POST',
      headers: { Origin: base },
    });
    assert.equal(localBoot.status, 200);
    const browserCookie = extractCookie(localBoot);
    assert.ok(browserCookie.startsWith('kn_session='));

    // Test long-poll `--wait`: timeout first (fast 0.2s), then wake immediately on browser approval (< 2s)
    const timedOut = (await (await fetch(`${base}/api/proposals/${proposal.id}/wait?timeout=0.2`)).json()) as {
      decided: boolean;
    };
    assert.equal(timedOut.decided, false);

    const waitStart = Date.now();
    const waitPromise = fetch(`${base}/api/proposals/${proposal.id}/wait?timeout=10`).then(
      r => r.json() as Promise<{ decided: boolean; version: { state: string; decision: string }; feedback: string }>,
    );
    await new Promise(r => setTimeout(r, 80));
    const decideOk = await fetch(`${base}/api/proposals/${proposal.id}/decide`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: browserCookie, Origin: base },
      body: JSON.stringify({ state: 'approved', decision: '架構清楚，同意動工' }),
    });
    assert.equal(decideOk.status, 200);
    const waitOutcome = await waitPromise;
    assert.equal(waitOutcome.decided, true);
    assert.equal(waitOutcome.version.state, 'approved');
    assert.ok(waitOutcome.feedback.includes('架構清楚，同意動工'));
    assert.ok(Date.now() - waitStart < 2000);

    // 7. Delivery status auto-transitions: submit -> review, changes -> doing, approve v2 -> done
    const delRes = await fetch(`${base}/api/projects/${project.id}/nodes/N-2/proposals`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ kind: 'delivery', summary: '初版交付' }),
    });
    const { proposal: delivery } = (await delRes.json()) as { proposal: { id: string } };
    assert.equal(
      ((await (await fetch(`${base}/api/projects/${project.id}/nodes/N-2`)).json()) as { node: { status: string } })
        .node.status,
      'review',
    );

    await fetch(`${base}/api/proposals/${delivery.id}/decide`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: browserCookie, Origin: base },
      body: JSON.stringify({ state: 'changes', decision: '補測試' }),
    });
    assert.equal(
      ((await (await fetch(`${base}/api/projects/${project.id}/nodes/N-2`)).json()) as { node: { status: string } })
        .node.status,
      'doing',
    );

    await fetch(`${base}/api/projects/${project.id}/nodes/N-2/proposals`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ kind: 'delivery', proposalId: delivery.id, summary: '已補完測試' }),
    });
    await fetch(`${base}/api/proposals/${delivery.id}/decide`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: browserCookie, Origin: base },
      body: JSON.stringify({ state: 'approved', decision: '驗收通過' }),
    });
    assert.equal(
      ((await (await fetch(`${base}/api/projects/${project.id}/nodes/N-2`)).json()) as { node: { status: string } })
        .node.status,
      'done',
    );

    // 8. Backup via VACUUM INTO and verify restored snapshot matches DB state
    const backupRes = await fetch(`${base}/api/backup/now`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: browserCookie, Origin: base },
      body: JSON.stringify({ directory: backupDir }),
    });
    assert.equal(backupRes.status, 200);
    const { backup } = (await backupRes.json()) as { backup: { lastBackupPath: string } };
    const restoredRepos = openRepositories({
      dataDirectory: backup.lastBackupPath,
      dbPath: join(backup.lastBackupPath, 'kumanode.sqlite'),
    });
    try {
      assert.equal(restoredRepos.nodes.listProjects().length, 1);
      const restoredN2 = restoredRepos.nodes.resolveNodeRef(project.id, 'N-2');
      assert.equal(restoredN2.status, 'done');
    } finally {
      restoredRepos.db.close();
    }
  } finally {
    await running.close();
    rmSync(dataDir, { recursive: true, force: true });
    rmSync(backupDir, { recursive: true, force: true });
  }
});
