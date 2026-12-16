/**
 * @file Completeness check for a project's `rules/project/README.md`: the sections every new session relies on
 * (see the common rule `rules/common/project-memory.md`), plus length budgets that keep it short enough to read in
 * full. Advisory only; nothing is blocked on it.
 */
import { findSection } from './node-template.ts';

/**
 * Sections a project README should carry; aliases cover older heading names. `needsItem`: the section only counts as
 * filled once it has at least one list item (its intro text is boilerplate).
 */
export const PROJECT_README_SECTIONS: { name: string; aliases: string[]; needsItem?: boolean }[] = [
  { name: '專案方向', aliases: ['專案'] },
  { name: '已定的關鍵決定', aliases: [], needsItem: true },
  { name: '使用者偏好', aliases: [] },
  { name: '已知問題', aliases: [] },
  { name: '專案地圖', aliases: [] },
];

/** Sections the start brief warns about when missing or blank (the ones a task cannot work without). */
export const BRIEF_CRITICAL_SECTIONS = ['已定的關鍵決定', '專案地圖'];

export type ProjectReadmeGaps = { missing: string[]; empty: string[] };

/** Lists required sections that are absent, or present but empty once HTML comment hints are removed. */
export function checkProjectReadme(content: string | undefined): ProjectReadmeGaps {
  const missing: string[] = [];
  const empty: string[] = [];
  for (const section of PROJECT_README_SECTIONS) {
    const body = content ? findSection(content, section.name, section.aliases) : undefined;
    if (body === undefined) missing.push(section.name);
    else if (!body.trim() || (section.needsItem && !/^\s*[-*]\s+\S/m.test(body))) empty.push(section.name);
  }
  return { missing, empty };
}

/** One-line Chinese summary, or '' when nothing is missing. */
export function formatProjectReadmeGaps(gaps: ProjectReadmeGaps): string {
  const parts = [
    gaps.missing.length ? `缺少${gaps.missing.map(s => `「${s}」`).join('')}` : '',
    gaps.empty.length ? `尚未填寫${gaps.empty.map(s => `「${s}」`).join('')}` : '',
  ].filter(Boolean);
  return parts.join('；');
}

/** Advisory length budget (characters) for the whole project README; every new session reads it in full. */
export const PROJECT_README_CHAR_BUDGET = 15000;

/** Advisory length budget (characters) for one list item of 「已定的關鍵決定」. */
export const PROJECT_README_DECISION_CHAR_BUDGET = 300;

/** Size of a project README against the advisory budgets; nothing is blocked on it. */
export type ProjectReadmeSize = {
  chars: number;
  charBudget: number;
  overBudget: boolean;
  longDecisions: number;
  decisionCharBudget: number;
};

const countChars = (text: string): number => Array.from(text).length;

/** Top-level list items of a section body; an item runs until the next top-level item, blank line or heading. */
function topLevelListItems(body: string): string[] {
  const items: string[] = [];
  let current: string[] | null = null;
  const flush = () => {
    if (current) items.push(current.join('\n').trim());
    current = null;
  };
  for (const line of body.replace(/\r\n/g, '\n').split('\n')) {
    const start = /^[-*]\s+(.*)$/.exec(line);
    if (start) {
      flush();
      current = [start[1] ?? ''];
    } else if (!line.trim() || /^#{1,6}\s/.test(line)) {
      flush();
    } else if (current) {
      current.push(line.trim());
    }
  }
  flush();
  return items;
}

/** Measures README length and how many 「已定的關鍵決定」 items exceed the per-item budget. */
export function measureProjectReadme(content: string | undefined): ProjectReadmeSize {
  const text = (content ?? '').replace(/\r\n/g, '\n');
  const chars = countChars(text);
  const decisions = findSection(text, '已定的關鍵決定') ?? '';
  const longDecisions = topLevelListItems(decisions).filter(
    item => countChars(item) > PROJECT_README_DECISION_CHAR_BUDGET,
  ).length;
  return {
    chars,
    charBudget: PROJECT_README_CHAR_BUDGET,
    overBudget: chars > PROJECT_README_CHAR_BUDGET,
    longDecisions,
    decisionCharBudget: PROJECT_README_DECISION_CHAR_BUDGET,
  };
}

/** One-line Chinese size reminder, or '' when the README is within both budgets. */
export function formatProjectReadmeSize(size: ProjectReadmeSize): string {
  const parts = [
    size.overBudget
      ? `專案規範 README 約 ${size.chars.toLocaleString('en-US')} 字（建議 ${size.charBudget.toLocaleString('en-US')} 字內）`
      : '',
    size.longDecisions > 0 ? `關鍵決定有 ${size.longDecisions} 條超過 ${size.decisionCharBudget} 字` : '',
  ].filter(Boolean);
  return parts.join('；');
}
