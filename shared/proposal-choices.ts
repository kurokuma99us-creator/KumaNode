/**
 * @file Click-to-pick choices inside one proposal: parse them from CLI input, validate the reviewer's picks and
 * format the picks for decision feedback. One proposal holds every option, so reviewers never compare across
 * separate proposals.
 */
import type { ProposalChoice, ProposalChoiceOption, ProposalVersion } from './domain/writeback.ts';

const OPTION_CODE = /^([A-Za-z0-9]{1,4})\s*[：:．.、)）]\s*/;
const MULTI_MARK = /[（(]\s*(可多選|多選|multi)\s*[)）]\s*$/i;

/** Splits `"A：森林關卡"` into id `A` + label; labels without a leading code get letters by position. */
function toOption(raw: string, index: number, used: Set<string>): ProposalChoiceOption {
  const text = raw.trim();
  const match = OPTION_CODE.exec(text);
  const code = match?.[1]?.toUpperCase() ?? '';
  if (match && code && !used.has(code) && text.length > match[0].length) {
    used.add(code);
    return { id: code, label: text.slice(match[0].length) };
  }
  let id = String.fromCharCode(65 + (index % 26)) + (index >= 26 ? String(Math.floor(index / 26)) : '');
  while (used.has(id)) id = `${id}'`;
  used.add(id);
  return { id, label: text };
}

/** Builds one single-pick question from repeated `--option` flags. */
export function buildChoiceFromOptions(options: string[], title?: string, multi = false): ProposalChoice[] {
  const cleaned = options.map(o => o.trim()).filter(Boolean);
  if (cleaned.length === 0) return [];
  const used = new Set<string>();
  return [
    {
      id: 'q1',
      title: title?.trim() || (multi ? '請勾選要採用的方案（可多選）' : '請選一個方案'),
      multi,
      options: cleaned.map((o, i) => toOption(o, i, used)),
    },
  ];
}

/**
 * Parses a choices Markdown file: each `## 題目` starts a question (append `（可多選）` for multi-pick) and each
 * `- A：說明` bullet below it is an option. Lines outside headings/bullets are ignored.
 */
export function parseChoicesMarkdown(markdown: string): ProposalChoice[] {
  const choices: ProposalChoice[] = [];
  let current: { title: string; multi: boolean; raw: string[] } | null = null;
  const flush = () => {
    if (current && current.raw.length > 0) {
      const used = new Set<string>();
      choices.push({
        id: `q${choices.length + 1}`,
        title: current.title,
        multi: current.multi,
        options: current.raw.map((o, i) => toOption(o, i, used)),
      });
    }
  };
  for (const line of markdown.split(/\r?\n/)) {
    const heading = /^#{1,6}\s+(.+?)\s*$/.exec(line);
    if (heading?.[1]) {
      flush();
      const title = heading[1];
      current = { title: title.replace(MULTI_MARK, '').trim(), multi: MULTI_MARK.test(title), raw: [] };
      continue;
    }
    const bullet = /^\s*(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?(.+?)\s*$/.exec(line);
    if (bullet?.[1] && current) current.raw.push(bullet[1]);
  }
  flush();
  return choices;
}

/** Returns a Chinese error for picks that don't fit the questions, or null when they are valid. */
export function validateSelections(
  choices: ProposalChoice[] | undefined,
  selections: Record<string, string[]> | undefined,
  requireComplete: boolean,
): string | null {
  const list = choices ?? [];
  const picks = selections ?? {};
  for (const key of Object.keys(picks)) {
    if (!list.some(c => c.id === key)) return `沒有這個選擇題：${key}`;
  }
  for (const choice of list) {
    const picked = picks[choice.id] ?? [];
    const unknown = picked.find(id => !choice.options.some(o => o.id === id));
    if (unknown) return `「${choice.title}」沒有選項 ${unknown}`;
    if (new Set(picked).size !== picked.length) return `「${choice.title}」有重複的選項`;
    if (!choice.multi && picked.length > 1) return `「${choice.title}」只能選一個`;
    if (requireComplete && picked.length === 0) return `請先在「${choice.title}」點選要採用的選項`;
  }
  return null;
}

/** Lines like `- 題目：A：說明` for every answered question (empty when nothing was picked). */
export function formatSelectionLines(version: Pick<ProposalVersion, 'choices' | 'selections'>): string[] {
  const lines: string[] = [];
  for (const choice of version.choices ?? []) {
    const picked = version.selections?.[choice.id] ?? [];
    if (picked.length === 0) continue;
    const labels = picked.map(id => {
      const label = choice.options.find(o => o.id === id)?.label;
      return label ? `${id}：${label}` : id;
    });
    lines.push(`- ${choice.title}：${labels.join('；')}`);
  }
  return lines;
}
