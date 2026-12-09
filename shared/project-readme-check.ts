/**
 * @file Completeness check for a project's `rules/project/README.md`: the sections every new session relies on
 * (see the common rule `rules/common/project-memory.md`). Advisory only; nothing is blocked on it.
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
