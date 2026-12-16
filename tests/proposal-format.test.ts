/**
 * @file Unit and E2E tests for proposal formatting templates, CLI `--help`/`template`/`submit` normalization,
 * `node start` format hints, legacy multiline-summary promotion and Inbox single-line summaries.
 */
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import {
  buildDeliveryTemplate,
  DELIVERY_ACCEPTANCE_PLACEHOLDER,
  extractAcceptanceItems,
  extractMarkdownSections,
  formatProposalCliGuide,
  looksLikeMarkdownDocument,
  normalizeProposalDisplay,
  normalizeProposalSubmission,
  PROPOSAL_GUIDES,
  PROPOSAL_TEMPLATES,
} from '../shared/proposal-format.ts';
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

test('proposal-format unit: markdown detection, submission normalization, legacy display and TOC extraction', () => {
  assert.equal(looksLikeMarkdownDocument('僅有一句話摘要'), false);
  assert.equal(looksLikeMarkdownDocument('## 目標\n\n- 項目一'), true);

  // Normal explicit summary + content stays intact
  const explicit = normalizeProposalSubmission({
    title: 'N-1｜核心實作',
    summary: '拆分狀態機並補充 12 項單元測試。',
    content: '## 目標與結論\n\n詳細步驟如下。',
  });
  assert.equal(explicit.promotedFromSummary, false);
  assert.equal(explicit.derivedSummaryFromContent, false);
  assert.equal(explicit.summary, '拆分狀態機並補充 12 項單元測試。');
  assert.ok(explicit.content.startsWith('## 目標與結論'));

  // Content-only submission auto-derives concise summary
  const contentOnly = normalizeProposalSubmission({
    title: 'N-2｜建置管線',
    content: '## 目標與結論\n\n將 Vite base 設為 `./` 以支援子路徑 Demo。',
  });
  assert.equal(contentOnly.derivedSummaryFromContent, true);
  assert.equal(contentOnly.promotedFromSummary, false);
  assert.ok(contentOnly.summary.includes('將 Vite base 設為 ./'));

  // Legacy multiline Markdown jammed into summary gets promoted to content
  const legacyMarkdown = [
    '# N-0 主管理：KN 遷移收尾與下一步',
    '',
    '## 現況核對（已實測）',
    '- `npm test` 28/28 通過',
    '- `npm run build` 通過',
    '',
    '## 請你決定',
    '1. **提交遷移基線**：提交一筆基線 commit。',
  ].join('\n');
  const promoted = normalizeProposalSubmission({
    title: 'N-0｜KN 遷移收尾與 M1 展開',
    summary: legacyMarkdown,
    content: '',
  });
  assert.equal(promoted.promotedFromSummary, true);
  assert.equal(promoted.content, legacyMarkdown);
  assert.ok(!promoted.summary.includes('\n'));
  assert.ok(promoted.summary.length <= 160);

  // Legacy DB row display normalization without mutating storage
  const displayed = normalizeProposalDisplay({ summary: legacyMarkdown, content: '' }, 'N-0｜KN 遷移收尾與 M1 展開');
  assert.equal(displayed.summaryPromoted, true);
  assert.equal(displayed.bodyMarkdown, legacyMarkdown);
  assert.ok(!displayed.singleLineSummary.includes('\n'));

  // TOC section extraction ignores headings in code blocks, deduplicates slugs and marks decision sections
  const docWithCode = ['## 目標與結論', '```md', '## 假標題不應進入目錄', '```', '## 待確認決策', '## 目標與結論'].join(
    '\n',
  );
  const sections = extractMarkdownSections(docWithCode);
  assert.equal(sections.length, 3);
  assert.equal(sections[0]?.text, '目標與結論');
  assert.equal(sections[0]?.isDecision, false);
  assert.equal(sections[1]?.text, '待確認決策');
  assert.equal(sections[1]?.isDecision, true);
  assert.equal(sections[2]?.id, `${sections[0]?.id}-1`);
});

test('delivery template: 驗收對照 section lists the node brief acceptance items one per line', () => {
  assert.deepEqual(PROPOSAL_GUIDES.delivery.recommendedSections, [
    '完成項目',
    '驗收對照',
    '驗證結果',
    '已知限制與後續待辦',
  ]);
  assert.deepEqual(
    extractMarkdownSections(PROPOSAL_TEMPLATES.delivery).map(h => h.text),
    PROPOSAL_GUIDES.delivery.recommendedSections,
  );
  assert.equal(PROPOSAL_TEMPLATES.delivery, buildDeliveryTemplate());
  assert.ok(PROPOSAL_TEMPLATES.delivery.includes('逐條列出任務書的驗收項目與對應證據'));
  assert.ok(PROPOSAL_TEMPLATES.delivery.includes('沒驗到的寫原因'));

  const details = [
    '## 目標',
    '- 這一條不是驗收。',
    '## 驗收（v2）',
    '<!-- 可勾選的完整句子 -->',
    '- [ ] 從未滿變成滿氣時正確觸發提示。',
    '- [x] 保持滿氣期間不重複觸發一次性音效；',
    '  - 巢狀補充不另成一條',
    '* 提示不遮擋其他操作按鍵',
    '1. 用 `npm test` 重現以上狀態.',
    '',
    '說明文字不算清單項目。',
    '## 產出',
    '- Demo',
  ].join('\r\n');
  const items = extractAcceptanceItems(details);
  assert.deepEqual(items, [
    '從未滿變成滿氣時正確觸發提示',
    '保持滿氣期間不重複觸發一次性音效',
    '提示不遮擋其他操作按鍵',
    '用 `npm test` 重現以上狀態',
  ]);
  assert.deepEqual(extractAcceptanceItems('## 完成條件\n- 子節點全部完成\n'), ['子節點全部完成']);
  assert.deepEqual(extractAcceptanceItems('## 目標\n- 沒有驗收一節\n'), []);
  assert.deepEqual(extractAcceptanceItems('## 驗收\n只有敘述，沒有清單。\n'), []);

  const filled = buildDeliveryTemplate(items);
  assert.deepEqual(
    extractMarkdownSections(filled).map(h => h.text),
    PROPOSAL_GUIDES.delivery.recommendedSections,
  );
  for (const item of items) {
    assert.ok(filled.includes(`- ${item}：${DELIVERY_ACCEPTANCE_PLACEHOLDER}\n`), item);
  }
  assert.ok(!filled.includes('逐條列出任務書的驗收項目與對應證據'), 'the hint is replaced by the real items');

  const guide = formatProposalCliGuide('delivery');
  assert.ok(guide.includes('kn deliver template <ref>') && guide.includes('## 驗收對照'));
  assert.ok(guide.includes('不帶 <ref>'));
  assert.ok(!formatProposalCliGuide('plan').includes('驗收對照'));
});

test('proposal-format E2E: offline CLI templates/help, --file submit, legacy --summary-file promotion and Inbox summary', async () => {
  const dataDir = mkdtempSync(join(tmpdir(), 'kn-prop-data-'));
  const homeDir = mkdtempSync(join(tmpdir(), 'kn-prop-home-'));
  const repoDir = mkdtempSync(join(tmpdir(), 'kn-prop-repo-'));

  execFileSync('git', ['init', '-b', 'main'], { cwd: repoDir, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.email', 'dev@kumanode.local'], { cwd: repoDir, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.name', 'Dev'], { cwd: repoDir, stdio: 'ignore' });
  writeFileSync(join(repoDir, 'README.md'), '# test\n', 'utf8');
  execFileSync('git', ['add', '.'], { cwd: repoDir, stdio: 'ignore' });
  execFileSync('git', ['commit', '-m', 'init'], { cwd: repoDir, stdio: 'ignore' });

  // 1. Offline templates and per-command --help work without a running server
  const offlineEnv = { KN_URL: 'http://127.0.0.1:1', KUMANODE_HOME: homeDir };
  for (const [cmd, expected] of [
    [['plan', 'template'], PROPOSAL_TEMPLATES.plan],
    [['review', 'template'], PROPOSAL_TEMPLATES.review],
    [['deliver', 'template'], PROPOSAL_TEMPLATES.delivery],
  ] as const) {
    const res = await runKn([...cmd], { cwd: repoDir, env: offlineEnv });
    assert.equal(res.code, 0, res.stderr);
    assert.equal(res.stdout, expected);
  }

  for (const cmd of [
    ['plan', '--help'],
    ['review', '--help'],
    ['deliver', '--help'],
    ['help', 'plan'],
  ]) {
    const res = await runKn(cmd, { cwd: repoDir, env: offlineEnv });
    assert.equal(res.code, 0, res.stderr);
    assert.ok(res.stdout.includes('欄位分工'));
    assert.ok(res.stdout.includes('建議章節結構'));
  }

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

    const projRes = await fetch(`${base}/api/projects`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: '提案格式測試', localPath: repoDir }),
    });
    const { project } = (await projRes.json()) as { project: { id: string } };

    const createRes = await runKn(['node', 'create', '--title', '計畫格式節點', '--force', '--json'], {
      cwd: repoDir,
      env,
    });
    assert.equal(createRes.code, 0, createRes.stderr);

    // Chinese upload filenames survive multipart decoding (multer defaults to latin1)
    const form = new FormData();
    form.append('file', new Blob([Buffer.from('png')], { type: 'image/png' }), '方向D-v2-手機.png');
    const uploadRes = await fetch(`${base}/api/projects/${project.id}/nodes/N-1/attachments`, {
      method: 'POST',
      body: form,
    });
    assert.equal(uploadRes.status, 201);
    assert.equal(((await uploadRes.json()) as { attachment: { name: string } }).attachment.name, '方向D-v2-手機.png');

    // 1b. `kn deliver template <ref>` expands that node's acceptance items; without a 「驗收」 list it falls back
    const briefFile = join(homeDir, 'task-brief.md');
    writeFileSync(
      briefFile,
      [
        '## 目標',
        '大招可用時玩家看得出來。',
        '## 範圍與不做',
        '不改按鍵布局。',
        '## 依據',
        '`docs/ult.md` 第 2 節。',
        '## 驗收',
        '- [ ] 滿氣時正確觸發提示。',
        '- [ ] 提示不遮擋其他操作按鍵。',
        '## 產出',
        'Demo。',
        '## 權限',
        '無。',
      ].join('\n'),
      'utf8',
    );
    const taskRes = await runKn(
      ['node', 'create', '--title', '大招提示', '--kind', 'task', '--details-file', briefFile, '--json'],
      { cwd: repoDir, env },
    );
    assert.equal(taskRes.code, 0, taskRes.stderr);
    const taskRef = (JSON.parse(taskRes.stdout) as { node: { shortCode: string } }).node.shortCode;
    const filledTpl = await runKn(['deliver', 'template', taskRef], { cwd: repoDir, env });
    assert.equal(filledTpl.code, 0, filledTpl.stderr);
    assert.equal(filledTpl.stdout, buildDeliveryTemplate(['滿氣時正確觸發提示', '提示不遮擋其他操作按鍵']));
    assert.equal(filledTpl.stderr, '');
    const fallbackTpl = await runKn(['deliver', 'template', 'N-1'], { cwd: repoDir, env });
    assert.equal(fallbackTpl.code, 0, fallbackTpl.stderr);
    assert.equal(fallbackTpl.stdout, PROPOSAL_TEMPLATES.delivery);
    assert.ok(fallbackTpl.stderr.includes('沒有「驗收」清單項目'));

    // 2. `kn node start` prints concise format hint
    const startOut = await runKn(['node', 'start', 'N-1'], { cwd: repoDir, env });
    assert.equal(startOut.code, 0, startOut.stderr);
    assert.ok(startOut.stdout.includes('## 回報指令'));
    assert.ok(startOut.stdout.includes('kn plan template'));

    // 3. Submit using --file only (omitting --summary) -> auto-derives summary and stores Markdown in content
    const planFile = join(homeDir, 'plan.md');
    writeFileSync(
      planFile,
      [
        '## 目標與結論',
        '',
        '重構回合狀態機並補齊 E2E 測試。',
        '',
        '## 執行方案',
        '',
        '| 步驟 | 模組 | 做法 |',
        '| --- | --- | --- |',
        '| 1 | `core` | 抽出狀態轉移函式 |',
      ].join('\n'),
      'utf8',
    );
    const fileOnlyRes = await runKn(
      ['plan', 'submit', 'N-1', '--title', '狀態機重構計畫', '--file', planFile, '--json'],
      { cwd: repoDir, env },
    );
    assert.equal(fileOnlyRes.code, 0, fileOnlyRes.stderr);
    const fileOnlyBody = JSON.parse(fileOnlyRes.stdout) as {
      version: { summary: string; content: string; commit: string };
    };
    // The auto-detected commit must be the full HEAD SHA, never the branch name
    assert.match(fileOnlyBody.version.commit, /^[0-9a-f]{40}$/);
    assert.ok(fileOnlyBody.version.summary.includes('重構回合狀態機'));
    assert.ok(fileOnlyBody.version.content.includes('## 執行方案'));

    // 4. Submit with full Markdown passed into --summary-file -> promotes to content + emits stderr coaching notice
    const legacyFile = join(homeDir, 'legacy-summary.md');
    writeFileSync(
      legacyFile,
      [
        '# N-1 傳統格式計畫',
        '',
        '## 目標與結論',
        '',
        '將整個計畫寫進 summary-file 時應自動提升為正文。',
        '',
        '## 待確認決策',
        '1. 是否採用方案 A？',
      ].join('\n'),
      'utf8',
    );
    const legacyRes = await runKn(
      ['plan', 'submit', 'N-1', '--title', '舊式提交相容測試', '--summary-file', legacyFile],
      { cwd: repoDir, env },
    );
    assert.equal(legacyRes.code, 0, legacyRes.stderr);
    assert.ok(legacyRes.stderr.includes('提示：偵測到摘要包含多行 Markdown'));

    // 5. Simulate legacy SQLite row directly (empty content, multiline Markdown summary) and check /api/inbox
    const nodeCtx = running.services.nodes.getNodeContext(project.id, 'N-1');
    const legacySaved = running.services.repos.writebacks.saveProposal({
      id: 'legacy-raw-row',
      projectId: project.id,
      nodeId: nodeCtx.node.id,
      kind: 'plan',
      title: '資料庫舊紀錄',
      versions: [
        {
          version: 1,
          summary: '# 舊版標題\n\n## 現況\n- 項目一\n- 項目二',
          content: '',
          evidence: '',
          commit: '',
          dirty: false,
          candidate: null,
          documents: [],
          attachments: [],
          state: 'pending',
          decision: '',
          decidedAt: null,
          memberId: 'm-owner',
          byAgent: true,
          createdAt: new Date().toISOString(),
        },
      ],
      revision: 1,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });
    assert.equal(legacySaved.id, 'legacy-raw-row');

    const inboxRes = await fetch(`${base}/api/inbox?projectId=${project.id}`);
    assert.equal(inboxRes.status, 200);
    const { items } = (await inboxRes.json()) as { items: { id: string; summary: string }[] };
    const legacyItem = items.find(i => i.id === 'legacy-raw-row');
    assert.ok(legacyItem);
    assert.ok(!legacyItem.summary.includes('\n'));
    assert.ok(!legacyItem.summary.includes('# '));
  } finally {
    await running.close();
    rmSync(dataDir, { recursive: true, force: true });
    rmSync(homeDir, { recursive: true, force: true });
    rmSync(repoDir, { recursive: true, force: true });
  }
});
