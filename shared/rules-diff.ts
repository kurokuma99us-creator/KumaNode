/**
 * @file Pure three-way classification and human-readable change summarization for project-owned rule files.
 * Shared across server auto-import, read-only checkout inspection, `kn` CLI and the web UI.
 */
import { diffLines } from 'diff';
import type { ProjectRuleSyncMeta } from './domain/rules.ts';

/** Relationship between the repository version, KN server version and the last synced baseline. */
export type ProjectRuleThreeWay = 'equal' | 'kn-only' | 'repo-only' | 'both-changed';

function normalizeLf(content: string): string {
  return content.replace(/\r\n/g, '\n');
}

function countNonEmptyLines(text: string): number {
  return normalizeLf(text)
    .split('\n')
    .filter(line => line.trim().length > 0).length;
}

function formatSnippet(raw: string): string {
  const collapsed = raw.replace(/\s+/g, ' ').trim();
  if (!collapsed) return '';
  return collapsed.length > 36 ? `${collapsed.slice(0, 36)}…` : collapsed;
}

function firstMeaningfulLine(text: string): string {
  for (const line of normalizeLf(text).split('\n')) {
    const trimmed = line.trim();
    if (trimmed) return formatSnippet(trimmed);
  }
  return '';
}

/**
 * Resolves the effective common-ancestor hash for a project-owned rule file.
 * If an auto-import or manual local import updated KN while `rules/.kn-manifest.json` still held the older
 * `manifestHash`, the recorded `syncedHash` is the true baseline; once `kn rules apply` updates the manifest,
 * `trackedHash` supersedes the old baseline.
 */
export function resolveEffectiveBaseHash(trackedHash: string | null, syncMeta?: ProjectRuleSyncMeta): string | null {
  if (syncMeta && syncMeta.manifestHash === trackedHash) {
    return syncMeta.syncedHash;
  }
  return trackedHash;
}

/** Classifies whether only the repository, only KN, neither, or both sides modified a project-owned rule file. */
export function classifyProjectRuleThreeWay(input: {
  repoHash: string | null;
  knHash: string | null;
  trackedHash: string | null;
  syncMeta?: ProjectRuleSyncMeta;
}): ProjectRuleThreeWay {
  const { repoHash, knHash, trackedHash, syncMeta } = input;
  if (repoHash === knHash) return 'equal';
  const baseHash = resolveEffectiveBaseHash(trackedHash, syncMeta);
  if (knHash === baseHash && repoHash !== baseHash) return 'repo-only';
  if (repoHash === baseHash && knHash !== baseHash) return 'kn-only';
  return 'both-changed';
}

/**
 * Produces a concise Traditional Chinese summary of what one side (KN web UI or local repo) changed relative
 * to `baseContent`. Pass `undefined` for `baseContent` when the pre-edit text is unavailable, and `null` when
 * the file genuinely did not exist at the baseline.
 */
export function summarizeRuleSideChange(baseContent: string | null | undefined, nextContent: string | null): string {
  if (baseContent === undefined) {
    if (nextContent === null) return '刪除檔案';
    const lines = countNonEmptyLines(nextContent);
    const snippet = firstMeaningfulLine(nextContent);
    return `修改內容（共 ${lines} 行${snippet ? `，首行「${snippet}」` : ''}）`;
  }
  if (baseContent === null && nextContent === null) return '未變更';
  if (baseContent === null && nextContent !== null) {
    const lines = countNonEmptyLines(nextContent);
    const snippet = firstMeaningfulLine(nextContent);
    return `新增檔案（${lines} 行${snippet ? `，如「${snippet}」` : ''}）`;
  }
  if (baseContent !== null && nextContent === null) {
    return '刪除檔案';
  }
  const parts = diffLines(normalizeLf(baseContent ?? ''), normalizeLf(nextContent ?? ''));
  let added = 0;
  let removed = 0;
  let addedSnippet = '';
  let removedSnippet = '';
  for (const part of parts) {
    if (!part.added && !part.removed) continue;
    const lines = part.value.split('\n');
    // `diffLines` chunks typically end with a trailing `\n`, creating one empty trailing element.
    if (lines.length > 0 && lines[lines.length - 1] === '') lines.pop();
    if (part.added) {
      added += lines.length;
      if (!addedSnippet) {
        const hit = lines.find(l => l.trim().length > 0);
        if (hit) addedSnippet = formatSnippet(hit);
      }
    } else if (part.removed) {
      removed += lines.length;
      if (!removedSnippet) {
        const hit = lines.find(l => l.trim().length > 0);
        if (hit) removedSnippet = formatSnippet(hit);
      }
    }
  }
  const snippet = addedSnippet || removedSnippet;
  if (added === 0 && removed === 0) return '修改格式或換行';
  return `修改（+${added}/-${removed} 行${snippet ? `，如「${snippet}」` : ''}）`;
}

/** Formats a single-line conflict reason combining both sides' change summaries. */
export function buildTwoWayConflictReason(knChange: string, repoChange: string): string {
  return `兩邊皆已修改：KN 網頁${knChange}；倉庫${repoChange}`;
}
