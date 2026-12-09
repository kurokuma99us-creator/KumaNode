/**
 * @file New projects start with the project-memory sections and rule; the completeness check flags blank ones.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { projectKinds } from '../shared/domain/node.ts';
import { checkProjectReadme, formatProjectReadmeGaps } from '../shared/project-readme-check.ts';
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
