/**
 * @file Click-to-pick proposal choices: parsing `--option` / `--choices-file`, pick validation, and the server
 * flow (approve requires picks, picks land in the decision feedback).
 */
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { startServer } from '../server/index.ts';
import {
  buildChoiceFromOptions,
  formatSelectionLines,
  parseChoicesMarkdown,
  validateSelections,
} from '../shared/proposal-choices.ts';

test('--option values become one single-pick question with codes taken from the labels', () => {
  const [choice] = buildChoiceFromOptions(['A：森林關卡', 'B: 沙漠關卡', '雪山關卡']);
  assert.ok(choice);
  assert.equal(choice.multi, false);
  assert.deepEqual(
    choice.options.map(o => [o.id, o.label]),
    [
      ['A', '森林關卡'],
      ['B', '沙漠關卡'],
      ['C', '雪山關卡'],
    ],
  );
  assert.deepEqual(buildChoiceFromOptions([]), []);
});

test('choices Markdown: headings are questions, bullets are options, （可多選） marks multi-pick', () => {
  const choices = parseChoicesMarkdown(
    [
      '前言會被忽略',
      '## 邊界規則',
      '- A：照草案',
      '- B：取消陷阱牆',
      '',
      '## 要做的測試場地（可多選）',
      '- 1. 開口場',
      '* 2) 全封閉場',
    ].join('\n'),
  );
  assert.equal(choices.length, 2);
  assert.equal(choices[0]?.title, '邊界規則');
  assert.equal(choices[0]?.multi, false);
  assert.equal(choices[1]?.title, '要做的測試場地');
  assert.equal(choices[1]?.multi, true);
  assert.deepEqual(
    choices[1]?.options.map(o => o.id),
    ['1', '2'],
  );
});

test('pick validation: approve needs every question answered, single-pick takes one', () => {
  const choices = parseChoicesMarkdown('## 場地\n- A：一\n- B：二\n## 測試（可多選）\n- A：甲\n- B：乙');
  assert.match(validateSelections(choices, {}, true) ?? '', /請先在「場地」點選/);
  assert.equal(validateSelections(choices, {}, false), null);
  assert.match(validateSelections(choices, { q1: ['A', 'B'] }, false) ?? '', /只能選一個/);
  assert.match(validateSelections(choices, { q1: ['Z'] }, false) ?? '', /沒有選項 Z/);
  assert.match(validateSelections(choices, { q9: ['A'] }, false) ?? '', /沒有這個選擇題/);
  assert.equal(validateSelections(choices, { q1: ['B'], q2: ['A', 'B'] }, true), null);
  assert.deepEqual(formatSelectionLines({ choices, selections: { q1: ['B'], q2: ['A', 'B'] } }), [
    '- 場地：B：二',
    '- 測試：A：甲；B：乙',
  ]);
});

test('server: one proposal carries the options; approving requires a pick that shows in the feedback', async () => {
  const dataDir = mkdtempSync(join(tmpdir(), 'kn-choices-'));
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
    const { project } = (await (await json('POST', '/api/projects', { title: '選項測試', demoPort: 4952 })).json()) as {
      project: { id: string };
    };
    const choices = buildChoiceFromOptions(['A：森林關卡', 'B：沙漠關卡'], 'M1 關卡');
    const submitted = await json('POST', `/api/projects/${project.id}/nodes/N-0/proposals`, {
      kind: 'review',
      summary: '請選場地',
      choices,
    });
    assert.equal(submitted.status, 201, await submitted.clone().text());
    const { proposal } = (await submitted.json()) as { proposal: { id: string; versions: { choices?: unknown[] }[] } };
    assert.equal(proposal.versions[0]?.choices?.length, 1);

    const cookie = (
      (await fetch(`${base}/api/auth/local-session`, { method: 'POST', headers: { Origin: base } })).headers.get(
        'set-cookie',
      ) ?? ''
    ).split(';')[0];
    const auth = { Cookie: cookie ?? '', Origin: base };

    const noPick = await json('POST', `/api/proposals/${proposal.id}/decide`, { state: 'approved' }, auth);
    assert.equal(noPick.status, 422, await noPick.text());

    const ok = await json(
      'POST',
      `/api/proposals/${proposal.id}/decide`,
      { state: 'approved', selections: { q1: ['B'] } },
      auth,
    );
    assert.equal(ok.status, 200, await ok.clone().text());
    const { feedback, version } = (await ok.json()) as {
      feedback: string;
      version: { selections?: Record<string, string[]> };
    };
    assert.deepEqual(version.selections, { q1: ['B'] });
    assert.ok(feedback.includes('## 使用者點選的選項'), feedback);
    assert.ok(feedback.includes('- M1 關卡：B：沙漠關卡'), feedback);
  } finally {
    await running.close();
    rmSync(dataDir, { recursive: true, force: true });
  }
});
