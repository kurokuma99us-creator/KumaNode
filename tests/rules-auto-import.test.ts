/**
 * @file End-to-end verification for automatic integration-branch project rules import, three-way comparison,
 * worktree/dirty-tree isolation, two-sided conflict reporting and `kn rules apply --force` protection.
 */
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import type { ProjectRulesInspection, ProjectRulesResponse, RulesAutoImportRecord } from '../shared/domain/rules.ts';
import { PROJECT_ENTRY_PATH } from '../shared/domain/rules.ts';
import type { AuditLogEntry } from '../shared/domain/writeback.ts';
import { startServer } from '../server/index.ts';

const CLI_BIN = resolve(import.meta.dirname, '..', 'dist-cli', 'kn.mjs');

function git(cwd: string, args: string[]): string {
  return execFileSync('git', args, { cwd, encoding: 'utf8', windowsHide: true }).trim();
}

function runKn(
  args: string[],
  opts: { cwd: string; env: Record<string, string> },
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
    child.stdin.end();
    child.on('close', code => {
      resolvePromise({ code: code ?? 1, stdout, stderr });
    });
  });
}

async function waitFor<T>(fn: () => Promise<T | null>, timeoutMs = 4_000, stepMs = 80): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const result = await fn();
    if (result !== null) return result;
    await new Promise(r => setTimeout(r, stepMs));
  }
  throw new Error(`Timed out after ${timeoutMs}ms waiting for condition`);
}

function initTempRepo(): string {
  const repoDir = mkdtempSync(join(tmpdir(), 'kn-auto-import-repo-'));
  git(repoDir, ['init', '-b', 'main']);
  git(repoDir, ['config', 'user.email', 'dev@kumanode.local']);
  git(repoDir, ['config', 'user.name', 'Dev']);
  git(repoDir, ['config', 'core.autocrlf', 'false']);
  writeFileSync(join(repoDir, 'README.md'), '# Demo Repo\n', 'utf8');
  git(repoDir, ['add', '.']);
  git(repoDir, ['commit', '-m', 'init']);
  return repoDir;
}

test('rules auto-import: main commits auto-import project rules & skills, ignore dirty worktree & task branches, and audit', async () => {
  const dataDir = mkdtempSync(join(tmpdir(), 'kn-auto-data-'));
  const homeDir = mkdtempSync(join(tmpdir(), 'kn-auto-home-'));
  const repoDir = initTempRepo();
  const wtDir = join(mkdtempSync(join(tmpdir(), 'kn-auto-wt-parent-')), 'wt-task');

  const running = await startServer({
    port: 0,
    dataDirectory: dataDir,
    writeDiscovery: false,
    enableDemoListeners: false,
    enableBackupScheduler: false,
    enableRulesAutoImport: true,
    rulesAutoImportIntervalMs: 120,
  });

  try {
    const base = running.url;
    const env = { KN_URL: base, KUMANODE_HOME: homeDir };

    // 1. Create project, register a project-owned skill, apply rules and commit clean baseline on main.
    const projRes = await fetch(`${base}/api/projects`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: '自動匯入測試專案', kind: 'h5-game', localPath: repoDir }),
    });
    assert.equal(projRes.status, 201);
    const { project } = (await projRes.json()) as { project: { id: string } };

    const view0 = (await (await fetch(`${base}/api/projects/${project.id}/rules`)).json()) as ProjectRulesResponse;
    const skillPath = '.agents/skills/custom-flow/SKILL.md';
    const addSkillRes = await fetch(`${base}/api/projects/${project.id}/rules`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        revision: view0.project.revision,
        path: skillPath,
        file: {
          path: skillPath,
          content: '---\nname: custom-flow\ndescription: 測試用專案技能。\n---\n\n# 專案技能 v1\n',
        },
      }),
    });
    assert.equal(addSkillRes.status, 200);

    const apply0 = await runKn(['rules', 'apply'], { cwd: repoDir, env });
    assert.equal(apply0.code, 0, apply0.stderr);
    git(repoDir, ['add', '.']);
    git(repoDir, ['commit', '-m', 'chore: apply baseline rules']);

    const status0 = await runKn(['rules', 'status', '--json'], { cwd: repoDir, env });
    assert.equal(status0.code, 0, status0.stderr);
    assert.equal((JSON.parse(status0.stdout) as { state: string; conflictCount: number }).conflictCount, 0);

    // 2. Commit project rule + project skill + new project rule file (including UTF-8 Chinese filename) on main
    const readmeV1 = '# 專案規範 v1\n\n由 main 自動匯入第一版。\n';
    const skillV2 = '---\nname: custom-flow\ndescription: 測試用專案技能（更新版）。\n---\n\n# 專案技能 v2\n';
    const addedRule = '# 新增規範檔\n\n自動匯入新增測試。\n';
    const chineseRulePath = 'rules/project/中文規範.md';
    const chineseRule = '# 中文檔名規範\n\n驗證 Windows 中文路徑匯入。\n';
    writeFileSync(join(repoDir, PROJECT_ENTRY_PATH), readmeV1, 'utf8');
    writeFileSync(join(repoDir, skillPath), skillV2, 'utf8');
    writeFileSync(join(repoDir, 'rules', 'project', 'extra.md'), addedRule, 'utf8');
    writeFileSync(join(repoDir, chineseRulePath), chineseRule, 'utf8');
    git(repoDir, ['add', '.']);
    git(repoDir, ['commit', '-m', 'docs: update project rules v1']);
    const commit1 = git(repoDir, ['rev-parse', 'HEAD']);

    // Wait for background poller (without manually triggering any import API!)
    const synced1 = await waitFor(async () => {
      const draft = running.services.rules.getProjectDraft(project.id);
      const readme = draft.files.find(f => f.path === PROJECT_ENTRY_PATH);
      return readme?.content === readmeV1 ? draft : null;
    });
    assert.equal(synced1.files.find(f => f.path === skillPath)?.content, skillV2);
    assert.equal(synced1.files.find(f => f.path === 'rules/project/extra.md')?.content, addedRule);
    assert.equal(synced1.files.find(f => f.path === chineseRulePath)?.content, chineseRule);

    // Inspect reports latest auto-import commit & zero conflicts
    const inspect1 = (await (
      await fetch(`${base}/api/projects/${project.id}/rules/inspect`)
    ).json()) as ProjectRulesInspection;
    assert.equal(inspect1.conflictCount, 0);
    assert.equal(inspect1.lastAutoImport?.commit, commit1);
    assert.equal(inspect1.lastAutoImport?.shortSha, commit1.slice(0, 7));
    assert.ok(inspect1.lastAutoImport?.files.includes(PROJECT_ENTRY_PATH));
    assert.ok(inspect1.lastAutoImport?.files.includes(skillPath));
    assert.ok(inspect1.lastAutoImport?.files.includes('rules/project/extra.md'));

    // Audit log records auto-import with commit SHA
    const auditRes = (await (await fetch(`${base}/api/audit?projectId=${project.id}&limit=20`)).json()) as {
      entries: AuditLogEntry[];
    };
    const autoAudit = auditRes.entries.find(
      e => e.action === 'rules.project.auto-import' && e.summary.includes(commit1.slice(0, 7)),
    );
    assert.ok(autoAudit, 'expected auto-import audit log entry referencing commit SHA');
    assert.equal(autoAudit.via, 'auto');

    // `kn rules status` has zero conflicts (only version stamp / manifest left to apply)
    const status1 = await runKn(['rules', 'status', '--json'], { cwd: repoDir, env });
    assert.equal(status1.code, 0, status1.stderr);
    const parsedStatus1 = JSON.parse(status1.stdout) as {
      conflictCount: number;
      changes: { path: string }[];
      lastAutoImport: RulesAutoImportRecord | null;
    };
    assert.equal(parsedStatus1.conflictCount, 0);
    assert.equal(parsedStatus1.lastAutoImport?.commit, commit1);
    assert.ok(
      parsedStatus1.changes.every(c => c.path === 'AGENTS.md' || c.path === 'rules/.kn-manifest.json'),
      `expected only version/manifest updates pending, got ${JSON.stringify(parsedStatus1.changes)}`,
    );

    // 3. Second consecutive main commit WITHOUT running `kn rules apply` still auto-imports cleanly (no false conflict)
    //    and deletes `rules/project/extra.md` from KN when deleted in main.
    const readmeV2 = '# 專案規範 v2\n\n連續第二次提交（尚未套用 manifest）。\n';
    writeFileSync(join(repoDir, PROJECT_ENTRY_PATH), readmeV2, 'utf8');
    unlinkSync(join(repoDir, 'rules', 'project', 'extra.md'));
    git(repoDir, ['add', '-A']);
    git(repoDir, ['commit', '-m', 'docs: update project rules v2 and delete extra']);
    const commit2 = git(repoDir, ['rev-parse', 'HEAD']);

    const synced2 = await waitFor(async () => {
      const draft = running.services.rules.getProjectDraft(project.id);
      const readme = draft.files.find(f => f.path === PROJECT_ENTRY_PATH);
      return readme?.content === readmeV2 ? draft : null;
    });
    assert.equal(
      synced2.files.some(f => f.path === 'rules/project/extra.md'),
      false,
      'deleted project rule in main should be removed from KN',
    );
    const inspect2 = (await (
      await fetch(`${base}/api/projects/${project.id}/rules/inspect`)
    ).json()) as ProjectRulesInspection;
    assert.equal(inspect2.conflictCount, 0);
    assert.equal(inspect2.lastAutoImport?.commit, commit2);

    // 4. Uncommitted dirty working tree edits MUST NOT be auto-imported, NOT reported as conflicts,
    //    and NOT overwritten by `kn rules apply` (even when a common rule is updated).
    const dirtyDraft = '# 未提交的半成品草稿\n\n不應進 KN，也不應被 apply 覆蓋。\n';
    writeFileSync(join(repoDir, PROJECT_ENTRY_PATH), dirtyDraft, 'utf8');
    // Also advance main with an unrelated file while README.md is dirty
    writeFileSync(join(repoDir, 'unrelated.txt'), 'hello\n', 'utf8');
    git(repoDir, ['add', 'unrelated.txt']);
    git(repoDir, ['commit', '-m', 'chore: unrelated commit while rules dirty']);
    await new Promise(r => setTimeout(r, 350));

    assert.equal(
      running.services.rules.getProjectDraft(project.id).files.find(f => f.path === PROJECT_ENTRY_PATH)?.content,
      readmeV2,
      'uncommitted worktree edit must never be auto-imported',
    );
    const statusDirty = await runKn(['rules', 'status', '--json'], { cwd: repoDir, env });
    assert.equal(statusDirty.code, 0, statusDirty.stderr);
    const parsedDirty = JSON.parse(statusDirty.stdout) as {
      conflictCount: number;
      localAheadCount: number;
      localAhead: { path: string; action: string }[];
    };
    assert.equal(parsedDirty.conflictCount, 0);
    assert.equal(parsedDirty.localAheadCount, 1);
    assert.equal(parsedDirty.localAhead[0]?.path, PROJECT_ENTRY_PATH);
    assert.equal(parsedDirty.localAhead[0]?.action, 'keep-local');

    // Running `kn rules apply` (and `--force`) must preserve the newer local project rule!
    const applyWithDirty = await runKn(['rules', 'apply', '--force'], { cwd: repoDir, env });
    assert.equal(applyWithDirty.code, 0, applyWithDirty.stderr);
    assert.equal(readFileSync(join(repoDir, PROJECT_ENTRY_PATH), 'utf8'), dirtyDraft);

    // Restore clean working tree on main and commit manifest sync before worktree test
    git(repoDir, ['checkout', '--', PROJECT_ENTRY_PATH]);
    const applyClean = await runKn(['rules', 'apply'], { cwd: repoDir, env });
    assert.equal(applyClean.code, 0, applyClean.stderr);
    git(repoDir, ['add', '.']);
    git(repoDir, ['commit', '-m', 'chore: sync manifest']);

    // 5. Commit in a task worktree branch MUST NOT trigger auto-import until merged into main!
    git(repoDir, ['worktree', 'add', '-b', 'feat/N-178-branch-only', wtDir, 'main']);
    const branchReadme = '# 任務分支改動\n\n未合併前不可進入 KN。\n';
    writeFileSync(join(wtDir, PROJECT_ENTRY_PATH), branchReadme, 'utf8');
    git(wtDir, ['add', PROJECT_ENTRY_PATH]);
    git(wtDir, ['commit', '-m', 'docs: branch rule change']);
    await new Promise(r => setTimeout(r, 350));

    assert.equal(
      running.services.rules.getProjectDraft(project.id).files.find(f => f.path === PROJECT_ENTRY_PATH)?.content,
      readmeV2,
      'task branch commit in worktree must NOT trigger auto-import',
    );
    // Worktree `kn rules status` should NOT report conflict either
    const wtStatus = await runKn(['rules', 'status', '--json'], { cwd: wtDir, env });
    assert.equal(wtStatus.code, 0, wtStatus.stderr);
    assert.equal((JSON.parse(wtStatus.stdout) as { conflictCount: number }).conflictCount, 0);

    // Merge task branch into main -> NOW auto-import picks it up!
    git(repoDir, ['merge', '--no-ff', 'feat/N-178-branch-only', '-m', 'merge: branch rule change']);
    const mergeCommit = git(repoDir, ['rev-parse', 'HEAD']);
    const syncedMerged = await waitFor(async () => {
      const draft = running.services.rules.getProjectDraft(project.id);
      const readme = draft.files.find(f => f.path === PROJECT_ENTRY_PATH);
      return readme?.content === branchReadme ? draft : null;
    });
    assert.equal(syncedMerged.files.find(f => f.path === PROJECT_ENTRY_PATH)?.content, branchReadme);
    const inspectMerged = (await (
      await fetch(`${base}/api/projects/${project.id}/rules/inspect`)
    ).json()) as ProjectRulesInspection;
    assert.equal(inspectMerged.lastAutoImport?.commit, mergeCommit);

    // 6. Common rule edits committed on main must NOT auto-import into KN common template
    const commonBefore = running.services.rules.getCommonDraft('h5-game').revision;
    writeFileSync(join(repoDir, 'rules', 'common', 'delivery.md'), '# 通用檔本地竄改\n', 'utf8');
    git(repoDir, ['add', 'rules/common/delivery.md']);
    git(repoDir, ['commit', '-m', 'chore: touch common rule']);
    const finalCommitCount = git(repoDir, ['rev-list', '--count', 'HEAD']);
    await new Promise(r => setTimeout(r, 350));
    assert.equal(running.services.rules.getCommonDraft('h5-game').revision, commonBefore);
    assert.equal(
      git(repoDir, ['rev-list', '--count', 'HEAD']),
      finalCommitCount,
      'auto-import must NEVER create Git commits',
    );
  } finally {
    await running.close();
    if (existsSync(wtDir)) {
      git(repoDir, ['worktree', 'remove', '--force', wtDir]);
    }
    rmSync(dataDir, { recursive: true, force: true });
    rmSync(homeDir, { recursive: true, force: true });
    rmSync(repoDir, { recursive: true, force: true });
  }
});

test('rules auto-import: reference files of a project skill follow it; files under common or unknown skills are ignored', async () => {
  const dataDir = mkdtempSync(join(tmpdir(), 'kn-auto-ref-data-'));
  const homeDir = mkdtempSync(join(tmpdir(), 'kn-auto-ref-home-'));
  const repoDir = initTempRepo();

  const running = await startServer({
    port: 0,
    dataDirectory: dataDir,
    writeDiscovery: false,
    enableDemoListeners: false,
    enableBackupScheduler: false,
    enableRulesAutoImport: true,
    rulesAutoImportIntervalMs: 120,
  });

  try {
    const base = running.url;
    const env = { KN_URL: base, KUMANODE_HOME: homeDir };
    const projRes = await fetch(`${base}/api/projects`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: '參考檔自動匯入', kind: 'h5-game', localPath: repoDir }),
    });
    assert.equal(projRes.status, 201);
    const { project } = (await projRes.json()) as { project: { id: string } };

    const view0 = (await (await fetch(`${base}/api/projects/${project.id}/rules`)).json()) as ProjectRulesResponse;
    const skillPath = '.agents/skills/custom-flow/SKILL.md';
    const addSkillRes = await fetch(`${base}/api/projects/${project.id}/rules`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        revision: view0.project.revision,
        path: skillPath,
        file: {
          path: skillPath,
          content: '---\nname: custom-flow\ndescription: 測試用專案技能。\n---\n\n# 專案技能\n',
        },
      }),
    });
    assert.equal(addSkillRes.status, 200);
    const apply0 = await runKn(['rules', 'apply'], { cwd: repoDir, env });
    assert.equal(apply0.code, 0, apply0.stderr);
    git(repoDir, ['add', '.']);
    git(repoDir, ['commit', '-m', 'chore: apply baseline rules']);

    // 1. A brand-new reference file (not in the manifest) of the project skill is imported from main; a file under
    //    a common skill, a nested one and one without a skill are not.
    const refPath = '.agents/skills/custom-flow/references/cases.md';
    const strayPaths = [
      '.agents/skills/h5-demo-publish/references/stray.md',
      '.agents/skills/custom-flow/references/deep/nested.md',
      '.agents/skills/no-such-skill/references/orphan.md',
    ];
    const writeRepoFile = (rel: string, content: string) => {
      mkdirSync(join(repoDir, rel, '..'), { recursive: true });
      writeFileSync(join(repoDir, rel), content, 'utf8');
    };
    const refV1 = '# 失敗案例\n\n- 案例一。\n';
    writeRepoFile(refPath, refV1);
    for (const stray of strayPaths) writeRepoFile(stray, '# 不該匯入\n');
    git(repoDir, ['add', '.']);
    git(repoDir, ['commit', '-m', 'docs: add skill reference files']);
    const commit1 = git(repoDir, ['rev-parse', 'HEAD']);

    const synced1 = await waitFor(async () => {
      const draft = running.services.rules.getProjectDraft(project.id);
      return draft.files.find(f => f.path === refPath)?.content === refV1 ? draft : null;
    });
    for (const stray of strayPaths) {
      assert.equal(
        synced1.files.some(f => f.path === stray),
        false,
        stray,
      );
    }
    const inspect1 = (await (
      await fetch(`${base}/api/projects/${project.id}/rules/inspect`)
    ).json()) as ProjectRulesInspection;
    assert.equal(inspect1.conflictCount, 0);
    assert.equal(inspect1.lastAutoImport?.commit, commit1);
    assert.deepEqual(inspect1.lastAutoImport?.files, [refPath]);
    const merged1 = running.services.rules.getMergedForProject(project.id);
    assert.equal(merged1.files.find(f => f.path === refPath)?.owner, 'project');
    assert.ok(!merged1.files.some(f => strayPaths.includes(f.path)));

    // 2. Editing the reference file on main updates KN; deleting it removes it, the skill stays
    const refV2 = '# 失敗案例\n\n- 案例一。\n- 案例二。\n';
    writeRepoFile(refPath, refV2);
    git(repoDir, ['add', '.']);
    git(repoDir, ['commit', '-m', 'docs: update reference']);
    await waitFor(async () => {
      const draft = running.services.rules.getProjectDraft(project.id);
      return draft.files.find(f => f.path === refPath)?.content === refV2 ? draft : null;
    });

    unlinkSync(join(repoDir, refPath));
    git(repoDir, ['add', '-A']);
    git(repoDir, ['commit', '-m', 'docs: remove reference']);
    const synced3 = await waitFor(async () => {
      const draft = running.services.rules.getProjectDraft(project.id);
      return draft.files.some(f => f.path === refPath) ? null : draft;
    });
    assert.ok(synced3.files.some(f => f.path === skillPath));
    const inspect3 = (await (
      await fetch(`${base}/api/projects/${project.id}/rules/inspect`)
    ).json()) as ProjectRulesInspection;
    assert.equal(inspect3.conflictCount, 0);
  } finally {
    await running.close();
    rmSync(dataDir, { recursive: true, force: true });
    rmSync(homeDir, { recursive: true, force: true });
    rmSync(repoDir, { recursive: true, force: true });
  }
});

test('rules three-way conflict: both web and repo edits block auto-import, explain both sides, and block apply --force', async () => {
  const dataDir = mkdtempSync(join(tmpdir(), 'kn-conflict-data-'));
  const homeDir = mkdtempSync(join(tmpdir(), 'kn-conflict-home-'));
  const repoDir = initTempRepo();

  const running = await startServer({
    port: 0,
    dataDirectory: dataDir,
    writeDiscovery: false,
    enableDemoListeners: false,
    enableBackupScheduler: false,
    enableRulesAutoImport: true,
    rulesAutoImportIntervalMs: 120,
  });

  try {
    const base = running.url;
    const env = { KN_URL: base, KUMANODE_HOME: homeDir };

    const projRes = await fetch(`${base}/api/projects`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: '衝突保護測試', kind: 'h5-game', localPath: repoDir }),
    });
    assert.equal(projRes.status, 201);
    const { project } = (await projRes.json()) as { project: { id: string } };

    // Apply baseline and commit to main
    const apply0 = await runKn(['rules', 'apply'], { cwd: repoDir, env });
    assert.equal(apply0.code, 0, apply0.stderr);
    git(repoDir, ['add', '.']);
    git(repoDir, ['commit', '-m', 'chore: apply baseline']);

    // Step A: Web-only edit (repo unchanged) -> stays clean outdated, NOT overwritten by auto-import, applies cleanly
    const view0 = (await (await fetch(`${base}/api/projects/${project.id}/rules`)).json()) as ProjectRulesResponse;
    const origReadme = view0.project.files.find(f => f.path === PROJECT_ENTRY_PATH)?.content ?? '';
    const webOnlyReadme = `${origReadme}\n## 網頁先改的一段\n\n這段只由網頁新增。\n`;
    const webSave1 = await fetch(`${base}/api/projects/${project.id}/rules`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        revision: view0.project.revision,
        path: PROJECT_ENTRY_PATH,
        file: { path: PROJECT_ENTRY_PATH, content: webOnlyReadme },
      }),
    });
    assert.equal(webSave1.status, 200);

    const statusWebOnly = await runKn(['rules', 'status', '--json'], { cwd: repoDir, env });
    assert.equal(statusWebOnly.code, 0, statusWebOnly.stderr);
    const parsedWebOnly = JSON.parse(statusWebOnly.stdout) as { state: string; conflictCount: number };
    assert.equal(parsedWebOnly.state, 'outdated');
    assert.equal(parsedWebOnly.conflictCount, 0);

    const applyWebOnly = await runKn(['rules', 'apply'], { cwd: repoDir, env });
    assert.equal(applyWebOnly.code, 0, applyWebOnly.stderr);
    assert.equal(readFileSync(join(repoDir, PROJECT_ENTRY_PATH), 'utf8'), webOnlyReadme);
    git(repoDir, ['add', '.']);
    git(repoDir, ['commit', '-m', 'chore: apply web-only rule update']);

    // Step B: Now BOTH web UI AND main edit rules/project/README.md differently -> TRUE 3-way conflict!
    const view1 = (await (await fetch(`${base}/api/projects/${project.id}/rules`)).json()) as ProjectRulesResponse;
    const webDiverged = `${webOnlyReadme}\n## 網頁端衝突條款\n\n網頁修改了這裡。\n`;
    const repoDiverged = `${webOnlyReadme}\n## 倉庫端衝突條款\n\n倉庫修改了這裡。\n`;

    const webSave2 = await fetch(`${base}/api/projects/${project.id}/rules`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        revision: view1.project.revision,
        path: PROJECT_ENTRY_PATH,
        file: { path: PROJECT_ENTRY_PATH, content: webDiverged },
      }),
    });
    assert.equal(webSave2.status, 200);

    writeFileSync(join(repoDir, PROJECT_ENTRY_PATH), repoDiverged, 'utf8');
    git(repoDir, ['add', PROJECT_ENTRY_PATH]);
    git(repoDir, ['commit', '-m', 'docs: diverging repo change']);
    const conflictCommit = git(repoDir, ['rev-parse', 'HEAD']);

    // Wait for auto-import to detect the conflict
    const inspectConflict = await waitFor(async () => {
      const res = (await (
        await fetch(`${base}/api/projects/${project.id}/rules/inspect`)
      ).json()) as ProjectRulesInspection;
      return res.lastAutoImportConflict?.commit === conflictCommit ? res : null;
    });

    // KN DB must NOT have been overwritten by auto-import
    assert.equal(
      running.services.rules.getProjectDraft(project.id).files.find(f => f.path === PROJECT_ENTRY_PATH)?.content,
      webDiverged,
      'auto-import must NOT overwrite KN web edit on two-sided conflict',
    );
    assert.equal(inspectConflict.state, 'conflict');
    assert.equal(inspectConflict.conflictCount, 1);
    const conflictEntry = inspectConflict.lastAutoImportConflict?.files.find(f => f.path === PROJECT_ENTRY_PATH);
    assert.ok(conflictEntry, 'expected conflict detail for rules/project/README.md');
    assert.ok(conflictEntry.knChange.includes('網頁端衝突條款'), `knChange missing summary: ${conflictEntry.knChange}`);
    assert.ok(
      conflictEntry.repoChange.includes('倉庫端衝突條款'),
      `repoChange missing summary: ${conflictEntry.repoChange}`,
    );

    // `kn rules status` reports conflict explaining BOTH sides
    const statusConflict = await runKn(['rules', 'status'], { cwd: repoDir, env });
    assert.equal(statusConflict.code, 0, statusConflict.stderr);
    assert.ok(statusConflict.stdout.includes('衝突'));
    assert.ok(statusConflict.stdout.includes('網頁端衝突條款'));
    assert.ok(statusConflict.stdout.includes('倉庫端衝突條款'));

    // `kn rules apply --force` MUST refuse and MUST NOT overwrite the newer repo project rule file!
    const forceBlocked = await runKn(['rules', 'apply', '--force'], { cwd: repoDir, env });
    assert.equal(forceBlocked.code, 1, 'kn rules apply --force must exit 1 on protected project rule conflict');
    assert.ok(forceBlocked.stderr.includes('--force'));
    assert.ok(forceBlocked.stderr.includes('匯入') || forceBlocked.stderr.includes('合併'));
    assert.equal(
      readFileSync(join(repoDir, PROJECT_ENTRY_PATH), 'utf8'),
      repoDiverged,
      'kn rules apply --force MUST NOT overwrite newer repo project rule content',
    );

    // Step C: Resolve conflict via manual import-local -> clears conflict and syncs KN to repo version
    const importResolve = await fetch(`${base}/api/projects/${project.id}/rules/import-local`, { method: 'POST' });
    assert.equal(importResolve.status, 200);
    const inspectResolved = (await (
      await fetch(`${base}/api/projects/${project.id}/rules/inspect`)
    ).json()) as ProjectRulesInspection;
    assert.equal(inspectResolved.conflictCount, 0);
    assert.equal(inspectResolved.lastAutoImportConflict, null);
    assert.equal(
      running.services.rules.getProjectDraft(project.id).files.find(f => f.path === PROJECT_ENTRY_PATH)?.content,
      repoDiverged,
    );

    // Step C2: After import (manifest still behind!), a web-only edit should be clean outdated (not false conflict),
    //          while an uncommitted local edit + web edit also blocks `kn rules apply --force`.
    const viewResolved = (await (
      await fetch(`${base}/api/projects/${project.id}/rules`)
    ).json()) as ProjectRulesResponse;
    const webAfterImport = `${repoDiverged}\n## 匯入後網頁再改\n`;
    const webSave3 = await fetch(`${base}/api/projects/${project.id}/rules`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        revision: viewResolved.project.revision,
        path: PROJECT_ENTRY_PATH,
        file: { path: PROJECT_ENTRY_PATH, content: webAfterImport },
      }),
    });
    assert.equal(webSave3.status, 200);
    const statusAfterImportWeb = await runKn(['rules', 'status', '--json'], { cwd: repoDir, env });
    assert.equal(statusAfterImportWeb.code, 0, statusAfterImportWeb.stderr);
    assert.equal((JSON.parse(statusAfterImportWeb.stdout) as { conflictCount: number }).conflictCount, 0);

    // Now make an uncommitted local edit on top -> both web and local changed -> `--force` must refuse!
    const dirtyConflict = `${repoDiverged}\n## 本機未提交衝突修改\n`;
    writeFileSync(join(repoDir, PROJECT_ENTRY_PATH), dirtyConflict, 'utf8');
    const forceDirtyBlocked = await runKn(['rules', 'apply', '--force'], { cwd: repoDir, env });
    assert.equal(forceDirtyBlocked.code, 1);
    assert.equal(readFileSync(join(repoDir, PROJECT_ENTRY_PATH), 'utf8'), dirtyConflict);

    // Restore clean file matching repoDiverged and apply webAfterImport cleanly
    git(repoDir, ['checkout', '--', PROJECT_ENTRY_PATH]);
    const applyAfterWeb = await runKn(['rules', 'apply'], { cwd: repoDir, env });
    assert.equal(applyAfterWeb.code, 0, applyAfterWeb.stderr);
    assert.equal(readFileSync(join(repoDir, PROJECT_ENTRY_PATH), 'utf8'), webAfterImport);

    // Step D: Common rule `--force` still works as before once project rule conflict is cleared
    writeFileSync(join(repoDir, 'rules', 'common', 'delivery.md'), '# 通用檔本地修改\n', 'utf8');
    const forceCommon = await runKn(['rules', 'apply', '--force'], { cwd: repoDir, env });
    assert.equal(forceCommon.code, 0, forceCommon.stderr);
    assert.ok(readFileSync(join(repoDir, 'rules', 'common', 'delivery.md'), 'utf8').includes('授權與維護範圍'));
  } finally {
    await running.close();
    rmSync(dataDir, { recursive: true, force: true });
    rmSync(homeDir, { recursive: true, force: true });
    rmSync(repoDir, { recursive: true, force: true });
  }
});
