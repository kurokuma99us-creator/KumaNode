/**
 * @file New projects start with the project-memory sections and rule; the completeness check flags blank ones.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { projectKinds } from '../shared/domain/node.ts';
import {
  checkProjectReadme,
  formatProjectReadmeGaps,
  formatProjectReadmeSize,
  measureProjectReadme,
  PROJECT_README_CHAR_BUDGET,
  PROJECT_README_DECISION_CHAR_BUDGET,
} from '../shared/project-readme-check.ts';
import { buildStarterProjectReadme, loadBuiltinTemplateFiles } from '../server/rules/templates.ts';

test('every template ships project-memory.md and links it from AGENTS.md', () => {
  for (const kind of projectKinds) {
    const files = loadBuiltinTemplateFiles(kind);
    assert.ok(
      files.some(f => f.path === 'rules/common/project-memory.md'),
      `${kind} lacks project-memory.md`,
    );
    const agents = files.find(f => f.path === 'AGENTS.md')?.content ?? '';
    assert.ok(agents.includes('(rules/common/project-memory.md)'), `${kind} AGENTS.md lacks the row`);
  }
});

test('starter README has every section, all reported blank until filled', () => {
  for (const kind of projectKinds) {
    const gaps = checkProjectReadme(buildStarterProjectReadme('示範', kind));
    assert.deepEqual(gaps.missing, []);
    assert.deepEqual(gaps.empty, ['專案方向', '已定的關鍵決定', '使用者偏好', '已知問題', '專案地圖']);
  }
  const filled = `## 專案
手機小遊戲。
## 已定的關鍵決定
開工先讀。
- **技術棧**：TypeScript。
## 使用者偏好
- 要搞笑。
## 已知問題
- 換行符。
## 專案地圖
- \`src/\`：程式。`;
  assert.deepEqual(checkProjectReadme(filled), { missing: [], empty: [] });
  assert.equal(formatProjectReadmeGaps(checkProjectReadme(filled)), '');
  assert.equal(
    formatProjectReadmeGaps(checkProjectReadme('## 已定的關鍵決定\n開工先讀。\n')),
    '缺少「專案方向」「使用者偏好」「已知問題」「專案地圖」；尚未填寫「已定的關鍵決定」',
  );
});

test('starter README hints keep progress, history and command detail out of the must-read sections', () => {
  for (const kind of projectKinds) {
    const starter = buildStarterProjectReadme('示範', kind);
    assert.ok(!starter.includes('現在在哪個里程碑'), `${kind} starter still asks for the current milestone`);
    assert.ok(starter.includes('開工簡報「專案進度」會帶出'));
    assert.ok(starter.includes('開工先讀完這一節'));
    assert.ok(starter.includes('現行規則一兩句') && starter.includes('不抄會變的數值'));
    assert.ok(starter.includes('誰是唯一寫入者') && starter.includes('rules/project/project-map.md'));
  }
});

test('a 專案地圖 section holding only a link to the map file counts as filled', () => {
  const readme = `## 專案方向
手機小遊戲。
## 已定的關鍵決定
- **技術棧**（2026-12-01）：TypeScript。
## 使用者偏好
- 要搞笑。
## 已知問題
- 換行符。
## 專案地圖
見 [專案地圖](project-map.md)。`;
  assert.deepEqual(checkProjectReadme(readme), { missing: [], empty: [] });
});

test('README size reminder: silent within budget, reports total length and over-long decisions', () => {
  const short = '## 已定的關鍵決定\n- **技術棧**（2026-12-01）：TypeScript。詳細：`docs/stack.md`。\n';
  const shortSize = measureProjectReadme(short);
  assert.equal(shortSize.overBudget, false);
  assert.equal(shortSize.longDecisions, 0);
  assert.equal(shortSize.charBudget, PROJECT_README_CHAR_BUDGET);
  assert.equal(shortSize.decisionCharBudget, PROJECT_README_DECISION_CHAR_BUDGET);
  assert.equal(formatProjectReadmeSize(shortSize), '');
  assert.equal(formatProjectReadmeSize(measureProjectReadme(undefined)), '');

  const atBudget = `- **剛好**：${'字'.repeat(PROJECT_README_DECISION_CHAR_BUDGET - 7)}`;
  const overBudget = `- **太長**：${'字'.repeat(PROJECT_README_DECISION_CHAR_BUDGET)}\n  接續行也算進同一條。`;
  const outside = `- ${'字'.repeat(PROJECT_README_DECISION_CHAR_BUDGET + 50)}`;
  const longDecisions = [
    '## 已定的關鍵決定',
    '開工先讀完這一節。',
    atBudget,
    overBudget,
    '',
    `* ${'另'.repeat(PROJECT_README_DECISION_CHAR_BUDGET + 1)}`,
    '## 使用者偏好',
    outside,
  ].join('\n');
  const decisionSize = measureProjectReadme(longDecisions);
  assert.equal(
    decisionSize.longDecisions,
    2,
    'only items inside 「已定的關鍵決定」 count, and exactly at budget is fine',
  );
  assert.equal(decisionSize.overBudget, false);
  assert.equal(formatProjectReadmeSize(decisionSize), `關鍵決定有 2 條超過 ${PROJECT_README_DECISION_CHAR_BUDGET} 字`);

  const huge = `${longDecisions}\n${'圖'.repeat(PROJECT_README_CHAR_BUDGET)}\r\n`;
  const hugeSize = measureProjectReadme(huge);
  assert.equal(hugeSize.overBudget, true);
  assert.equal(hugeSize.chars, Array.from(huge.replace(/\r\n/g, '\n')).length);
  assert.equal(
    formatProjectReadmeSize(hugeSize),
    `專案規範 README 約 ${hugeSize.chars.toLocaleString('en-US')} 字（建議 15,000 字內）；關鍵決定有 2 條超過 300 字`,
  );
});
