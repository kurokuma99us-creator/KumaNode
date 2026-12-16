/**
 * @file Browser- and Node-safe pure utilities for rule paths, skill frontmatter, Markdown link checking,
 * managed `AGENTS.md` / `CLAUDE.md` blocks, local manifests and deterministic diff plans.
 */
import type { ProjectKind } from './domain/node.ts';
import { projectKinds } from './domain/node.ts';
import type {
  KnRuleManifest,
  LocalRulesState,
  MergedRulesPayload,
  RuleFile,
  RuleFileChange,
  RuleLinkIssue,
} from './domain/rules.ts';
import { CLAUDE_ENTRY_PATH, COMMON_ENTRY_PATH, KN_MANIFEST_PATH } from './domain/rules.ts';
import {
  buildTwoWayConflictReason,
  classifyProjectRuleThreeWay,
  resolveEffectiveBaseHash,
  summarizeRuleSideChange,
} from './rules-diff.ts';

const PORTABLE_SEGMENT_RE =
  /^(?!con(?:\.|$)|prn(?:\.|$)|aux(?:\.|$)|nul(?:\.|$)|(?:com|lpt)[1-9](?:\.|$))[\p{L}\p{N}_-][\p{L}\p{N}_. -]*$/iu;

const CUSTOM_AGENT_DIR_RE =
  /(?:^|\/)(?:\.agents|\.agent|_agents|_agent|\.claude|\.codex)\/(?:agents(?:\/|$)|agents\.json$)/i;

const AGENTS_BEGIN_RE = /<!--\s*kumanode:begin\s+rules=([a-f0-9]+)\s*-->/;
const AGENTS_BLOCK_RE = /<!--\s*kumanode:begin\s+rules=([a-f0-9]+)\s*-->\n?([\s\S]*?)\n?<!--\s*kumanode:end\s*-->/;

/** Normalizes CRLF line endings to LF so Windows and Unix checkouts never produce line-ending drift. */
export function normalizeLineEndings(content: string): string {
  return content.replace(/\r\n/g, '\n');
}

/** Rejects custom sub-agent folders (`.agents/agents/`, `.claude/agents/`, `.codex/agents/`) just like KP. */
export function isForbiddenCustomAgentPath(path: string): boolean {
  return CUSTOM_AGENT_DIR_RE.test(path);
}

/** Whether `path` is a valid Agent skill file `.agents/skills/<name>/SKILL.md` with a portable lowercase folder name. */
export function isSkillPath(path: string): boolean {
  if (!/^\.agents\/skills\/[a-z0-9][a-z0-9-]*\/SKILL\.md$/i.test(path)) return false;
  if (!path.startsWith('.agents/skills/') || !path.endsWith('/SKILL.md')) return false;
  const segment = path.split('/')[2] ?? '';
  return PORTABLE_SEGMENT_RE.test(segment);
}

/**
 * Whether `path` is a skill reference file `.agents/skills/<name>/references/<file>.md` (one level only). It belongs
 * to the rule layer (common or project) that owns the skill's `SKILL.md`.
 */
export function isSkillReferencePath(path: string): boolean {
  const parts = path.split('/');
  if (parts.length !== 5 || parts[0] !== '.agents' || parts[1] !== 'skills' || parts[3] !== 'references') {
    return false;
  }
  const file = parts[4] ?? '';
  return isSkillPath(`.agents/skills/${parts[2]}/SKILL.md`) && file.endsWith('.md') && PORTABLE_SEGMENT_RE.test(file);
}

/** `SKILL.md` path of the skill owning `path` (a skill file or one of its reference files), or `null`. */
export function skillEntryPathOf(path: string): string | null {
  if (isSkillPath(path)) return path;
  if (isSkillReferencePath(path)) return `.agents/skills/${path.split('/')[2]}/SKILL.md`;
  return null;
}

/**
 * Whether `path` may exist in a rule set of `scope`:
 * - Common: `AGENTS.md`, `rules/common/**\/*.md`, `.agents/skills/<name>/SKILL.md` or its `references/<file>.md`
 * - Project: `rules/project/**\/*.md`, `.agents/skills/<name>/SKILL.md` or its `references/<file>.md`
 */
export function allowedRulePath(path: string, scope: 'common' | 'project'): boolean {
  if (!path || path.length > 200 || path.includes('\\') || path.includes('\0') || path.includes(':')) return false;
  if (isForbiddenCustomAgentPath(path)) return false;
  if (isSkillPath(path) || isSkillReferencePath(path)) return true;
  if (scope === 'common' && path === COMMON_ENTRY_PATH) return true;
  const parts = path.split('/');
  return (
    parts[0] === 'rules' &&
    parts[1] === scope &&
    parts.length > 2 &&
    path.endsWith('.md') &&
    parts.slice(2).every(part => PORTABLE_SEGMENT_RE.test(part) && !/[ .]$/.test(part))
  );
}

/** Validates required YAML frontmatter (`name` matching folder name + non-empty `description`) on `SKILL.md`. */
export function validateSkillFrontmatter(path: string, content: string): string | null {
  if (!isSkillPath(path)) return null;
  const skillName = path.split('/')[2] ?? '';
  const frontMatter = /^---\r?\n([\s\S]+?)\r?\n---(?:\r?\n|$)/.exec(content)?.[1] ?? '';
  const declared = /^name:\s*(.+)$/m
    .exec(frontMatter)?.[1]
    ?.trim()
    .replace(/^['"]|['"]$/g, '');
  if (declared !== skillName || !/^description:\s*\S/m.test(frontMatter)) {
    return 'SKILL.md 須包含與資料夾名稱相符的 YAML name 及非空 description';
  }
  return null;
}

/** Extracts the first `# Heading` title from a Markdown rule file, falling back to its basename. */
export function extractMarkdownTitle(path: string, content: string): string {
  const match = /^# +(.+)$/m.exec(content);
  if (match?.[1]?.trim()) return match[1].trim();
  if (isSkillPath(path)) return path.split('/')[2] ?? path;
  return path.split('/').at(-1) ?? path;
}

/** Pure POSIX dirname without importing `node:path`. */
function posixDirname(p: string): string {
  const idx = p.lastIndexOf('/');
  return idx < 0 ? '' : p.slice(0, idx);
}

/** Pure POSIX path normalization without importing `node:path`. */
function posixNormalize(p: string): string {
  const parts = p.split('/');
  const out: string[] = [];
  for (const part of parts) {
    if (!part || part === '.') continue;
    if (part === '..') {
      if (out.length === 0 || out[out.length - 1] === '..') out.push('..');
      else out.pop();
    } else {
      out.push(part);
    }
  }
  return out.join('/');
}

function collectMarkdownAnchors(content: string): Set<string> {
  const counts = new Map<string, number>();
  const headings = content.matchAll(/^ {0,3}#{1,6}\s+([^\n]+?)\s*#*\s*$/gm);
  return new Set(
    Array.from(headings, heading => {
      const value = (heading[1] ?? '')
        .trim()
        .toLowerCase()
        .replace(/[^\p{L}\p{N}_ -]/gu, '')
        .replace(/ /g, '-');
      const count = counts.get(value) ?? 0;
      counts.set(value, count + 1);
      return count ? `${value}-${count}` : value;
    }),
  );
}

/**
 * Validates every relative Markdown link and heading anchor across a rule set, ignoring fenced code blocks and
 * inline code spans. `resolveExternal` may supply file contents for paths outside the rule set (e.g. repo files).
 */
export function validateMarkdownLinks(
  files: RuleFile[],
  resolveExternal?: (path: string) => string | null,
): RuleLinkIssue[] {
  const issues: RuleLinkIssue[] = [];
  const anchorCache = new Map<string, Set<string> | null>(
    files.map(file => [file.path, collectMarkdownAnchors(normalizeLineEndings(file.content))]),
  );

  for (const file of files) {
    if (!file.path.endsWith('.md')) continue;
    const text = normalizeLineEndings(file.content)
      .replace(/^ {0,3}(`{3,}|~{3,})[^\n]*\n[\s\S]*?^ {0,3}\1[ \t]*$/gm, '')
      .replace(/`[^`\n]+`/g, '');
    const hrefs = [
      ...text.matchAll(/\]\(\s*(?:<([^>]+)>|([^\s)]+))/g),
      ...text.matchAll(/^ {0,3}\[[^\]]+\]:\s*(?:<([^>]+)>|([^\s]+))/gm),
    ];
    for (const link of hrefs) {
      const href = link[1] ?? link[2];
      if (!href) continue;
      if (/^(?:https?:|mailto:)/i.test(href)) continue;

      const rawParts = href.split('#', 2);
      let pathPart: string | null = null;
      let anchorPart: string | null = null;
      try {
        pathPart = decodeURIComponent(rawParts[0] ?? '');
        anchorPart = rawParts[1] !== undefined ? decodeURIComponent(rawParts[1]) : '';
      } catch {
        issues.push({ file: file.path, href, reason: '連結編碼無效' });
        continue;
      }

      if (/^\/|[\\:]/.test(pathPart)) {
        issues.push({ file: file.path, href, reason: '不可使用絕對路徑或 Windows 分隔符' });
        continue;
      }

      const dir = posixDirname(file.path);
      const rawDest = pathPart ? (dir ? `${dir}/${pathPart}` : pathPart) : file.path;
      const destination = posixNormalize(rawDest).replace(/\/$/, '');
      if (destination === '..' || destination.startsWith('../')) {
        issues.push({ file: file.path, href, reason: '連結超出倉庫根目錄' });
        continue;
      }

      if (!anchorCache.has(destination)) {
        const externalContent = resolveExternal ? resolveExternal(destination) : null;
        anchorCache.set(
          destination,
          externalContent === null ? null : collectMarkdownAnchors(normalizeLineEndings(externalContent)),
        );
      }
      const targetAnchors = anchorCache.get(destination);
      if (!targetAnchors) {
        issues.push({ file: file.path, href, reason: `找不到目標檔案：${destination}` });
        continue;
      }
      if (anchorPart && !targetAnchors.has(anchorPart.toLowerCase())) {
        issues.push({ file: file.path, href, reason: `目標檔案缺少標題錨點 #${anchorPart}` });
      }
    }
  }
  return issues;
}

/** Extracts the KN rule version stamped in an `AGENTS.md` managed block, or `null`. */
export function extractAgentsBlockVersion(agentsText: string): string | null {
  return AGENTS_BEGIN_RE.exec(normalizeLineEndings(agentsText))?.[1] ?? null;
}

/** Extracts the inner body of an `AGENTS.md` managed block (trimmed), or `null` if absent. */
export function extractAgentsBlockBody(agentsText: string): string | null {
  const match = AGENTS_BLOCK_RE.exec(normalizeLineEndings(agentsText));
  return match ? (match[2] ?? '').trim() : null;
}

/**
 * Builds the next `AGENTS.md` content while strictly preserving any user-authored text outside the
 * `<!-- kumanode:begin rules=... --> ... <!-- kumanode:end -->` managed block.
 */
export function buildManagedAgentsContent(
  existing: string,
  merged: Pick<MergedRulesPayload, 'version' | 'agentsBlock'>,
): string {
  const normalizedExisting = normalizeLineEndings(existing);
  const managedBlock = [
    `<!-- kumanode:begin rules=${merged.version} -->`,
    normalizeLineEndings(merged.agentsBlock).trim(),
    '<!-- kumanode:end -->',
  ].join('\n');

  if (!normalizedExisting.trim()) {
    return `${managedBlock}\n`;
  }
  if (AGENTS_BLOCK_RE.test(normalizedExisting)) {
    return normalizedExisting.replace(AGENTS_BLOCK_RE, managedBlock);
  }
  const suffix = normalizedExisting.endsWith('\n') ? '\n' : '\n\n';
  return `${normalizedExisting}${suffix}${managedBlock}\n`;
}

/** Whether `CLAUDE.md` imports `@AGENTS.md`. */
export function hasClaudeAgentsImport(claudeText: string): boolean {
  return normalizeLineEndings(claudeText)
    .split('\n')
    .some(line => line.trim() === '@AGENTS.md');
}

/** Ensures `CLAUDE.md` imports `@AGENTS.md` without overwriting existing lines. */
export function buildClaudeContent(existing: string): string {
  const normalized = normalizeLineEndings(existing);
  if (!normalized.trim()) return '@AGENTS.md\n';
  if (hasClaudeAgentsImport(normalized)) return normalized;
  const suffix = normalized.endsWith('\n') ? '' : '\n';
  return `${normalized}${suffix}@AGENTS.md\n`;
}

/** Parses and validates a local `rules/.kn-manifest.json` file; returns `null` if malformed. */
export function parseKnManifest(raw: string): KnRuleManifest | null {
  try {
    const parsed = JSON.parse(raw) as Partial<KnRuleManifest>;
    if (!parsed || typeof parsed.version !== 'string' || !Array.isArray(parsed.files)) return null;
    const validKind = (projectKinds as readonly string[]).includes(String(parsed.templateKind ?? ''))
      ? (parsed.templateKind as ProjectKind)
      : 'general';
    const files = parsed.files.filter(
      (row): row is KnRuleManifest['files'][number] =>
        Boolean(row) &&
        typeof row.path === 'string' &&
        typeof row.sha256 === 'string' &&
        (row.owner === 'common' || row.owner === 'project'),
    );
    const removed = Array.isArray(parsed.removed)
      ? parsed.removed.filter((item): item is string => typeof item === 'string')
      : [];
    return {
      version: parsed.version,
      templateKind: validKind,
      commonRevision: String(parsed.commonRevision ?? ''),
      projectRevision: String(parsed.projectRevision ?? ''),
      files,
      removed,
    };
  } catch {
    return null;
  }
}

/** Formats deterministic JSON for `rules/.kn-manifest.json`. */
export function buildKnManifestContent(
  merged: Pick<MergedRulesPayload, 'version' | 'kind' | 'commonRevision' | 'projectRevision' | 'files'>,
  removed: string[],
  sha256: (content: string) => string,
): string {
  const manifest: KnRuleManifest = {
    version: merged.version,
    templateKind: merged.kind,
    commonRevision: merged.commonRevision,
    projectRevision: merged.projectRevision,
    files: merged.files
      .map(file => ({
        path: file.path,
        owner: file.owner,
        sha256:
          file.path === COMMON_ENTRY_PATH
            ? sha256(normalizeLineEndings(file.content).trim())
            : file.sha256 || sha256(normalizeLineEndings(file.content)),
      }))
      .sort((a, b) => a.path.localeCompare(b.path)),
    removed: [...new Set(removed)].sort(),
  };
  return `${JSON.stringify(manifest, null, 2)}\n`;
}

export type LocalRulesPlan = {
  state: Exclude<LocalRulesState, 'no-local-path'>;
  localVersion: string | null;
  agentsBlockVersion: string | null;
  claudeHasImport: boolean;
  manifest: KnRuleManifest | null;
  removed: string[];
  changes: RuleFileChange[];
  conflictCount: number;
  pendingCount: number;
  localAheadCount: number;
  upToDate: boolean;
};

/**
 * Pure deterministic diff & conflict engine shared by server read-only inspection and `kn rules status|diff|apply`.
 */
export function computeLocalRulesPlan(input: {
  merged: MergedRulesPayload;
  readText: (relPath: string) => string | null;
  sha256: (content: string) => string;
}): LocalRulesPlan {
  const { merged, readText, sha256 } = input;
  const rawManifest = readText(KN_MANIFEST_PATH);
  const prevManifest = rawManifest !== null ? parseKnManifest(rawManifest) : null;
  const trackedMap = new Map(prevManifest?.files.map(item => [item.path, item]) ?? []);
  const desiredMap = new Map(merged.files.map(item => [item.path, item]));
  const removed = [...new Set([...(prevManifest?.removed ?? []), ...trackedMap.keys()])]
    .filter(path => !desiredMap.has(path))
    .sort();

  const changes: RuleFileChange[] = [];

  // 1. AGENTS.md (managed block preserves user-authored text outside markers)
  const existingAgentsRaw = readText(COMMON_ENTRY_PATH);
  const existingAgents = existingAgentsRaw !== null ? normalizeLineEndings(existingAgentsRaw) : null;
  const agentsBlockVersion = existingAgents !== null ? extractAgentsBlockVersion(existingAgents) : null;
  const nextAgents = buildManagedAgentsContent(existingAgents ?? '', merged);
  const trackedAgents = trackedMap.get(COMMON_ENTRY_PATH);
  const currentAgentsBody = existingAgents !== null ? extractAgentsBlockBody(existingAgents) : null;
  const desiredAgentsBodyHash = sha256(normalizeLineEndings(merged.agentsBlock).trim());

  if (existingAgents === null) {
    changes.push({
      path: COMMON_ENTRY_PATH,
      owner: 'common',
      action: 'add',
      conflict: Boolean(trackedAgents),
      ...(trackedAgents ? { reason: '本機已刪除此受管檔案' } : {}),
      before: null,
      after: nextAgents,
    });
  } else if (existingAgents === nextAgents) {
    changes.push({
      path: COMMON_ENTRY_PATH,
      owner: 'common',
      action: 'unchanged',
      conflict: false,
      before: existingAgents,
      after: nextAgents,
    });
  } else {
    const bodyEditedLocally =
      Boolean(trackedAgents) &&
      currentAgentsBody !== null &&
      sha256(currentAgentsBody) !== trackedAgents?.sha256 &&
      sha256(currentAgentsBody) !== desiredAgentsBodyHash;
    changes.push({
      path: COMMON_ENTRY_PATH,
      owner: 'common',
      action: 'update',
      conflict: bodyEditedLocally,
      ...(bodyEditedLocally ? { reason: '本機已修改 AGENTS.md 受控區塊內容' } : {}),
      before: existingAgents,
      after: nextAgents,
    });
  }

  // 2. CLAUDE.md (non-destructive `@AGENTS.md` import)
  const existingClaudeRaw = readText(CLAUDE_ENTRY_PATH);
  const existingClaude = existingClaudeRaw !== null ? normalizeLineEndings(existingClaudeRaw) : null;
  const claudeHasImport = existingClaude !== null && hasClaudeAgentsImport(existingClaude);
  const nextClaude = buildClaudeContent(existingClaude ?? '');
  changes.push({
    path: CLAUDE_ENTRY_PATH,
    owner: 'meta',
    action: existingClaude === null ? 'add' : existingClaude === nextClaude ? 'unchanged' : 'update',
    conflict: false,
    before: existingClaude,
    after: nextClaude,
  });

  const resolveProjectBaseContent = (path: string, baseHash: string | null): string | null | undefined => {
    if (baseHash === null) return null;
    const snap = merged.projectSync?.baseSnapshots[path];
    if (snap && snap.baseHash === baseHash) return snap.baseContent;
    return undefined;
  };

  // 3. All other desired rule & skill files
  for (const file of merged.files) {
    if (file.path === COMMON_ENTRY_PATH) continue;
    const rawBefore = readText(file.path);
    const before = rawBefore !== null ? normalizeLineEndings(rawBefore) : null;
    const after = normalizeLineEndings(file.content);
    const tracked = trackedMap.get(file.path);
    const beforeHash = before !== null ? sha256(before) : null;
    const afterHash = sha256(after);

    if (file.owner === 'project') {
      const trackedHash = tracked?.sha256 ?? null;
      const syncMeta = merged.projectSync?.syncedFiles[file.path];
      const baseHash = resolveEffectiveBaseHash(trackedHash, syncMeta);

      if (before === null) {
        if (!tracked) {
          changes.push({
            path: file.path,
            owner: file.owner,
            action: 'add',
            conflict: false,
            before: null,
            after,
          });
          continue;
        }
        const relation = classifyProjectRuleThreeWay({ repoHash: null, knHash: afterHash, trackedHash, syncMeta });
        if (relation === 'repo-only') {
          changes.push({
            path: file.path,
            owner: file.owner,
            action: 'keep-local',
            conflict: false,
            protectedFromForce: true,
            reason: '本機已刪除此專案規範檔（KN 未修改）；提交至整合分支後會自動同步，apply 不會覆蓋',
            before: null,
            after,
          });
        } else if (relation === 'both-changed') {
          const baseContent = resolveProjectBaseContent(file.path, baseHash);
          const knChange = summarizeRuleSideChange(baseContent, after);
          const repoChange = '刪除檔案';
          changes.push({
            path: file.path,
            owner: file.owner,
            action: 'add',
            conflict: true,
            protectedFromForce: true,
            knChange,
            repoChange,
            reason: buildTwoWayConflictReason(knChange, repoChange),
            before: null,
            after,
          });
        } else {
          changes.push({
            path: file.path,
            owner: file.owner,
            action: 'add',
            conflict: false,
            before: null,
            after,
          });
        }
        continue;
      }

      if (beforeHash === afterHash) {
        changes.push({
          path: file.path,
          owner: file.owner,
          action: 'unchanged',
          conflict: false,
          before,
          after,
        });
        continue;
      }

      // If this checkout still matches its own manifest hash, it has zero local edits (e.g. an older worktree
      // or main after a web edit) so the server version can be applied cleanly.
      if (trackedHash !== null && beforeHash === trackedHash) {
        changes.push({
          path: file.path,
          owner: file.owner,
          action: 'update',
          conflict: false,
          before,
          after,
        });
        continue;
      }

      const relation = classifyProjectRuleThreeWay({ repoHash: beforeHash, knHash: afterHash, trackedHash, syncMeta });
      if (relation === 'kn-only') {
        changes.push({
          path: file.path,
          owner: file.owner,
          action: 'update',
          conflict: false,
          before,
          after,
        });
      } else if (relation === 'repo-only') {
        changes.push({
          path: file.path,
          owner: file.owner,
          action: 'keep-local',
          conflict: false,
          protectedFromForce: true,
          reason: '倉庫專案規範較新（KN 未修改）；提交至整合分支後會自動匯入，apply 不會覆蓋',
          before,
          after,
        });
      } else {
        const unmanagedBoth = !tracked && !syncMeta;
        const baseContent = unmanagedBoth ? null : resolveProjectBaseContent(file.path, baseHash);
        const knChange = summarizeRuleSideChange(baseContent, after);
        const repoChange = summarizeRuleSideChange(baseContent, before);
        changes.push({
          path: file.path,
          owner: file.owner,
          action: unmanagedBoth ? 'adopt' : 'update',
          conflict: true,
          protectedFromForce: true,
          knChange,
          repoChange,
          reason: buildTwoWayConflictReason(knChange, repoChange),
          before,
          after,
        });
      }
      continue;
    }

    if (before === null) {
      changes.push({
        path: file.path,
        owner: file.owner,
        action: 'add',
        conflict: Boolean(tracked),
        ...(tracked ? { reason: '本機已刪除此受管檔案' } : {}),
        before: null,
        after,
      });
      continue;
    }

    if (beforeHash === afterHash) {
      changes.push({
        path: file.path,
        owner: file.owner,
        action: 'unchanged',
        conflict: false,
        before,
        after,
      });
      continue;
    }

    if (!tracked) {
      changes.push({
        path: file.path,
        owner: file.owner,
        action: 'adopt',
        conflict: true,
        reason: '本機已存在未納管檔案且內容與規範不同',
        before,
        after,
      });
      continue;
    }

    const locallyModified = beforeHash !== tracked.sha256;
    changes.push({
      path: file.path,
      owner: file.owner,
      action: 'update',
      conflict: locallyModified,
      ...(locallyModified ? { reason: '本機已修改此受管檔案' } : {}),
      before,
      after,
    });
  }

  // 4. Previously managed files removed from server rule set
  for (const [path, tracked] of trackedMap) {
    if (path === COMMON_ENTRY_PATH || desiredMap.has(path)) continue;
    const rawBefore = readText(path);
    if (rawBefore === null) continue;
    const before = normalizeLineEndings(rawBefore);
    const beforeHash = sha256(before);

    if (tracked.owner === 'project') {
      const syncMeta = merged.projectSync?.syncedFiles[path];
      const baseHash = resolveEffectiveBaseHash(tracked.sha256, syncMeta);
      const localUnchanged =
        beforeHash === tracked.sha256 ||
        (syncMeta !== undefined && syncMeta.manifestHash === tracked.sha256 && beforeHash === syncMeta.syncedHash);
      if (localUnchanged) {
        changes.push({
          path,
          owner: tracked.owner,
          action: 'delete',
          conflict: false,
          before,
          after: null,
        });
      } else if (baseHash === null) {
        changes.push({
          path,
          owner: tracked.owner,
          action: 'keep-local',
          conflict: false,
          protectedFromForce: true,
          reason: '倉庫新增了此專案規範檔（KN 已無此檔）；提交至整合分支後會自動匯入，apply 不會覆蓋',
          before,
          after: null,
        });
      } else {
        const baseContent = resolveProjectBaseContent(path, baseHash);
        const knChange = '刪除檔案';
        const repoChange = summarizeRuleSideChange(baseContent, before);
        changes.push({
          path,
          owner: tracked.owner,
          action: 'delete',
          conflict: true,
          protectedFromForce: true,
          knChange,
          repoChange,
          reason: buildTwoWayConflictReason(knChange, repoChange),
          before,
          after: null,
        });
      }
      continue;
    }

    const locallyEdited = beforeHash !== tracked.sha256;
    changes.push({
      path,
      owner: tracked.owner,
      action: 'delete',
      conflict: locallyEdited,
      ...(locallyEdited ? { reason: '伺服器已移除此檔案，但本機有未同步修改' } : {}),
      before,
      after: null,
    });
  }

  // 5. Local manifest file (`rules/.kn-manifest.json`)
  const nextManifestText = buildKnManifestContent(merged, removed, sha256);
  const existingManifest = rawManifest !== null ? normalizeLineEndings(rawManifest) : null;
  changes.push({
    path: KN_MANIFEST_PATH,
    owner: 'meta',
    action: existingManifest === null ? 'add' : existingManifest === nextManifestText ? 'unchanged' : 'update',
    conflict: false,
    before: existingManifest,
    after: nextManifestText,
  });

  changes.sort((a, b) => a.path.localeCompare(b.path));

  const conflictCount = changes.filter(c => c.conflict).length;
  const localAheadCount = changes.filter(c => c.action === 'keep-local').length;
  const pendingCount = changes.filter(c => c.action !== 'unchanged' && c.action !== 'keep-local').length;
  const upToDate = pendingCount === 0 && claudeHasImport && agentsBlockVersion === merged.version;

  let state: Exclude<LocalRulesState, 'no-local-path'>;
  if (upToDate) {
    state = 'current';
  } else if (!prevManifest && !agentsBlockVersion) {
    state = 'unmanaged';
  } else if (conflictCount > 0) {
    state = prevManifest?.version === merged.version ? 'modified' : 'conflict';
  } else {
    state = 'outdated';
  }

  return {
    state,
    localVersion: prevManifest?.version ?? agentsBlockVersion,
    agentsBlockVersion,
    claudeHasImport,
    manifest: prevManifest,
    removed,
    changes,
    conflictCount,
    pendingCount,
    localAheadCount,
    upToDate,
  };
}
