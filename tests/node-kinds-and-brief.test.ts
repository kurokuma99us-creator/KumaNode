/**
 * @file Node kinds (project / group / task), kind-aware delivery closing, proposal withdrawal, progress supersession,
 * required-section lint and the per-kind start brief.
 */
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { formatAgentStartCommand } from '../shared/copy-format.ts';
import { formatNodeBrief, type NodeBrief } from '../shared/node-brief.ts';
import { formatNodeTemplate, lintNodeDetails } from '../shared/node-template.ts';
import { extractMarkdownSections, PROPOSAL_TEMPLATES } from '../shared/proposal-format.ts';
import { openRepositories } from '../server/db/index.ts';
import { CURRENT_SCHEMA_VERSION } from '../server/db/schema.ts';
import { startServer } from '../server/index.ts';

const TASK_BRIEF = `## 目標
做出戰鬥模擬。
## 範圍與不做
固定步長；不做畫面。
## 依據
計劃書.md §3.1
## 驗收
- [ ] 同一組輸入重播兩次結果一致
## 產出
\`src/sim/\`
## 權限
可在任務分支提交。`;

const GROUP_BRIEF = `## 目標
只回答一個問題：打起來好不好玩。
## 範圍與不做
1v1 到 3v3。
## 完成條件
使用者試玩判斷好玩。
## 拆分方式
戰鬥核心先行。`;

function extractCookie(res: Response): string {
  return (res.headers.get('set-cookie') ?? '').split(';')[0] ?? '';
}

test('node template lint: required sections per kind, empty sections and swallowed backticks', () => {
  assert.deepEqual(lintNodeDetails('task', TASK_BRIEF).missing, []);
  const partial = lintNodeDetails('task', '## 目標\n做事\n## 驗收\n');
  assert.ok(partial.missing.includes('權限'));
  assert.deepEqual(partial.empty, ['驗收']);
  assert.deepEqual(lintNodeDetails('group', GROUP_BRIEF).missing, []);
  assert.ok(lintNodeDetails('task', `${TASK_BRIEF}\n結果一致（\npm test）`).warnings.length > 0);
  const template = formatNodeTemplate('project');
  assert.ok(template.includes('## 管理職責') && template.includes('## 依據文件'));
  // Only real dependencies are ordered; tasks sharing files may run at the same time.
  const groupTemplate = formatNodeTemplate('group');
  assert.ok(groupTemplate.includes('只有真的相依才排先後') && groupTemplate.includes('改到同一批檔案也可以'));
  assert.ok(groupTemplate.includes('共用的部分列到檔案，寫明誰後合併、後合併的負責什麼'));
  assert.ok(!groupTemplate.includes('目錄不重疊') && !groupTemplate.includes('合併做法'));
  // A template alone is not a valid brief: every section is still empty.
  assert.equal(lintNodeDetails('task', formatNodeTemplate('task')).empty.length, 6);
});

test('plan template is a decision sheet: decisions first, no implementation sections', () => {
  const plan = PROPOSAL_TEMPLATES.plan;
  assert.ok(plan.startsWith('## 要你決定的事'));
  assert.ok(plan.includes('## 做完你會看到什麼') && plan.includes('## 這次不做'));
  assert.ok(!/執行方案|現況與前置核對|驗收方式/.test(plan));
  assert.ok(plan.split('\n').length <= 25);
  assert.ok(extractMarkdownSections(plan)[0]?.isDecision, 'the decision section is highlighted in the web view');
});

test('dispatch message differs per kind and names the node by title first', () => {
  const root = formatAgentStartCommand({ shortCode: 'N-0', title: 'Demo', kind: 'project' }, 'Demo');
  assert.ok(root.includes('管理者') && root.includes('kn review submit') && root.includes('kn node start N-0'));
  const group = formatAgentStartCommand({ shortCode: 'N-2', title: 'M1', kind: 'group' }, 'Demo');
  assert.ok(group.includes('「M1」（N-2）') && group.includes('子節點全部完成'));
  const task = formatAgentStartCommand(
    { shortCode: 'N-9', title: '戰鬥模擬', kind: 'task', executor: 'Codex' },
    'Demo',
  );
  assert.ok(task.includes('任務「戰鬥模擬」（N-9）') && task.includes('Codex') && task.includes('kn deliver'));
});

test('node kinds: closing rules, withdrawal, supersession and start brief', async () => {
  const dataDir = mkdtempSync(join(tmpdir(), 'kn-kinds-test-'));
  const running = await startServer({
    port: 0,
    dataDirectory: dataDir,
    writeDiscovery: false,
    enableDemoListeners: false,
    enableBackupScheduler: false,
  });
  const json = (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) =>
    fetch(`${running.url}${path}`, {
      method,
      headers: { 'Content-Type': 'application/json', ...headers },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });

  try {
    const base = running.url;
    const { project, rootNode } = (await (await json('POST', '/api/projects', { title: '類型測試' })).json()) as {
      project: { id: string };
      rootNode: { kind: string };
    };
    assert.equal(rootNode.kind, 'project');
    const nodes = `/api/projects/${project.id}/nodes`;

    // Lint is enforced only when the CLI asks for it (checkDetails), and --force bypasses it.
    const bad = await json('POST', nodes, {
      title: '缺段落',
      kind: 'task',
      details: '## 目標\n做事',
      checkDetails: true,
    });
    assert.equal(bad.status, 422);
    assert.ok(((await bad.json()) as { error?: string; message?: string }).toString().length > 0);
    const forced = await json('POST', nodes, {
      title: '強制建立',
      kind: 'task',
      details: '隨手寫',
      checkDetails: true,
      force: true,
    });
    assert.equal(forced.status, 201);
    assert.equal((await json('POST', nodes, { title: '子專案', kind: 'project' })).status, 422);

    const m1 = (await (
      await json('POST', nodes, {
        title: 'M1-戰鬥原型',
        kind: 'group',
        labels: ['里程碑'],
        details: GROUP_BRIEF,
        checkDetails: true,
      })
    ).json()) as { node: { shortCode: string; kind: string; labels: string[] } };
    assert.equal(m1.node.kind, 'group');
    assert.deepEqual(m1.node.labels, ['里程碑']);

    const sim = (await (
      await json('POST', nodes, {
        parentRef: m1.node.shortCode,
        title: '戰鬥模擬',
        kind: 'task',
        executor: 'Codex',
        details: TASK_BRIEF,
        checkDetails: true,
      })
    ).json()) as { node: { shortCode: string } };
    const hit = (await (
      await json('POST', nodes, {
        parentRef: m1.node.shortCode,
        title: '受擊與保護',
        kind: 'task',
        details: TASK_BRIEF,
        dependencies: [sim.node.shortCode],
        checkDetails: true,
      })
    ).json()) as { node: { shortCode: string } };

    const cookie = extractCookie(
      await fetch(`${base}/api/auth/local-session`, { method: 'POST', headers: { Origin: base } }),
    );
    const decide = (id: string, state: string, decision = '') =>
      json('POST', `/api/proposals/${id}/decide`, { state, decision }, { Cookie: cookie, Origin: base });

    // Root never closes by delivery; a group cannot deliver while children are open.
    assert.equal((await json('POST', `${nodes}/N-0/proposals`, { kind: 'delivery', summary: '結案' })).status, 409);
    const earlyGroup = await json('POST', `${nodes}/${m1.node.shortCode}/proposals`, {
      kind: 'delivery',
      summary: '太早',
    });
    assert.equal(earlyGroup.status, 409);
    assert.ok(JSON.stringify(await earlyGroup.json()).includes('戰鬥模擬'));

    // Task delivery: approve -> done, with a commit and demo-free artifact recorded for dependants.
    const simDelivery = (await (
      await json('POST', `${nodes}/${sim.node.shortCode}/proposals`, {
        kind: 'delivery',
        summary: '固定步長模擬完成，重播一致',
        commit: 'abc1234def',
        artifacts: [{ label: '模擬', path: 'src/sim/index.ts' }],
      })
    ).json()) as { proposal: { id: string } };
    const simApproved = await decide(simDelivery.proposal.id, 'approved', '通過');
    assert.equal(simApproved.status, 200);
    const simFeedback = ((await simApproved.json()) as { feedback: string }).feedback;
    assert.ok(simFeedback.includes('任務收尾') && simFeedback.includes('刪除任務 worktree'));

    // Group status follows its children: a finished task starts the milestone, but never closes it.
    const statusOf = async (code: string) =>
      (
        (await (await fetch(`${base}${nodes}`)).json()) as { nodes: { shortCode: string; status: string }[] }
      ).nodes.find(n => n.shortCode === code)?.status;
    assert.equal(await statusOf(m1.node.shortCode), 'doing');

    // Withdrawal: submitter-side, CLI allowed, wakes waiters, cannot be decided afterwards.
    const plan = (await (
      await json('POST', `${nodes}/${hit.node.shortCode}/proposals`, {
        kind: 'plan',
        title: '受擊計畫',
        summary: '五級受擊',
      })
    ).json()) as { proposal: { id: string } };
    const waiter = fetch(`${base}/api/proposals/${plan.proposal.id}/wait?timeout=10`).then(
      r => r.json() as Promise<{ decided: boolean; version: { state: string } }>,
    );
    await new Promise(r => setTimeout(r, 60));
    const withdrawn = await json('POST', `/api/proposals/${plan.proposal.id}/withdraw`, { reason: '方向改了' });
    assert.equal(withdrawn.status, 200);
    const waited = await waiter;
    assert.equal(waited.decided, true);
    assert.equal(waited.version.state, 'withdrawn');
    assert.equal((await json('POST', `/api/proposals/${plan.proposal.id}/withdraw`, {})).status, 409);
    assert.equal((await decide(plan.proposal.id, 'approved')).status, 409);
    const inbox = (await (await fetch(`${base}/api/inbox?projectId=${project.id}`)).json()) as { items: unknown[] };
    assert.equal(inbox.items.length, 0);

    // Progress: status entry shown, superseded entries hidden, superseding the last blocker unblocks.
    const addProgress = async (kind: string, text: string) =>
      (
        (await (await json('POST', `${nodes}/${hit.node.shortCode}/progress`, { kind, text })).json()) as {
          progress: { id: string };
        }
      ).progress.id;
    // Milestone decisions reach every task below it; superseded ones and root decisions do not.
    const groupDecision = (text: string) =>
      json('POST', `${nodes}/${m1.node.shortCode}/progress`, { kind: 'decision', text });
    const oldGroupDecision = (await (await groupDecision('場地寬度 800')).json()) as { progress: { id: string } };
    await json('POST', `/api/progress/${oldGroupDecision.progress.id}/supersede`, { reason: '改成 960' });
    await groupDecision('場地寬度 960，兩端可掉出');
    await json('POST', `${nodes}/N-0/progress`, { kind: 'decision', text: '根節點的管理決定' });
    const legacyId = await addProgress('progress', '舊平台：任務會話沒有 Git 權限');
    await addProgress('status', '等使用者派工');
    const blockerId = await addProgress('blocker', '缺美術');
    assert.equal((await json('POST', `/api/progress/${legacyId}/supersede`, {})).status, 422);
    assert.equal((await json('POST', `/api/progress/${legacyId}/supersede`, { reason: 'KP 時代指示' })).status, 200);
    assert.equal((await json('POST', `/api/progress/${blockerId}/supersede`, { reason: '改用替代圖' })).status, 200);

    // A parallel task writing the same directory, and a sent-back review on this task.
    const grab = (await (
      await json('POST', nodes, { parentRef: m1.node.shortCode, title: '抓投', kind: 'task', details: TASK_BRIEF })
    ).json()) as { node: { shortCode: string } };
    await json('PATCH', `${nodes}/${grab.node.shortCode}`, { status: 'doing' });
    const stage = (await (
      await json('POST', nodes, { parentRef: m1.node.shortCode, title: '場地', kind: 'task', details: TASK_BRIEF })
    ).json()) as { node: { shortCode: string } };
    const feel = (await (
      await json('POST', `${nodes}/${hit.node.shortCode}/proposals`, {
        kind: 'review',
        title: '受擊手感',
        summary: '五級',
      })
    ).json()) as { proposal: { id: string } };
    assert.equal((await decide(feel.proposal.id, 'changes', '手感太飄，硬直要更長')).status, 200);

    const ctx = (await (await fetch(`${base}${nodes}/${hit.node.shortCode}`)).json()) as {
      node: Parameters<typeof formatNodeBrief>[0]['node'];
      ancestors: { shortCode: string; title: string }[];
      brief: NodeBrief;
    };
    assert.equal(ctx.node.status, 'doing');
    const text = formatNodeBrief({ node: ctx.node, ancestors: ctx.ancestors, brief: ctx.brief, attachments: [] });
    assert.ok(text.startsWith('# 受擊與保護（'));
    assert.ok(text.includes('你是執行者'));
    assert.ok(
      text.includes('有需要使用者決定的事才送計畫') && text.includes('直接開工'),
      'the brief must not force a plan when nothing needs deciding',
    );
    assert.ok(text.includes('M1-戰鬥原型：只回答一個問題'));
    assert.ok(text.includes('戰鬥模擬（') && text.includes('固定步長模擬完成') && text.includes('abc1234'));
    assert.ok(text.includes('等使用者派工'));
    assert.ok(!text.includes('舊平台'), 'superseded progress must not appear in the brief');
    assert.ok(!text.includes('缺美術'));
    assert.ok(text.includes('已作廢 2 筆'));
    assert.ok(!text.includes('類型測試：'), 'project root details are not repeated in a task brief');
    assert.ok(text.includes('開工必讀：') && text.includes('已定的關鍵決定'));
    assert.ok(
      text.includes('先查該檔「專案地圖」（或它連結的地圖檔）') && !text.includes('同檔「專案地圖」'),
      'the brief must not assume the map lives inside the README',
    );
    assert.ok(text.includes('## 上層決議') && text.includes('M1-戰鬥原型（') && text.includes('場地寬度 960'));
    assert.ok(!text.includes('場地寬度 800') && !text.includes('根節點的管理決定'));
    assert.ok(text.includes('任務收尾'));
    // 專案進度: milestone counts, overlap warning with the parallel task, main state; earlier rejections.
    assert.ok(text.includes('## 專案進度') && text.includes('M1-戰鬥原型（里程碑）：1/4 已完成'), text);
    assert.ok(text.includes('⚠ 「抓投」') && text.includes('`src/sim/`'));
    assert.ok(
      text.includes('：可以同時進行。開工前先看它的分支；') && text.includes('後合併的自己解衝突。'),
      'overlapping tasks run in parallel; the later merge resolves conflicts',
    );
    assert.ok(text.includes('main：還沒有從整合分支發佈的 Demo；最近驗收：戰鬥模擬'));
    assert.ok(text.includes('## 之前的退回') && text.includes('「受擊手感」v1 需修改') && text.includes('手感太飄'));
    assert.ok(
      text.includes('之後也會改同一批目錄的待辦任務（`src/sim/`：場地）：照常開工，不用等；後合併的任務自己解衝突。'),
    );
    await json('PATCH', `${nodes}/${grab.node.shortCode}`, { status: 'done' });
    await json('PATCH', `${nodes}/${stage.node.shortCode}`, { status: 'done' });

    // Group brief lists children with status/executor; finishing every child allows the group delivery.
    const groupCtx = (await (await fetch(`${base}${nodes}/${m1.node.shortCode}`)).json()) as typeof ctx;
    const groupText = formatNodeBrief({
      node: groupCtx.node,
      ancestors: groupCtx.ancestors,
      brief: groupCtx.brief,
      attachments: [],
    });
    assert.ok(groupText.includes('你是「M1-戰鬥原型」的管理者'));
    assert.ok(groupText.includes('戰鬥模擬（') && groupText.includes('Codex') && groupText.includes('最近交付'));

    await json('PATCH', `${nodes}/${hit.node.shortCode}`, { status: 'done' });
    const groupDelivery = await json('POST', `${nodes}/${m1.node.shortCode}/proposals`, {
      kind: 'delivery',
      summary: 'M1 完成',
    });
    assert.equal(groupDelivery.status, 201);

    // Root brief: milestone progress counts, management duties fallback note.
    const rootCtx = (await (await fetch(`${base}${nodes}/N-0`)).json()) as typeof ctx;
    const rootText = formatNodeBrief({ node: rootCtx.node, ancestors: [], brief: rootCtx.brief, attachments: [] });
    assert.ok(rootText.includes('你是整個專案的管理者'));
    assert.ok(rootText.includes('M1-戰鬥原型（') && rootText.includes('4/4 已完成'));

    // Root kind is fixed.
    assert.equal((await json('PATCH', `${nodes}/N-0`, { kind: 'group' })).status, 422);
  } finally {
    await running.close();
    rmSync(dataDir, { recursive: true, force: true });
  }
});

test('sqlite migration: v3 nodes gain kinds (root project, parents group, leaves task)', () => {
  const dir = mkdtempSync(join(tmpdir(), 'kn-v3-migrate-'));
  const dbPath = join(dir, 'kumanode.sqlite');
  try {
    const v3 = new DatabaseSync(dbPath);
    v3.exec(`
      CREATE TABLE members (id TEXT PRIMARY KEY, name TEXT NOT NULL, role TEXT NOT NULL, created_at TEXT NOT NULL, disabled_at TEXT);
      CREATE TABLE nodes (id TEXT PRIMARY KEY, project_id TEXT NOT NULL, parent_id TEXT, short_code TEXT NOT NULL, title TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'todo', details TEXT NOT NULL DEFAULT '', references_json TEXT NOT NULL DEFAULT '[]', dependencies_json TEXT NOT NULL DEFAULT '[]', images_json TEXT NOT NULL DEFAULT '[]', attachments_json TEXT NOT NULL DEFAULT '[]', git_refs_json TEXT NOT NULL DEFAULT '[]', position INTEGER NOT NULL DEFAULT 0, lifecycle TEXT NOT NULL DEFAULT 'active', revision INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
      CREATE TABLE progress_logs (id TEXT PRIMARY KEY, project_id TEXT NOT NULL, node_id TEXT NOT NULL, member_id TEXT NOT NULL, kind TEXT NOT NULL, text TEXT NOT NULL, commit_sha TEXT, author TEXT, by_agent INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL, resolved_at TEXT, resolved_by TEXT);
      INSERT INTO nodes (id, project_id, parent_id, short_code, title, created_at, updated_at) VALUES
        ('r', 'p', NULL, 'N-0', '根', 't', 't'),
        ('m', 'p', 'r', 'N-1', '里程碑', 't', 't'),
        ('t', 'p', 'm', 'N-2', '任務', 't', 't');
      PRAGMA user_version = 3;
    `);
    v3.close();
    const repos = openRepositories({ dataDirectory: dir, dbPath });
    try {
      assert.equal(Number(repos.db.db.prepare('PRAGMA user_version').get()?.user_version ?? 0), CURRENT_SCHEMA_VERSION);
      assert.equal(repos.nodes.getNode('r').kind, 'project');
      assert.equal(repos.nodes.getNode('m').kind, 'group');
      assert.equal(repos.nodes.getNode('t').kind, 'task');
      const cols = repos.db.db.prepare('PRAGMA table_info(progress_logs)').all() as { name?: string }[];
      assert.ok(cols.some(c => c.name === 'superseded_at'));
    } finally {
      repos.db.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
