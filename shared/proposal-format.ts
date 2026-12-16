/**
 * @file Shared proposal formatting templates, CLI/UI submission guides, Markdown section extraction,
 * and automatic legacy/new proposal normalization for Plan, Review and Delivery submissions.
 */
import type { ProposalKind, ProposalVersion } from './domain/writeback.ts';
import { proposalKindNames } from './domain/writeback.ts';
import { findSection } from './node-template.ts';

const DELIVERY_TEMPLATE_HEAD = `## 完成項目

1. **主要變更一**：說明實際落地的模組、功能或文件，並附相關提交 SHA（例如 \`abc1234\`）。
2. **主要變更二**：說明相關整合與清理結果。
`;

const DELIVERY_TEMPLATE_TAIL = `## 驗證結果

- **靜態檢查／編譯**：說明執行的命令與結果（例如 \`npm run typecheck\`、\`npm run lint\`）
- **自動化測試**：說明通過／覆蓋範圍（例如 \`npm test\` X/X 通過）
- **實測／Demo**：說明實際開啟路徑、畫幅或環境（含 \`publishId\`）

## 已知限制與後續待辦

- 誠實列出未覆蓋項目、環境限制或下一步需人工處理的節點
`;

/** Placeholder appended to every acceptance item of the delivery template's 「驗收對照」 section. */
export const DELIVERY_ACCEPTANCE_PLACEHOLDER = '<證據（Demo／測試／實際觀察）或未驗原因>';

const DELIVERY_ACCEPTANCE_HINT = `- 逐條列出任務書的驗收項目與對應證據（Demo／測試／實際觀察）；沒驗到的寫原因。可用 \`kn deliver template <ref>\` 帶出該節點的驗收項目。`;

/**
 * Builds the delivery template; `acceptanceItems` (the node brief's 「驗收」 list items) are expanded one per line
 * under 「驗收對照」 so each one gets its evidence or the reason it was not verified. Empty input yields the hint line.
 */
export function buildDeliveryTemplate(acceptanceItems: string[] = []): string {
  const rows =
    acceptanceItems.length > 0
      ? acceptanceItems.map(item => `- ${item}：${DELIVERY_ACCEPTANCE_PLACEHOLDER}`)
      : [DELIVERY_ACCEPTANCE_HINT];
  return `${DELIVERY_TEMPLATE_HEAD}\n## 驗收對照\n\n${rows.join('\n')}\n\n${DELIVERY_TEMPLATE_TAIL}`;
}

/**
 * Extracts the top-level list items (`- [ ]`, `- [x]`, `-`, `*`, `1.`) of a node brief's 「驗收」 section
 * (「完成條件」 for group nodes) as plain lines without the list marker, checkbox or trailing full stop.
 */
export function extractAcceptanceItems(details: string): string[] {
  const body = findSection(details, '驗收', ['完成條件']);
  if (!body) return [];
  const items: string[] = [];
  for (const line of body.replace(/\r\n/g, '\n').split('\n')) {
    const match = /^(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?(.+?)\s*$/.exec(line);
    const text = match?.[1]?.replace(/[。．.；;]+$/, '').trim();
    if (text) items.push(text);
  }
  return items;
}

/** Standard structured Markdown starter templates for each proposal kind (always start at `##`). */
export const PROPOSAL_TEMPLATES: Record<ProposalKind, string> = {
  plan: `## 要你決定的事

1. **用使用者看得到的結果寫成問句**（建議 A）：選 A 會看到什麼；選 B 會看到什麼。（每題最多兩行，最多 5 題；選項另用 --option 或 --choices-file 列成可點選的）

## 做完你會看到什麼

- 使用者能試玩或看到的結果，最多 5 條；不寫檔案、函式、步驟與測試做法。

## 這次不做

- 使用者可能以為包含、其實不包含的事，最多 3 條；沒有就刪掉這一節。
`,
  review: `## 審閱重點

說明本次送審的階段性設計、候選方案或驗證材料，以及希望人類拍板的重點。

## 方案比較／現況摘要

| 候選／項目 | 做法摘要 | 優缺點與影響 |
| --- | --- | --- |
| 方案 A | 說明核心差異 | 列出優缺點或成本 |
| 方案 B | 說明核心差異 | 列出優缺點或成本 |

## 待確認問題

1. 請確認採用哪個方案或是否需調整方向。
`,
  delivery: buildDeliveryTemplate(),
};

export type ProposalGuideSpec = {
  cliSignature: string;
  templateCmd: string;
  summaryRule: string;
  recommendedSections: string[];
  exampleCmd: string;
};

/** Per-kind submission rules and CLI examples shared by `kn <kind> --help` and the Web UI guide panel. */
export const PROPOSAL_GUIDES: Record<ProposalKind, ProposalGuideSpec> = {
  plan: {
    cliSignature:
      'kn plan submit <ref> --title "<計畫標題>" --summary "<一句話結論>" --file <plan.md> [--option "A：…" --option "B：…" | --choices-file <f>] [--doc <repoPath>] [--attach <file>] [--proposal <id>] --wait',
    templateCmd: 'kn plan template',
    summaryRule:
      '--summary 只放一句：有幾件事要使用者決定、最重要的是哪一件（建議 120 字內）；正文用 UTF-8 Markdown 檔案傳入 --file（或 --file - 讀 stdin）。',
    recommendedSections: ['要你決定的事', '做完你會看到什麼', '這次不做'],
    exampleCmd:
      'kn plan submit N-1 --title "受擊與保護的三個取捨" --summary "有 3 件事要你選，最重要的是被圍毆時保護要多強。" --file plan.md --choices-file choices.md --wait',
  },
  review: {
    cliSignature:
      'kn review submit <ref> --title "<審閱標題>" --summary "<一句話結論>" --file <review.md> [--option "A：…" --option "B：…" | --choices-file <f>] [--option-attach A=<file>] [--evidence-file <f>] [--demo <publishId>] [--attach <file>] [--proposal <id>] --wait',
    templateCmd: 'kn review template',
    summaryRule:
      '--summary 只放 1–2 句審閱結論，方案比較與檢查細節請傳入 --file，實測紀錄／數據可另放 --evidence-file。',
    recommendedSections: ['審閱重點', '方案比較／現況摘要', '待確認問題'],
    exampleCmd:
      'kn review submit N-9 --title "角色畫風候選審閱" --summary "A/B/C 三組樣張，建議 B。" --file review.md --option "A：粗墨線" --option "B：沙雕簡筆（建議）" --option "C：表情包拼貼" --option-attach A=a.png --option-attach B=b.png --option-attach C=c.png --wait',
  },
  delivery: {
    cliSignature:
      'kn deliver <ref> --summary "<一句話交付結論>" --file <delivery.md> [--verification-file <verify.md>] [--artifact "<標籤>:<路徑>"] [--demo <publishId>] [--attach <file>] [--proposal <id>] --wait',
    templateCmd: 'kn deliver template <ref>',
    summaryRule: '--summary 只放 1–2 句交付結果，完成清單請傳入 --file，驗證命令與實測明細請傳入 --verification-file。',
    recommendedSections: ['完成項目', '驗收對照', '驗證結果', '已知限制與後續待辦'],
    exampleCmd:
      'kn deliver N-1 --summary "完成戰鬥模擬核心並通過 28 項測試，已發佈試玩 Demo。" --file delivery.md --verification-file verify.md --demo a1b2c3d4 --wait',
  },
};

/** Formats detailed Chinese CLI help for `kn plan|review|deliver --help` and `kn help <kind>`. */
export function formatProposalCliGuide(kind: ProposalKind): string {
  const label = proposalKindNames[kind];
  const guide = PROPOSAL_GUIDES[kind];
  const cmdName = kind === 'delivery' ? 'deliver' : `${kind} submit`;
  const lines = [
    `KumaNode ${label}提交指南（kn ${cmdName}）`,
    '',
    '用法：',
    `  ${guide.cliSignature}`,
    ...(kind === 'delivery'
      ? [
          '  kn deliver template <ref>                 輸出交付範本，「驗收對照」逐條帶出該節點任務書的驗收項目',
          '  kn deliver template                       不帶 <ref>：輸出不含驗收項目的靜態範本（可離線）',
        ]
      : [`  ${guide.templateCmd}                       輸出標準 ${label} Markdown 範本`]),
    '',
    '欄位分工（重要，決定 Web 介面可讀性）：',
    `  --title <文字>            提案標題（可省略；建議簡短明確，如「模組拆分與實作計畫」；不要放節點編號）`,
    `  --summary <一句話>        ${guide.summaryRule}`,
    `  --file <path|->           結構化 Markdown 正文（直接從 ## 章節標題開始，勿重複 H1 標題；支援 - 讀 stdin）`,
    `  --summary-file <path|->   僅用於避免 Windows 殼層引號轉義的一句話摘要檔；勿將整份計畫塞入摘要`,
  ];

  if (kind === 'review') {
    lines.push(
      '  --evidence-file <path|->  補充測試輸出、Benchmark 或截圖說明（Markdown）',
      '  --option-attach <代號>=<檔案> 把圖片或附件放在某個選項底下（可重複）',
    );
  } else if (kind === 'delivery') {
    lines.push(
      '  --verification-file <p|-> 驗證命令、環境、實測路徑與限制明細（Markdown）',
      '  --artifact "<標籤>:<路徑>" 登記交付產出物（可重複傳入多次）',
      '  --demo <publishId>        關聯 kn demo publish 產生的 H5 Demo 快照；有可玩畫面的審閱與交付一律帶上，使用者才能在 KN 直接點開試玩',
    );
  }

  lines.push(
    '  --option "<代號>：<說明>"   要使用者點選的選項（可重複；同一份提案裡列出全部選項，不要拆成多份提案）',
    '  --choice-title <題目>     --option 這一題的題目（預設「請選一個方案」）；加 --multi 允許多選',
    '  --choices-file <path>     多題時用：每題「## 題目」（多選題在題目後加「（可多選）」），選項「- A：說明」列在下面',
    '  --doc <repoPath>          附帶上傳倉庫內相關 Markdown 文件快照（可重複）',
    '  --attach <filePath>       上傳圖片或附件（可重複）',
    '  --proposal <proposalId>   追加新版本（v2, v3...）至既有提案',
    '  --wait [--timeout 90]     阻塞等待瀏覽器人工決議（逾時退出碼 3）',
    '',
    `建議章節結構（可用 ${guide.templateCmd} > draft.md 直接套用）：`,
    ...guide.recommendedSections.map(section => `  - ## ${section}`),
    '',
    '撰寫規範：',
    ...(kind === 'plan'
      ? [
          '  - 沒有要使用者決定的事就不送計畫：記一筆狀態紀錄（kn progress add --kind status）直接開工',
          '  - 正文不超過 25 行，只寫要決定的事、做完會看到什麼、這次不做；檔案路徑、分支狀態、執行步驟與測試做法記在狀態紀錄，不放進計畫',
          '  - 每個問題 2～4 個選項，建議項排第一並標「（建議）」，每個選項用一句話寫使用者會看到什麼不同',
        ]
      : []),
    ...(kind === 'delivery'
      ? ['  - 「驗收對照」逐條對應任務書的驗收項目：寫證據（Demo／測試／實際觀察），沒驗到的寫原因']
      : []),
    '  - 內文自 `##` 開始，段落控制在 3 行內；選項、步驟或對比優先使用 GFM 表格（| 欄位 | ... |）',
    '  - 驗收項目使用 `- [ ]` 勾選清單；路徑、指令、符號與 SHA 一律使用反引號 `` ` `` 包覆',
    '  - 若省略 --summary 而僅傳 --file，系統會自動從 Markdown 內文擷取精簡摘要',
    '  - 要使用者從幾個方案中選：一份提案列出全部選項（--option 或 --choices-file），各選項的圖用 --option-attach 掛上；不要每個方案各送一份提案',
    '  - 使用者在瀏覽器點選選項後才能通過；--wait 回傳的決議會列出「使用者點選的選項」',
    '',
    '範例：',
    `  ${guide.exampleCmd}`,
    '',
  );
  return lines.join('\n');
}

/** Strips inline Markdown markers (`[label](url)`, bold/italic, code ticks, heading/list prefixes) into plain text. */
export function stripMarkdownInline(text: string): string {
  return text
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/(\*\*|__|~~)(.*?)\1/g, '$2')
    .replace(/(^|\s)[*_]([^*_]+)[*_](?=\s|$)/g, '$1$2')
    .replace(/^\s{0,3}(?:#{1,6}\s+|>\s*|[-*+]\s+(?:\[[ xX]\]\s+)?|\d+\.\s+)/, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Whether `text` looks like a multi-line Markdown document rather than a concise 1-2 sentence summary.
 */
export function looksLikeMarkdownDocument(text: string): boolean {
  const normalized = text.replace(/\r\n/g, '\n').trim();
  if (!normalized?.includes('\n')) return false;

  if (/^\s{0,3}#{1,6}\s+\S/m.test(normalized)) return true;
  if (/^\s*(?:```|~~~)/m.test(normalized)) return true;
  if (/^\s*\|.+\|\s*\n\s*\|[\s:|-]+\|/m.test(normalized)) return true;
  if (/^\s*(?:[-*+]|\d+\.)\s+\S/m.test(normalized)) return true;
  if (/^\s*>\s+\S/m.test(normalized)) return true;

  const nonEmptyLines = normalized.split('\n').filter(line => line.trim().length > 0);
  return nonEmptyLines.length >= 3 || normalized.length > 240;
}

function truncateCleanly(text: string, maxLen: number): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, Math.max(1, maxLen - 1)).trimEnd()}…`;
}

/**
 * Extracts a concise single-line plain-text summary (<= 160 chars) from a structured Markdown document.
 */
export function extractPlainSummaryFromMarkdown(markdown: string, fallbackTitle?: string): string {
  const normalized = markdown.replace(/\r\n/g, '\n').trim();
  if (!normalized) return fallbackTitle?.trim() || '（詳見內文）';

  const lines = normalized.split('\n');
  let inFence = false;
  let fenceMarker = '';
  let h1Text = '';
  let seenH2 = false;
  const introProse: string[] = [];
  let firstMeaningfulLine = '';

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    const fenceMatch = /^(```+|~~~+)/.exec(trimmed);
    if (fenceMatch) {
      const markerChar = fenceMatch[1]?.[0] ?? '`';
      if (!inFence) {
        inFence = true;
        fenceMarker = markerChar;
      } else if (markerChar === fenceMarker) {
        inFence = false;
        fenceMarker = '';
      }
      continue;
    }
    if (inFence || !trimmed) continue;

    if (/^#{1,6}\s+/.test(trimmed)) {
      if (/^#\s+/.test(trimmed) && !h1Text) {
        h1Text = stripMarkdownInline(trimmed);
      } else if (/^##\s+/.test(trimmed)) {
        seenH2 = true;
      }
      continue;
    }

    if (/^[-*_]{3,}$/.test(trimmed) || /^\|[\s:|-]+\|$/.test(trimmed)) continue;

    const isListOrTableOrQuote =
      /^(?:[-*+]|\d+\.)\s+/.test(trimmed) || trimmed.startsWith('|') || trimmed.startsWith('>');
    const plain = stripMarkdownInline(trimmed);
    if (!plain) continue;

    if (!seenH2 && !isListOrTableOrQuote) {
      introProse.push(plain);
      if (introProse.join(' ').length >= 100) break;
      continue;
    }

    if (!firstMeaningfulLine && !trimmed.startsWith('|')) {
      firstMeaningfulLine = plain;
    }
  }

  if (introProse.length > 0) {
    return truncateCleanly(introProse.join(' '), 160);
  }

  const trimmedTitle = (fallbackTitle ?? '').trim();
  if (h1Text && h1Text !== trimmedTitle && h1Text.length > 6) {
    return truncateCleanly(h1Text, 160);
  }

  if (firstMeaningfulLine) {
    return truncateCleanly(firstMeaningfulLine, 160);
  }

  return truncateCleanly(h1Text || trimmedTitle || '（詳見內文）', 160);
}

/**
 * Formats any raw summary or Markdown body into a crisp single-line summary suitable for cards, Inbox and CLI tables.
 */
export function formatSingleLineSummary(raw: string, fallbackTitle?: string): string {
  const normalized = raw.replace(/\r\n/g, '\n').trim();
  if (!normalized) return fallbackTitle?.trim() || '（詳見內文）';
  if (looksLikeMarkdownDocument(normalized)) {
    return extractPlainSummaryFromMarkdown(normalized, fallbackTitle);
  }
  return truncateCleanly(stripMarkdownInline(normalized), 180);
}

export type NormalizedProposalSubmission = {
  summary: string;
  content: string;
  promotedFromSummary: boolean;
  derivedSummaryFromContent: boolean;
};

/**
 * Normalizes proposal submission fields:
 * - If `content` is empty and `summary` contains multi-line Markdown, promotes `summary` -> `content` and derives a concise `summary`.
 * - If `summary` is empty and `content` is non-empty, derives a concise `summary` from `content`.
 */
export function normalizeProposalSubmission(input: {
  title?: string;
  summary?: string;
  content?: string;
}): NormalizedProposalSubmission {
  const rawSummary = (input.summary ?? '').replace(/\r\n/g, '\n').trim();
  const rawContent = (input.content ?? '').replace(/\r\n/g, '\n').trim();

  if (!rawContent && looksLikeMarkdownDocument(rawSummary)) {
    return {
      summary: extractPlainSummaryFromMarkdown(rawSummary, input.title),
      content: rawSummary,
      promotedFromSummary: true,
      derivedSummaryFromContent: false,
    };
  }

  if (!rawSummary && rawContent) {
    return {
      summary: extractPlainSummaryFromMarkdown(rawContent, input.title),
      content: rawContent,
      promotedFromSummary: false,
      derivedSummaryFromContent: true,
    };
  }

  return {
    summary: rawSummary,
    content: rawContent,
    promotedFromSummary: false,
    derivedSummaryFromContent: false,
  };
}

export type NormalizedProposalDisplay = {
  summaryText: string;
  singleLineSummary: string;
  bodyMarkdown: string;
  summaryPromoted: boolean;
  showSummaryCallout: boolean;
};

/**
 * Normalizes a stored `ProposalVersion` for display without mutating persisted SQLite data.
 * Seamlessly renders legacy proposals whose full Markdown body was previously stored inside `summary`.
 */
export function normalizeProposalDisplay(
  version: Pick<ProposalVersion, 'summary' | 'content'>,
  proposalTitle?: string,
): NormalizedProposalDisplay {
  const rawSummary = version.summary.replace(/\r\n/g, '\n').trim();
  const rawContent = version.content.replace(/\r\n/g, '\n').trim();

  if (!rawContent && looksLikeMarkdownDocument(rawSummary)) {
    const derived = extractPlainSummaryFromMarkdown(rawSummary, proposalTitle);
    const trimmedTitle = (proposalTitle ?? '').trim();
    return {
      summaryText: derived,
      singleLineSummary: derived,
      bodyMarkdown: rawSummary,
      summaryPromoted: true,
      showSummaryCallout: Boolean(derived) && derived !== trimmedTitle && derived !== '（詳見內文）',
    };
  }

  const singleLineSummary = formatSingleLineSummary(rawSummary || rawContent, proposalTitle);
  return {
    summaryText: rawSummary,
    singleLineSummary,
    bodyMarkdown: rawContent,
    summaryPromoted: false,
    showSummaryCallout: Boolean(rawSummary),
  };
}

/** Unicode-safe heading slugifier matching `shared/rules-utils.ts` anchor conventions. */
export function slugifyHeading(text: string): string {
  const slug = text
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}_ -]/gu, '')
    .replace(/ /g, '-');
  return slug || 'section';
}

export type ProposalSectionHeading = {
  id: string;
  level: 1 | 2 | 3;
  text: string;
  isDecision: boolean;
};

const DECISION_HEADING_RE = /決[定策]|待確認|請.*決定|需.*確認|選項|審批|decision/i;

/**
 * Extracts navigable section headings from Markdown content (ignoring fenced code blocks).
 * Prefers `##` headings and falls back to `###` headings when no `##` headings are present.
 */
export function extractMarkdownSections(markdown: string): ProposalSectionHeading[] {
  const normalized = markdown.replace(/\r\n/g, '\n');
  if (!normalized.trim()) return [];

  const allHeadings: { level: 1 | 2 | 3; text: string; id: string }[] = [];
  const counts = new Map<string, number>();
  let inFence = false;
  let fenceMarker = '';

  for (const rawLine of normalized.split('\n')) {
    const trimmed = rawLine.trim();
    const fenceMatch = /^(```+|~~~+)/.exec(trimmed);
    if (fenceMatch) {
      const markerChar = fenceMatch[1]?.[0] ?? '`';
      if (!inFence) {
        inFence = true;
        fenceMarker = markerChar;
      } else if (markerChar === fenceMarker) {
        inFence = false;
        fenceMarker = '';
      }
      continue;
    }
    if (inFence) continue;

    const match = /^(#{1,3})\s+(.+?)\s*#*\s*$/.exec(trimmed);
    if (!match) continue;
    const hashes = match[1] ?? '';
    const level = hashes.length as 1 | 2 | 3;
    const text = stripMarkdownInline(match[2] ?? '');
    if (!text) continue;

    const base = slugifyHeading(text);
    const seen = counts.get(base) ?? 0;
    counts.set(base, seen + 1);
    const id = seen > 0 ? `${base}-${seen}` : base;
    allHeadings.push({ level, text, id });
  }

  const h2s = allHeadings.filter(h => h.level === 2);
  const picked = h2s.length > 0 ? h2s : allHeadings.filter(h => h.level === 3);

  return picked.map(h => ({
    ...h,
    isDecision: DECISION_HEADING_RE.test(h.text),
  }));
}
