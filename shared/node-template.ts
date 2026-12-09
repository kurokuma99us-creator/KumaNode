/**
 * @file Node brief templates per behavioural kind, Markdown `##` section extraction and the required-section lint
 * applied by `kn node create/update` (agents) so every node states its goal, scope, acceptance and permissions.
 */
import type { NodeKind } from './domain/node.ts';

/** One required `##` section; `aliases` are accepted alternative headings. */
export type RequiredSection = { name: string; aliases?: string[]; hint: string };

/** Required sections per node kind. */
export const NODE_REQUIRED_SECTIONS: Record<NodeKind, RequiredSection[]> = {
  project: [
    { name: '管理職責', hint: '每輪要做的事、可以自己做的事、要先問使用者的事' },
    { name: '依據文件', hint: '設計、計劃、規範文件的路徑' },
  ],
  group: [
    { name: '目標', hint: '一句話' },
    { name: '範圍與不做', aliases: ['範圍'], hint: '包含什麼、明確不做什麼' },
    { name: '完成條件', aliases: ['驗收'], hint: '子節點全部完成之外，還要達成什麼才算完成' },
    {
      name: '拆分方式',
      hint: '底下的子節點怎麼分；只有真的相依才排先後（說得出要用前置的什麼）；哪些可以同時做（改到同一批檔案也可以，兩邊任務書把共用的部分列到檔案，寫明誰後合併、後合併的負責什麼）',
    },
  ],
  task: [
    { name: '目標', hint: '一句話' },
    { name: '範圍與不做', aliases: ['範圍'], hint: '要做的內容、明確不做的內容' },
    { name: '依據', hint: '文件路徑加章節' },
    { name: '驗收', hint: '可勾選的完整句子，不要只寫條號' },
    { name: '產出', hint: '程式路徑、Demo、文件' },
    { name: '權限', hint: '能否提交、推送、合併；要先問使用者的事逐條列出，沒有就寫「無」' },
  ],
};

/** Line budget for a node brief before the lint warns that it should be split or trimmed. */
export const NODE_DETAILS_LINE_WARN = 60;

const TEMPLATE_INTRO: Record<NodeKind, string> = {
  project: '<!-- 專案根節點：只寫管理職責與依據文件。技術棧、倉庫、測試機等專案事實寫在專案規範裡，不要重複。 -->',
  group:
    '<!-- 管理類節點（里程碑、模組等）：寫清楚目標與完成條件；狀態用 kn progress add --kind status 記錄，不寫在這裡。 -->',
  task: '<!-- 任務節點：任務書要自足，驗收寫成完整句子；狀態用 kn progress add --kind status 記錄，不寫在這裡。 -->',
};

/** Returns the Markdown template printed by `kn node template --kind <kind>`. */
export function formatNodeTemplate(kind: NodeKind): string {
  const lines = [TEMPLATE_INTRO[kind], ''];
  for (const section of NODE_REQUIRED_SECTIONS[kind]) {
    lines.push(`## ${section.name}`, `<!-- ${section.hint} -->`, '');
  }
  return `${lines.join('\n').trimEnd()}\n`;
}

function normalizeHeading(raw: string): string {
  return raw
    .replace(/[（(].*?[）)]/g, '')
    .replace(/[\s:：]/g, '')
    .trim();
}

/** Splits Markdown into `##` sections keyed by heading text (content excludes HTML comments). */
export function splitSections(details: string): { heading: string; body: string }[] {
  const sections: { heading: string; body: string[] }[] = [];
  let current: { heading: string; body: string[] } | null = null;
  for (const line of details.replace(/\r\n/g, '\n').split('\n')) {
    const match = /^##\s+(.+?)\s*$/.exec(line);
    if (match?.[1]) {
      current = { heading: match[1].trim(), body: [] };
      sections.push(current);
    } else if (current) {
      current.body.push(line);
    }
  }
  return sections.map(s => ({
    heading: s.heading,
    body: s.body
      .join('\n')
      .replace(/<!--[\s\S]*?-->/g, '')
      .trim(),
  }));
}

/** Finds a section body by heading name or aliases (ignores parenthesised suffixes such as 「（v3）」). */
export function findSection(details: string, name: string, aliases: string[] = []): string | undefined {
  const wanted = new Set([name, ...aliases].map(normalizeHeading));
  return splitSections(details).find(s => wanted.has(normalizeHeading(s.heading)))?.body;
}

/** One-line goal of a node: its 「目標」 section, else the first plain sentence of the details. */
export function extractGoalLine(details: string, maxLength = 80): string {
  const goal = findSection(details, '目標');
  const source =
    goal ??
    details
      .replace(/<!--[\s\S]*?-->/g, '')
      .split('\n')
      .map(l => l.trim())
      .find(l => l && !l.startsWith('#'));
  if (!source) return '';
  const first =
    source
      .split('\n')
      .map(l => l.replace(/^[-*]\s+/, '').trim())
      .find(Boolean) ?? '';
  return first.length > maxLength ? `${first.slice(0, maxLength - 1)}…` : first;
}

/** Result of checking a node brief against its kind's required sections. */
export type NodeDetailsLint = { missing: string[]; empty: string[]; warnings: string[] };

/** Checks required sections; `missing`/`empty` are errors, `warnings` are advisory. */
export function lintNodeDetails(kind: NodeKind, details: string): NodeDetailsLint {
  const missing: string[] = [];
  const empty: string[] = [];
  for (const section of NODE_REQUIRED_SECTIONS[kind]) {
    const body = findSection(details, section.name, section.aliases);
    if (body === undefined) missing.push(section.name);
    else if (!body) empty.push(section.name);
  }
  const warnings: string[] = [];
  const lineCount = details.split('\n').length;
  if (lineCount > NODE_DETAILS_LINE_WARN) {
    warnings.push(`任務書有 ${lineCount} 行，超過 ${NODE_DETAILS_LINE_WARN} 行，請拆分或精簡`);
  }
  if (/\n(pm|ode) (test|run)/.test(details)) {
    warnings.push('疑似殼層吃掉反引號（例如 `npm test` 變成換行加 pm test），請用 kn node show 對照原文');
  }
  return { missing, empty, warnings };
}

/** Human-readable error for a failed lint, or `null` when the brief passes. */
export function formatNodeLintError(kind: NodeKind, lint: NodeDetailsLint): string | null {
  if (lint.missing.length === 0 && lint.empty.length === 0) return null;
  const parts: string[] = [];
  if (lint.missing.length > 0) parts.push(`缺少段落：${lint.missing.map(s => `「## ${s}」`).join('、')}`);
  if (lint.empty.length > 0) parts.push(`段落是空的：${lint.empty.map(s => `「## ${s}」`).join('、')}`);
  return `節點說明不符合範本（${parts.join('；')}）。執行 kn node template --kind ${kind} 取得範本；確實要略過請加 --force（會留下紀錄）。`;
}
