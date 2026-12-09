/**
 * @file Comprehensive verification for KN's upgraded multi-file project rules system:
 * built-in templates (general / h5-game / unity-game) link & frontmatter integrity, CRUD & conflict guards,
 * read-only checkout inspection & local import, `kn rules status|diff|apply` lifecycle, and SQLite v1->v2 migration.
 */
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { projectKinds } from '../shared/domain/node.ts';
import type {
  CommonRulesResponse,
  ProjectRulesInspection,
  ProjectRulesResponse,
  RuleTemplateSummary,
} from '../shared/domain/rules.ts';
import {
  COMMON_ENTRY_PATH,
  KN_MANIFEST_PATH,
  PROJECT_ENTRY_PATH,
  WORKFLOW_SKILL_PATH,
} from '../shared/domain/rules.ts';
import { allowedRulePath, validateMarkdownLinks, validateSkillFrontmatter } from '../shared/rules-utils.ts';
import { openRepositories } from '../server/db/index.ts';
import { CURRENT_SCHEMA_VERSION } from '../server/db/schema.ts';
import { startServer } from '../server/index.ts';
import { loadBuiltinTemplateFiles } from '../server/rules/templates.ts';

const CLI_BIN = resolve(import.meta.dirname, '..', 'dist-cli', 'kn.mjs');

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

test('rules templates: all 3 built-in templates have valid paths, frontmatter, zero KP leftovers and zero broken links', () => {
  for (const kind of projectKinds) {
    const files = loadBuiltinTemplateFiles(kind);
    assert.ok(files.length >= 8, `expected >= 8 files for ${kind}, got ${files.length}`);
    assert.ok(
      files.some(f => f.path === COMMON_ENTRY_PATH),
      `${kind} must include AGENTS.md`,
    );
    assert.ok(
      files.some(f => f.path === WORKFLOW_SKILL_PATH),
      `${kind} must include kumanode-workflow skill`,
    );

    const agents = files.find(f => f.path === COMMON_ENTRY_PATH);
    assert.ok(
      agents?.content.includes(`](${PROJECT_ENTRY_PATH})`),
      `${kind} AGENTS.md must link to ${PROJECT_ENTRY_PATH}`,
    );

    for (const file of files) {
      assert.ok(allowedRulePath(file.path, 'common'), `invalid common rule path in ${kind}: ${file.path}`);
      const fmErr = validateSkillFrontmatter(file.path, file.content);
      assert.equal(fmErr, null, `${kind} ${file.path}: ${fmErr}`);
      assert.ok(!/\.kumaplatform|\bKP\b/.test(file.content), `${kind} ${file.path} contains stray KP reference`);
    }

    const linkIssues = validateMarkdownLinks([...files, { path: PROJECT_ENTRY_PATH, content: '# 專案專屬規範\n' }]);
    assert.deepEqual(linkIssues, [], `${kind} has broken relative links: ${JSON.stringify(linkIssues)}`);
  }

  const h5Paths = new Set(loadBuiltinTemplateFiles('h5-game').map(f => f.path));
  assert.ok(h5Paths.has('.agents/skills/h5-demo-publish/SKILL.md'));
  assert.ok(h5Paths.has('.agents/skills/h5-game-runtime/SKILL.md'));
  assert.ok(h5Paths.has('.agents/skills/h5-ui-and-assets/SKILL.md'));
  assert.ok(!h5Paths.has('rules/common/csharp.md'));

  const unityPaths = new Set(loadBuiltinTemplateFiles('unity-game').map(f => f.path));
  assert.ok(unityPaths.has('rules/common/csharp.md'));
  assert.ok(unityPaths.has('.agents/skills/unity-verification/SKILL.md'));
  assert.ok(unityPaths.has('.agents/skills/yooasset-layout/SKILL.md'));
  assert.ok(unityPaths.has('.agents/skills/tde-reuse/SKILL.md'));

  const generalPaths = new Set(loadBuiltinTemplateFiles('general').map(f => f.path));
  assert.ok(!generalPaths.has('rules/common/csharp.md'));
  assert.ok(!generalPaths.has('.agents/skills/h5-demo-publish/SKILL.md'));
});

test('rules API, validation guards, read-only inspect, local import and kn rules status|diff|apply lifecycle', async () => {
  const dataDir = mkdtempSync(join(tmpdir(), 'kn-rules-data-'));
  const homeDir = mkdtempSync(join(tmpdir(), 'kn-rules-home-'));
  const repoDir = mkdtempSync(join(tmpdir(), 'kn-rules-repo-'));

  execFileSync('git', ['init', '-b', 'main'], { cwd: repoDir, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.email', 'dev@kumanode.local'], { cwd: repoDir, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.name', 'Dev'], { cwd: repoDir, stdio: 'ignore' });
  writeFileSync(join(repoDir, 'AGENTS.md'), '# 專案自訂前言\n\n這段前言必須保留。\n', 'utf8');
  execFileSync('git', ['add', '.'], { cwd: repoDir, stdio: 'ignore' });
  execFileSync('git', ['commit', '-m', 'initial'], { cwd: repoDir, stdio: 'ignore' });

  const initialCommits = execFileSync('git', ['rev-list', '--count', 'HEAD'], {
    cwd: repoDir,
    encoding: 'utf8',
  }).trim();

  const running = await startServer({
    port: 0,
    dataDirectory: dataDir,
    writeDiscovery: false,
    enableDemoListeners: false,
    enableBackupScheduler: false,
  });

  try {
    const base = running.url;
    const env = { KN_URL: base, KUMANODE_HOME: homeDir };

    // 1. Templates overview lists all 3 kinds with 0 link issues
    const tplRes = await fetch(`${base}/api/rules/templates`);
    assert.equal(tplRes.status, 200);
    const { templates } = (await tplRes.json()) as { templates: RuleTemplateSummary[] };
    assert.deepEqual(
      templates.map(t => t.kind),
      ['h5-game', 'unity-game', 'general'],
    );
    assert.ok(templates.every(t => t.linkIssueCount === 0));

    // 2. Create H5 game project bound to repoDir
    const projRes = await fetch(`${base}/api/projects`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: '星際彈珠', kind: 'h5-game', localPath: repoDir }),
    });
    assert.equal(projRes.status, 201);
    const { project } = (await projRes.json()) as { project: { id: string; kind: string; revision: number } };
    assert.equal(project.kind, 'h5-game');

    // Starter rules/project/README.md is tailored for H5 game
    const pRules0 = (await (await fetch(`${base}/api/projects/${project.id}/rules`)).json()) as ProjectRulesResponse;
    assert.equal(pRules0.kind, 'h5-game');
    assert.equal(pRules0.linkIssues.length, 0);
    const readme0 = pRules0.project.files.find(f => f.path === PROJECT_ENTRY_PATH);
    assert.ok(readme0?.content.includes('kn demo publish'));

    // 3. Validation guards on common & project rules
    const common0 = (await (await fetch(`${base}/api/rules/common?kind=h5-game`)).json()) as CommonRulesResponse;

    // Forbid custom agents/ path
    const badAgents = await fetch(`${base}/api/rules/common`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        kind: 'h5-game',
        revision: common0.draft.revision,
        path: '.agents/agents/custom.md',
        file: { path: '.agents/agents/custom.md', content: '# Forbidden\n' },
      }),
    });
    assert.equal(badAgents.status, 422);

    // Forbid deleting fixed AGENTS.md
    const delAgents = await fetch(`${base}/api/rules/common`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        kind: 'h5-game',
        revision: common0.draft.revision,
        path: COMMON_ENTRY_PATH,
        file: null,
      }),
    });
    assert.equal(delAgents.status, 422);

    // Forbid removing link to rules/project/README.md from AGENTS.md
    const unlinkProject = await fetch(`${base}/api/rules/common`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        kind: 'h5-game',
        revision: common0.draft.revision,
        path: COMMON_ENTRY_PATH,
        file: { path: COMMON_ENTRY_PATH, content: '# No project link\n' },
      }),
    });
    assert.equal(unlinkProject.status, 422);

    // Forbid invalid SKILL.md frontmatter
    const badSkill = await fetch(`${base}/api/projects/${project.id}/rules`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        revision: pRules0.project.revision,
        path: '.agents/skills/custom-check/SKILL.md',
        file: { path: '.agents/skills/custom-check/SKILL.md', content: '# Missing frontmatter\n' },
      }),
    });
    assert.equal(badSkill.status, 422);

    // Forbid colliding skill with common template
    const collideSkill = await fetch(`${base}/api/projects/${project.id}/rules`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        revision: pRules0.project.revision,
        path: '.agents/skills/h5-demo-publish/SKILL.md',
        file: {
          path: '.agents/skills/h5-demo-publish/SKILL.md',
          content: '---\nname: h5-demo-publish\ndescription: duplicate\n---\n# Dup\n',
        },
      }),
    });
    assert.equal(collideSkill.status, 409);

    // Add valid custom project rule file + check optimistic concurrency (409 on stale revision)
    const addProjectRule = await fetch(`${base}/api/projects/${project.id}/rules`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        revision: pRules0.project.revision,
        path: 'rules/project/balance.md',
        file: { path: 'rules/project/balance.md', content: '# 數值平衡規範\n\n關卡難度曲線規則。\n' },
      }),
    });
    assert.equal(addProjectRule.status, 200);
    const pRules1 = (await addProjectRule.json()) as ProjectRulesResponse;
    assert.ok(pRules1.project.files.some(f => f.path === 'rules/project/balance.md'));

    const staleSave = await fetch(`${base}/api/projects/${project.id}/rules`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        revision: pRules0.project.revision,
        path: 'rules/project/balance.md',
        file: { path: 'rules/project/balance.md', content: '# Stale\n' },
      }),
    });
    assert.equal(staleSave.status, 409);

    // 4. Read-only inspect BEFORE apply must report unmanaged & MUST NOT create any files in repoDir
    const inspectBefore = (await (
      await fetch(`${base}/api/projects/${project.id}/rules/inspect`)
    ).json()) as ProjectRulesInspection;
    assert.equal(inspectBefore.state, 'unmanaged');
    assert.ok(inspectBefore.pendingCount >= 18);
    assert.equal(existsSync(join(repoDir, 'rules')), false, 'server inspect MUST NEVER write to repoDir');

    // 5. `kn rules apply` installs full multi-file tree, preserves AGENTS.md header, creates manifest & 0 commits
    const apply1 = await runKn(['rules', 'apply', '--json'], { cwd: repoDir, env });
    assert.equal(apply1.code, 0, apply1.stderr);
    assert.ok(readFileSync(join(repoDir, 'AGENTS.md'), 'utf8').includes('這段前言必須保留。'));
    assert.ok(readFileSync(join(repoDir, 'CLAUDE.md'), 'utf8').includes('@AGENTS.md'));
    assert.ok(existsSync(join(repoDir, 'rules', 'common', 'delivery.md')));
    assert.ok(existsSync(join(repoDir, 'rules', 'project', 'README.md')));
    assert.ok(existsSync(join(repoDir, 'rules', 'project', 'balance.md')));
    assert.ok(existsSync(join(repoDir, '.agents', 'skills', 'h5-demo-publish', 'SKILL.md')));
    assert.ok(existsSync(join(repoDir, KN_MANIFEST_PATH)));

    // Inspect & `kn rules status` now report `current`
    const inspectAfter = (await (
      await fetch(`${base}/api/projects/${project.id}/rules/inspect`)
    ).json()) as ProjectRulesInspection;
    assert.equal(inspectAfter.state, 'current');
    assert.equal(inspectAfter.pendingCount, 0);
    assert.equal(inspectAfter.conflictCount, 0);

    const statusOk = await runKn(['rules', 'status', '--json'], { cwd: repoDir, env });
    assert.equal(statusOk.code, 0, statusOk.stderr);
    assert.equal((JSON.parse(statusOk.stdout) as { upToDate: boolean; state: string }).upToDate, true);

    // 6. Local edit triggers conflict protection (`kn rules apply` aborts without `--force`, `diff` shows patch, `--force` restores)
    writeFileSync(join(repoDir, 'rules', 'common', 'delivery.md'), '# 本機手動竄改\n', 'utf8');
    const inspectModified = (await (
      await fetch(`${base}/api/projects/${project.id}/rules/inspect`)
    ).json()) as ProjectRulesInspection;
    assert.equal(inspectModified.state, 'modified');
    assert.equal(inspectModified.conflictCount, 1);

    const diffOut = await runKn(['rules', 'diff'], { cwd: repoDir, env });
    assert.equal(diffOut.code, 0, diffOut.stderr);
    assert.ok(diffOut.stdout.includes('rules/common/delivery.md'));
    assert.ok(diffOut.stdout.includes('-# 本機手動竄改'));

    const blockedApply = await runKn(['rules', 'apply'], { cwd: repoDir, env });
    assert.equal(blockedApply.code, 1);
    assert.ok(blockedApply.stderr.includes('衝突'));
    assert.equal(readFileSync(join(repoDir, 'rules', 'common', 'delivery.md'), 'utf8'), '# 本機手動竄改\n');

    const forceApply = await runKn(['rules', 'apply', '--force'], { cwd: repoDir, env });
    assert.equal(forceApply.code, 0, forceApply.stderr);
    assert.ok(readFileSync(join(repoDir, 'rules', 'common', 'delivery.md'), 'utf8').includes('授權與維護範圍'));

    // 7. Deleting a project rule on server cleans it from checkout on next `kn rules apply`
    const delRuleRes = await fetch(`${base}/api/projects/${project.id}/rules`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        revision: pRules1.project.revision,
        path: 'rules/project/balance.md',
        file: null,
      }),
    });
    assert.equal(delRuleRes.status, 200);
    const applyDelete = await runKn(['rules', 'apply'], { cwd: repoDir, env });
    assert.equal(applyDelete.code, 0, applyDelete.stderr);
    assert.equal(existsSync(join(repoDir, 'rules', 'project', 'balance.md')), false);

    // 8. Read-only import from localPath pulls local `rules/project/arch.md` into KN DB
    mkdirSync(join(repoDir, 'rules', 'project'), { recursive: true });
    writeFileSync(join(repoDir, 'rules', 'project', 'arch.md'), '# 本地架構備忘\n\n匯入測試。\n', 'utf8');
    const importRes = await fetch(`${base}/api/projects/${project.id}/rules/import-local`, { method: 'POST' });
    assert.equal(importRes.status, 200);
    const imported = (await importRes.json()) as { imported: string[]; project: { files: { path: string }[] } };
    assert.ok(imported.imported.includes('rules/project/arch.md'));
    assert.ok(imported.project.files.some(f => f.path === 'rules/project/arch.md'));

    // 9. Switch project template kind from h5-game -> unity-game & reset common template test
    const patchKind = await fetch(`${base}/api/projects/${project.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ revision: project.revision, kind: 'unity-game' }),
    });
    assert.equal(patchKind.status, 200);
    const inspectUnity = (await (
      await fetch(`${base}/api/projects/${project.id}/rules/inspect`)
    ).json()) as ProjectRulesInspection;
    assert.equal(inspectUnity.kind, 'unity-game');
    assert.ok(inspectUnity.changes.some(c => c.path === 'rules/common/csharp.md' && c.action === 'add'));

    // Reset common template file after modifying it
    const editCommon = await fetch(`${base}/api/rules/common`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        kind: 'h5-game',
        revision: common0.draft.revision,
        path: 'rules/common/engineering.md',
        file: { path: 'rules/common/engineering.md', content: '# 自訂工程規範\n' },
      }),
    });
    assert.equal(editCommon.status, 200);
    const editedCommon = (await editCommon.json()) as CommonRulesResponse;
    assert.ok(editedCommon.modifiedPaths.includes('rules/common/engineering.md'));

    const resetOne = await fetch(`${base}/api/rules/common/reset`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ kind: 'h5-game', path: 'rules/common/engineering.md' }),
    });
    assert.equal(resetOne.status, 200);
    const afterReset = (await resetOne.json()) as CommonRulesResponse;
    assert.equal(afterReset.modifiedPaths.length, 0);

    // Zero Git commits throughout entire lifecycle
    const finalCommits = execFileSync('git', ['rev-list', '--count', 'HEAD'], {
      cwd: repoDir,
      encoding: 'utf8',
    }).trim();
    assert.equal(finalCommits, initialCommits, 'KN must NEVER create Git commits');
  } finally {
    await running.close();
    rmSync(dataDir, { recursive: true, force: true });
    rmSync(homeDir, { recursive: true, force: true });
    rmSync(repoDir, { recursive: true, force: true });
  }
});

test('sqlite migration: v1 database upgrades in-place to the current version preserving projects and legacy project rules', () => {
  const dir = mkdtempSync(join(tmpdir(), 'kn-v1-migrate-'));
  const dbPath = join(dir, 'kumanode.sqlite');
  try {
    const legacyDb = new DatabaseSync(dbPath);
    legacyDb.exec(`
      CREATE TABLE members (id TEXT PRIMARY KEY, name TEXT NOT NULL, role TEXT NOT NULL, created_at TEXT NOT NULL, disabled_at TEXT);
      CREATE TABLE access_tokens (id TEXT PRIMARY KEY, member_id TEXT NOT NULL, kind TEXT NOT NULL, label TEXT NOT NULL, hash TEXT NOT NULL UNIQUE, created_at TEXT NOT NULL, last_used_at TEXT, revoked_at TEXT);
      CREATE TABLE projects (id TEXT PRIMARY KEY, local_path TEXT NOT NULL DEFAULT '', remote_url TEXT NOT NULL DEFAULT '', integration_branch TEXT NOT NULL DEFAULT 'main', commit_url_template TEXT NOT NULL DEFAULT '', demo_port INTEGER NOT NULL, next_node_seq INTEGER NOT NULL DEFAULT 1, lifecycle TEXT NOT NULL DEFAULT 'active', revision INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
      CREATE TABLE nodes (id TEXT PRIMARY KEY, project_id TEXT NOT NULL, parent_id TEXT, short_code TEXT NOT NULL, title TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'todo', details TEXT NOT NULL DEFAULT '', references_json TEXT NOT NULL DEFAULT '[]', dependencies_json TEXT NOT NULL DEFAULT '[]', images_json TEXT NOT NULL DEFAULT '[]', attachments_json TEXT NOT NULL DEFAULT '[]', git_refs_json TEXT NOT NULL DEFAULT '[]', position INTEGER NOT NULL DEFAULT 0, lifecycle TEXT NOT NULL DEFAULT 'active', revision INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
      CREATE TABLE rule_sets (scope TEXT PRIMARY KEY, agents_content TEXT NOT NULL DEFAULT '', skill_content TEXT NOT NULL DEFAULT '', revision INTEGER NOT NULL DEFAULT 1, updated_at TEXT NOT NULL);
      CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      INSERT INTO projects (id, local_path, remote_url, integration_branch, commit_url_template, demo_port, next_node_seq, lifecycle, revision, created_at, updated_at)
        VALUES ('p-legacy', '', '', 'main', '', 4891, 1, 'active', 1, '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z');
      INSERT INTO nodes (id, project_id, parent_id, short_code, title, status, details, position, lifecycle, revision, created_at, updated_at)
        VALUES ('n-legacy', 'p-legacy', NULL, 'N-0', '舊版專案', 'todo', '', 0, 'active', 1, '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z');
      INSERT INTO rule_sets (scope, agents_content, skill_content, revision, updated_at)
        VALUES ('p-legacy', '舊專案規則內容', '舊專案技能補充', 2, '2026-01-02T00:00:00Z');
      PRAGMA user_version = 1;
    `);
    legacyDb.close();

    const repos = openRepositories({ dataDirectory: dir, dbPath });
    try {
      const ver = Number(repos.db.db.prepare('PRAGMA user_version').get()?.user_version ?? 0);
      assert.equal(ver, CURRENT_SCHEMA_VERSION);
      const proj = repos.nodes.getProject('p-legacy');
      assert.equal(proj.kind, 'general');
      assert.equal(repos.nodes.getRootNode('p-legacy').kind, 'project');
      const migratedFiles = repos.meta.listRuleFiles('project:p-legacy');
      const readme = migratedFiles.find(f => f.path === PROJECT_ENTRY_PATH);
      assert.ok(readme?.content.includes('舊專案規則內容'));
      assert.ok(readme?.content.includes('舊專案技能補充'));
    } finally {
      repos.db.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('sqlite migration: v2 database purges revoked tokens and drops revoked_at column', () => {
  const dir = mkdtempSync(join(tmpdir(), 'kn-v2-migrate-'));
  const dbPath = join(dir, 'kumanode.sqlite');
  try {
    const v2Db = new DatabaseSync(dbPath);
    v2Db.exec(`
      CREATE TABLE members (id TEXT PRIMARY KEY, name TEXT NOT NULL, role TEXT NOT NULL, created_at TEXT NOT NULL, disabled_at TEXT);
      CREATE TABLE access_tokens (id TEXT PRIMARY KEY, member_id TEXT NOT NULL REFERENCES members(id) ON DELETE CASCADE, kind TEXT NOT NULL, label TEXT NOT NULL, hash TEXT NOT NULL UNIQUE, created_at TEXT NOT NULL, last_used_at TEXT, revoked_at TEXT);
      INSERT INTO members (id, name, role, created_at) VALUES ('m-owner', '擁有者', 'owner', '2026-01-01T00:00:00Z');
      INSERT INTO access_tokens (id, member_id, kind, label, hash, created_at, revoked_at)
        VALUES ('tok-active', 'm-owner', 'cli', 'active-cli', 'hash-active', '2026-01-01T00:00:00Z', NULL);
      INSERT INTO access_tokens (id, member_id, kind, label, hash, created_at, revoked_at)
        VALUES ('tok-revoked', 'm-owner', 'cli', 'revoked-cli', 'hash-revoked', '2026-01-02T00:00:00Z', '2026-01-03T00:00:00Z');
      PRAGMA user_version = 2;
    `);
    v2Db.close();

    const repos = openRepositories({ dataDirectory: dir, dbPath });
    try {
      const ver = Number(repos.db.db.prepare('PRAGMA user_version').get()?.user_version ?? 0);
      assert.equal(ver, CURRENT_SCHEMA_VERSION);
      const cols = repos.db.db.prepare('PRAGMA table_info(access_tokens)').all() as { name?: string }[];
      assert.equal(
        cols.some(col => col.name === 'revoked_at'),
        false,
      );
      const tokens = repos.auth.listPublicTokens();
      assert.equal(tokens.length, 1);
      assert.equal(tokens[0]?.id, 'tok-active');
    } finally {
      repos.db.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
