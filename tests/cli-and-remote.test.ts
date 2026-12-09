/**
 * @file Stage 1B + Stage 3 E2E verification: bundled `kn` CLI in main checkout & linked worktree, multiline Chinese
 * via file & stdin, exit code 2 unreachable, idempotent `kn rules apply` with zero Git commits, pairing code one-time
 * use, token revocation, role isolation and remote attachment cache download.
 */
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { startServer } from '../server/index.ts';

const CLI_BIN = resolve(import.meta.dirname, '..', 'dist-cli', 'kn.mjs');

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

test('stage 1B + 3: bundled kn CLI, worktree detection, UTF-8 multiline, rules apply zero-commit and auth/pairing', async () => {
  const dataDir = mkdtempSync(join(tmpdir(), 'kn-e2e-data-'));
  const homeDir = mkdtempSync(join(tmpdir(), 'kn-e2e-home-'));
  const repoDir = mkdtempSync(join(tmpdir(), 'kn-e2e-repo-'));
  const wtDir = join(tmpdir(), `kn-e2e-wt-${Date.now()}`);

  execFileSync('git', ['init', '-b', 'main'], { cwd: repoDir, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.email', 'dev@kumanode.local'], { cwd: repoDir, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.name', 'Dev'], { cwd: repoDir, stdio: 'ignore' });
  writeFileSync(join(repoDir, 'AGENTS.md'), '# 自訂專案開頭\n\n這段文字不可被覆寫。\n', 'utf8');
  execFileSync('git', ['add', '.'], { cwd: repoDir, stdio: 'ignore' });
  execFileSync('git', ['commit', '-m', 'initial commit'], { cwd: repoDir, stdio: 'ignore' });
  execFileSync('git', ['worktree', 'add', '-b', 'feat/N-1-worktree', wtDir], { cwd: repoDir, stdio: 'ignore' });

  const initialCommitCount = execFileSync('git', ['rev-list', '--count', 'HEAD'], {
    cwd: repoDir,
    encoding: 'utf8',
  }).trim();

  // 1. Unreachable server MUST exit with code 2 and exact Chinese message
  const deadRes = await runKn(['projects'], {
    cwd: repoDir,
    env: { KN_URL: 'http://127.0.0.1:1', KUMANODE_HOME: homeDir },
  });
  assert.equal(deadRes.code, 2);
  assert.ok(deadRes.stderr.includes('KumaNode 伺服器未啟動或無法連線，請停止目前工作並告知使用者'));

  const running = await startServer({
    port: 0,
    dataDirectory: dataDir,
    writeDiscovery: false,
    enableDemoListeners: true,
    enableBackupScheduler: false,
  });

  try {
    const base = running.url;
    const env = { KN_URL: base, KUMANODE_HOME: homeDir };

    // Create project bound to repoDir
    const pRes = await fetch(`${base}/api/projects`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'E2E 專案', localPath: repoDir, demoPort: 4941 }),
    });
    const { project } = (await pRes.json()) as { project: { id: string; demoPort: number } };
    await new Promise(r => setTimeout(r, 150));

    // 2. Both main checkout and linked worktree auto-detect the project!
    const statusMain = await runKn(['status', '--json'], { cwd: repoDir, env });
    assert.equal(statusMain.code, 0, statusMain.stderr);
    assert.equal((JSON.parse(statusMain.stdout) as { project: { id: string } }).project.id, project.id);

    const statusWt = await runKn(['status', '--json'], { cwd: wtDir, env });
    assert.equal(statusWt.code, 0, statusWt.stderr);
    assert.equal((JSON.parse(statusWt.stdout) as { project: { id: string } }).project.id, project.id);

    // 3. Multiline Chinese via --details-file AND via stdin `-`
    const multilineChinese = '第一行：角色物理系統\n第二行：「碰撞盒」與『特效』\n第三行：100% 無損！';
    const noteFile = join(homeDir, 'details.txt');
    writeFileSync(noteFile, multilineChinese, 'utf8');
    const createRes = await runKn(
      ['node', 'create', '--title', '物理引擎', '--details-file', noteFile, '--force', '--json'],
      {
        cwd: wtDir,
        env,
      },
    );
    assert.equal(createRes.code, 0, createRes.stderr);
    const created = JSON.parse(createRes.stdout) as { node: { shortCode: string; details: string } };
    assert.equal(created.node.shortCode, 'N-1');
    assert.equal(created.node.details, multilineChinese);

    const stdinText = '透過標準輸入送出的多行中文：\n- 項目甲\n- 項目乙';
    const progRes = await runKn(['progress', 'add', 'N-1', '--file', '-', '--json'], {
      cwd: wtDir,
      env,
      input: stdinText,
    });
    assert.equal(progRes.code, 0, progRes.stderr);
    assert.equal((JSON.parse(progRes.stdout) as { progress: { text: string } }).progress.text, stdinText);

    // 4. `kn rules apply` idempotency, preserving user text, zero git commits
    const apply1 = await runKn(['rules', 'apply'], { cwd: repoDir, env });
    assert.equal(apply1.code, 0, apply1.stderr);
    const agentsAfter1 = readFileSync(join(repoDir, 'AGENTS.md'), 'utf8');
    assert.ok(agentsAfter1.includes('這段文字不可被覆寫。'));
    assert.ok(agentsAfter1.includes('<!-- kumanode:begin rules='));
    assert.ok(readFileSync(join(repoDir, 'CLAUDE.md'), 'utf8').includes('@AGENTS.md'));
    assert.ok(existsSync(join(repoDir, '.agents', 'skills', 'kumanode-workflow', 'SKILL.md')));

    const apply2 = await runKn(['rules', 'apply', '--json'], { cwd: repoDir, env });
    assert.equal(apply2.code, 0, apply2.stderr);
    const parsed2 = JSON.parse(apply2.stdout) as { changes: { action: string }[] };
    assert.ok(parsed2.changes.every(c => c.action === 'unchanged'));

    const finalCommitCount = execFileSync('git', ['rev-list', '--count', 'HEAD'], {
      cwd: repoDir,
      encoding: 'utf8',
    }).trim();
    assert.equal(finalCommitCount, initialCommitCount, 'KN must NEVER create any Git commits');

    // 5. Stage 3: pairing one-time use, member role restriction, token revocation, Demo port 401 for non-loopback
    const member = running.services.auth.createMember('隊友小美', 'member');
    const memberToken = running.services.auth.issueToken({ memberId: member.id, kind: 'cli', label: 'teammate-cli' });

    // Member cannot manage members/tokens/settings/backup -> 403
    const forbiddenMembers = await fetch(`${base}/api/members`, {
      headers: { Authorization: `Bearer ${memberToken.plaintext}` },
    });
    assert.equal(forbiddenMembers.status, 403);
    const forbiddenBackup = await fetch(`${base}/api/backup/now`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${memberToken.plaintext}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    assert.equal(forbiddenBackup.status, 403);

    // Pairing code works once; second redeem returns 401
    const pairCode = running.services.auth.createPairingCode({
      memberId: member.id,
      label: '小美的手機',
      port: running.port,
      network: running.services.network.getConfig(),
    });
    const redeem1 = await fetch(`${base}/api/auth/pair`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: pairCode.code }),
    });
    assert.equal(redeem1.status, 200);
    const redeem2 = await fetch(`${base}/api/auth/pair`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: pairCode.code }),
    });
    assert.equal(redeem2.status, 401);

    // Non-loopback (simulated via X-Forwarded-For) request to Demo port without cookie MUST get 401
    const demoUnauth = await fetch(`http://127.0.0.1:${project.demoPort}/nonexistent/`, {
      headers: { 'X-Forwarded-For': '198.51.100.9' },
    });
    assert.equal(demoUnauth.status, 401);

    // `kn login` + `node show` remote attachment cache + token revocation
    const remoteHome = mkdtempSync(join(tmpdir(), 'kn-remote-home-'));
    try {
      const loginRes = await runKn(['login', base, '--token', memberToken.plaintext], {
        cwd: repoDir,
        env: { KUMANODE_HOME: remoteHome },
      });
      assert.equal(loginRes.code, 0, loginRes.stderr);

      // Attach a file to N-1 and verify kn node show resolves it cleanly
      const att = running.services.assets.attachToNode(
        project.id,
        'N-1',
        { originalName: 'spec.txt', mime: 'text/plain', buffer: Buffer.from('hello spec', 'utf8') },
        { member, via: 'bearer', isTrueLoopback: false },
      );
      assert.ok(att.attachment.storagePath.startsWith('assets/'));

      const showRes = await runKn(['node', 'show', 'N-1', '--project', project.id, '--json'], {
        cwd: repoDir,
        env: { KUMANODE_HOME: remoteHome },
      });
      assert.equal(showRes.code, 0, showRes.stderr);

      // Revoke token -> permanently deleted and next call immediately returns exit code 4 (401)
      running.services.auth.revokeToken(memberToken.token.id);
      assert.equal(
        running.services.auth.listTokens().some(t => t.id === memberToken.token.id),
        false,
      );
      assert.throws(() => running.services.auth.revokeToken(memberToken.token.id));
      const afterRevoke = await runKn(['projects'], {
        cwd: repoDir,
        env: { KUMANODE_HOME: remoteHome },
      });
      assert.equal(afterRevoke.code, 4);
    } finally {
      rmSync(remoteHome, { recursive: true, force: true });
    }

    // Disabling a member hard-deletes all of their remaining tokens (including paired browser cookie token)
    assert.equal(
      running.services.auth.listTokens().some(t => t.memberId === member.id),
      true,
    );
    running.services.auth.disableMember(member.id);
    assert.equal(
      running.services.auth.listTokens().some(t => t.memberId === member.id),
      false,
    );

    // Also test `.kumaplatform/` coexistence guard in `kn rules apply`
    mkdirSync(join(repoDir, '.kumaplatform'), { recursive: true });
    const kpBlocked = await runKn(['rules', 'apply'], { cwd: repoDir, env });
    assert.equal(kpBlocked.code, 1);
    assert.ok(kpBlocked.stderr.includes('.kumaplatform'));
  } finally {
    await running.close();
    execFileSync('git', ['worktree', 'remove', '--force', wtDir], { cwd: repoDir, stdio: 'ignore' });
    rmSync(dataDir, { recursive: true, force: true });
    rmSync(homeDir, { recursive: true, force: true });
    rmSync(repoDir, { recursive: true, force: true });
  }
});
