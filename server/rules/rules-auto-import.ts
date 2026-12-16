/**
 * @file Automatic read-only project-rules importer tracking each active project's integration branch (`main`).
 * Strictly honors KN Principles 2 & 3: reads ONLY committed Git objects via `--no-optional-locks` (`git show`),
 * ignores dirty working trees and task branches/worktrees, never writes to project repositories, and performs
 * three-way comparison against the last applied manifest & sync baseline so web edits are never overwritten.
 */
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { posix } from 'node:path';
import type { RulesConflictDetail } from '../../shared/domain/rules.ts';
import { KN_MANIFEST_PATH, MAX_RULES_FILES_PER_SET, PROJECT_ENTRY_PATH } from '../../shared/domain/rules.ts';
import {
  buildTwoWayConflictReason,
  classifyProjectRuleThreeWay,
  resolveEffectiveBaseHash,
  summarizeRuleSideChange,
} from '../../shared/rules-diff.ts';
import {
  allowedRulePath,
  isForbiddenCustomAgentPath,
  isSkillPath,
  isSkillReferencePath,
  normalizeLineEndings,
  parseKnManifest,
  skillEntryPathOf,
  validateSkillFrontmatter,
} from '../../shared/rules-utils.ts';
import { nowIso } from '../../shared/time.ts';
import type { Repositories } from '../db/index.ts';
import type { AuditService } from '../domain/audit-service.ts';
import { gitReadOnlyBufferSafe, gitReadOnlySafe, readLocalBranchHeadFast } from '../infra/git-readonly.ts';
import { log } from '../infra/log.ts';
import type { RulesService } from './rules-service.ts';
import { loadProjectRulesSyncState, recordFileSynced, saveProjectRulesSyncState } from './rules-sync-state.ts';

const DEFAULT_POLL_INTERVAL_MS = 5_000;
const projectScope = (projectId: string) => `project:${projectId}`;
const seededKey = (scope: string) => `rules:seeded:${scope}`;

function sha256Hex(content: string): string {
  return createHash('sha256').update(normalizeLineEndings(content), 'utf8').digest('hex');
}

function hasPathCollision(paths: string[]): boolean {
  const lowerSet = new Set(paths.map(p => p.toLowerCase()));
  if (lowerSet.size !== paths.length) return true;
  for (const lower of lowerSet) {
    for (let dir = posix.dirname(lower); dir !== '.'; dir = posix.dirname(dir)) {
      if (lowerSet.has(dir)) return true;
    }
  }
  return false;
}

async function readCommittedText(repoRoot: string, commitSha: string, relPath: string): Promise<string | null> {
  const buf = await gitReadOnlyBufferSafe(repoRoot, ['show', `${commitSha}:${relPath}`]);
  if (!buf) return null;
  if (buf.includes(0)) return null;
  return normalizeLineEndings(buf.toString('utf8'));
}

/** Whether `path` is a common skill's `SKILL.md` or one of its reference files (never a project file). */
function belongsToCommonSkill(path: string, commonSkillsLower: Set<string>): boolean {
  const entry = skillEntryPathOf(path);
  return entry !== null && commonSkillsLower.has(entry.toLowerCase());
}

function sameConflictList(a: RulesConflictDetail[] | undefined, b: RulesConflictDetail[]): boolean {
  if (!a || a.length !== b.length) return false;
  return a.every(
    (item, idx) =>
      item.path === b[idx]?.path && item.knChange === b[idx]?.knChange && item.repoChange === b[idx]?.repoChange,
  );
}

/** Result of evaluating one project's integration branch for project-rule updates. */
export type AutoImportRunResult =
  | { status: 'skipped' }
  | { status: 'noop' }
  | { status: 'imported'; commit: string; files: string[] }
  | { status: 'conflict'; commit: string; conflicts: RulesConflictDetail[] };

/** Polls and on-demand syncs committed project rules from each active project's integration branch. */
export class RulesAutoImportService {
  private readonly repos: Repositories;
  private readonly rules: RulesService;
  private readonly audit: AuditService;
  private readonly intervalMs: number;
  private readonly inFlight = new Map<string, Promise<AutoImportRunResult>>();
  private timer: ReturnType<typeof setInterval> | null = null;
  private initialSweepTimer: ReturnType<typeof setTimeout> | null = null;
  private stopped = false;

  constructor(deps: { repos: Repositories; rules: RulesService; audit: AuditService; intervalMs?: number }) {
    this.repos = deps.repos;
    this.rules = deps.rules;
    this.audit = deps.audit;
    this.intervalMs = Math.max(50, deps.intervalMs ?? DEFAULT_POLL_INTERVAL_MS);
  }

  /** Starts lightweight periodic checking across all active projects with `localPath`. */
  start(): void {
    if (this.timer || this.stopped) return;
    this.timer = setInterval(() => {
      void this.syncAllActiveProjects();
    }, this.intervalMs);
    this.timer.unref();

    // Non-blocking startup catch-up so existing commits on main are recognized right away.
    this.initialSweepTimer = setTimeout(
      () => {
        this.initialSweepTimer = null;
        void this.syncAllActiveProjects();
      },
      Math.min(200, this.intervalMs),
    );
    this.initialSweepTimer.unref();
  }

  /** Stops the background scheduler and awaits any in-flight read-only sync before database close. */
  async stop(): Promise<void> {
    this.stopped = true;
    if (this.initialSweepTimer) {
      clearTimeout(this.initialSweepTimer);
      this.initialSweepTimer = null;
    }
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    const pending = [...this.inFlight.values()];
    if (pending.length > 0) {
      await Promise.allSettled(pending);
    }
  }

  /** Evaluates every active project with a registered `localPath`. */
  async syncAllActiveProjects(): Promise<void> {
    if (this.stopped) return;
    let projects: { id: string; lifecycle: string; localPath: string }[];
    try {
      projects = this.repos.nodes.listProjects();
    } catch {
      return;
    }
    for (const project of projects) {
      if (this.stopped) return;
      if (project.lifecycle !== 'active' || !project.localPath.trim()) continue;
      try {
        await this.syncProject(project.id);
      } catch (error) {
        log.debug('rules-auto-import.sweep', 'failed to inspect integration branch', {
          projectId: project.id,
          error,
        });
      }
    }
  }

  /**
   * Single-flight read-only check of one project's integration branch (`refs/heads/<integrationBranch>`).
   * Fast-paths via direct ref file read when the branch has not advanced.
   */
  syncProject(projectId: string): Promise<AutoImportRunResult> {
    if (this.stopped) return Promise.resolve({ status: 'skipped' });
    const existing = this.inFlight.get(projectId);
    if (existing) return existing;
    const task = this.runSyncProject(projectId).finally(() => {
      this.inFlight.delete(projectId);
    });
    this.inFlight.set(projectId, task);
    return task;
  }

  private async runSyncProject(projectId: string): Promise<AutoImportRunResult> {
    if (this.stopped) return { status: 'skipped' };
    const project = this.repos.nodes.findProject(projectId);
    if (project?.lifecycle !== 'active') return { status: 'skipped' };
    const localPath = project.localPath.trim();
    if (!localPath || !existsSync(localPath)) return { status: 'skipped' };

    const headSha = await readLocalBranchHeadFast(localPath, project.integrationBranch);
    if (!headSha || this.stopped) return { status: 'skipped' };

    const syncState = loadProjectRulesSyncState(this.repos, projectId);
    const currentDraft = this.rules.getProjectDraft(projectId);
    if (
      syncState.lastCheckedCommit === headSha &&
      (!syncState.lastConflict || syncState.lastCheckedProjectRevision === currentDraft.revision)
    ) {
      return { status: 'noop' };
    }

    // Fast path when integration branch moved without touching any rules/skills/manifest files.
    const prevSha = syncState.lastCheckedCommit;
    if (prevSha && prevSha !== headSha && !syncState.lastConflict) {
      const diffNames = await gitReadOnlySafe(localPath, [
        '-c',
        'core.quotePath=false',
        'diff',
        '--name-only',
        prevSha,
        headSha,
        '--',
        'rules/project',
        '.agents/skills',
        KN_MANIFEST_PATH,
      ]);
      if (diffNames !== null && diffNames.trim() === '') {
        if (!this.stopped) {
          this.repos.db.transaction(() => {
            const latest = loadProjectRulesSyncState(this.repos, projectId);
            latest.lastCheckedCommit = headSha;
            latest.lastCheckedProjectRevision = currentDraft.revision;
            saveProjectRulesSyncState(this.repos, projectId, latest);
          });
        }
        return { status: 'noop' };
      }
    }

    // Read commit metadata, committed manifest, and committed `rules/project/**` paths strictly from Git objects.
    const metaRaw = await gitReadOnlySafe(localPath, ['show', '-s', '--format=%H%x1f%h%x1f%s', headSha]);
    if (!metaRaw || this.stopped) return { status: 'skipped' };
    const [fullSha = headSha, shortSha = headSha.slice(0, 7), subject = ''] = metaRaw.trim().split('\x1f');

    const manifestRaw = await readCommittedText(localPath, fullSha, KN_MANIFEST_PATH);
    const manifest = manifestRaw ? parseKnManifest(manifestRaw) : null;
    const manifestMap = new Map(manifest?.files.map(entry => [entry.path, entry]) ?? []);

    const lsTreeRaw = await gitReadOnlySafe(localPath, [
      '-c',
      'core.quotePath=false',
      'ls-tree',
      '-r',
      '--name-only',
      fullSha,
      '--',
      'rules/project',
    ]);
    const committedProjectPaths = (lsTreeRaw ?? '')
      .split(/\r?\n/)
      .map(line => line.trim())
      .filter(p => p.length > 0 && allowedRulePath(p, 'project') && !isForbiddenCustomAgentPath(p));

    const commonDraft = this.rules.getCommonDraft(project.kind);
    const commonSkillsLower = new Set(
      commonDraft.files.filter(f => isSkillPath(f.path)).map(f => f.path.toLowerCase()),
    );

    const candidateSet = new Set<string>();
    for (const p of committedProjectPaths) candidateSet.add(p);
    for (const entry of manifest?.files ?? []) {
      if (
        entry.owner === 'project' &&
        allowedRulePath(entry.path, 'project') &&
        !isForbiddenCustomAgentPath(entry.path)
      ) {
        if (!belongsToCommonSkill(entry.path, commonSkillsLower)) {
          candidateSet.add(entry.path);
        }
      }
    }
    for (const file of currentDraft.files) {
      if (!belongsToCommonSkill(file.path, commonSkillsLower)) {
        candidateSet.add(file.path);
      }
    }

    // Reference files follow their skill: committed `references/*.md` of the project skills collected above are
    // candidates too, including new ones the manifest does not list yet.
    const projectSkillsLower = new Set([...candidateSet].filter(isSkillPath).map(p => p.toLowerCase()));
    if (projectSkillsLower.size > 0) {
      const skillTreeRaw = await gitReadOnlySafe(localPath, [
        '-c',
        'core.quotePath=false',
        'ls-tree',
        '-r',
        '--name-only',
        fullSha,
        '--',
        '.agents/skills',
      ]);
      for (const line of (skillTreeRaw ?? '').split(/\r?\n/)) {
        const p = line.trim();
        if (!isSkillReferencePath(p) || isForbiddenCustomAgentPath(p)) continue;
        if (projectSkillsLower.has((skillEntryPathOf(p) ?? '').toLowerCase())) candidateSet.add(p);
      }
    }

    const committedContents = new Map<string, string | null>();
    const prevCommittedContents = new Map<string, string | null>();
    const invalidSkillsLower = new Set<string>();
    for (const p of [...candidateSet].sort()) {
      if (this.stopped) return { status: 'skipped' };
      const text = await readCommittedText(localPath, fullSha, p);
      if (text !== null && isSkillPath(p) && validateSkillFrontmatter(p, text) !== null) {
        // Ignore project skill with invalid frontmatter rather than corrupting KN storage.
        invalidSkillsLower.add(p.toLowerCase());
        continue;
      }
      committedContents.set(p, text);
      if (prevSha && prevSha !== fullSha) {
        prevCommittedContents.set(p, await readCommittedText(localPath, prevSha, p));
      }
    }
    // A skill ignored for invalid frontmatter takes its reference files with it.
    for (const p of [...committedContents.keys()]) {
      if (isSkillReferencePath(p) && invalidSkillsLower.has((skillEntryPathOf(p) ?? '').toLowerCase())) {
        committedContents.delete(p);
        prevCommittedContents.delete(p);
      }
    }

    if (this.stopped) return { status: 'skipped' };

    return this.repos.db.transaction((): AutoImportRunResult => {
      const latestProject = this.repos.nodes.findProject(projectId);
      if (latestProject?.lifecycle !== 'active') return { status: 'skipped' };

      const latestDraft = this.rules.getProjectDraft(projectId);
      const latestCommon = this.rules.getCommonDraft(latestProject.kind);
      const latestCommonSkills = new Set(
        latestCommon.files.filter(f => isSkillPath(f.path)).map(f => f.path.toLowerCase()),
      );
      const latestSync = loadProjectRulesSyncState(this.repos, projectId);
      const hadConflictBefore = latestSync.lastConflict !== null;

      const knMap = new Map(latestDraft.files.map(f => [f.path, normalizeLineEndings(f.content)]));
      const allPaths = [...new Set([...committedContents.keys(), ...knMap.keys()])].sort();

      const toApply: { path: string; content: string | null; repoHash: string | null; trackedHash: string | null }[] =
        [];
      const equalPaths: { path: string; hash: string | null; trackedHash: string | null }[] = [];
      const conflicts: RulesConflictDetail[] = [];

      for (const p of allPaths) {
        if (!committedContents.has(p)) continue;
        if (belongsToCommonSkill(p, latestCommonSkills)) continue;

        const repoContent = committedContents.get(p) ?? null;
        const repoHash = repoContent !== null ? sha256Hex(repoContent) : null;
        const knContent = knMap.get(p) ?? null;
        const knHash = knContent !== null ? sha256Hex(knContent) : null;
        const trackedHash = manifestMap.get(p)?.sha256 ?? null;
        const syncMeta = latestSync.syncedFiles[p];

        const relation = classifyProjectRuleThreeWay({ repoHash, knHash, trackedHash, syncMeta });
        if (relation === 'equal') {
          equalPaths.push({ path: p, hash: repoHash, trackedHash });
          continue;
        }
        if (relation === 'kn-only') {
          continue;
        }
        if (relation === 'repo-only') {
          if (repoContent === null && p === PROJECT_ENTRY_PATH) {
            // Fixed entry file `rules/project/README.md` cannot be removed from KN.
            continue;
          }
          toApply.push({ path: p, content: repoContent, repoHash, trackedHash });
          continue;
        }

        // Three-way conflict: both KN web UI and the integration branch modified this file.
        const baseHash = resolveEffectiveBaseHash(trackedHash, syncMeta);
        let baseContent: string | null | undefined;
        if (baseHash === null) {
          baseContent = null;
        } else if (latestSync.webEditBases[p]?.baseHash === baseHash) {
          baseContent = latestSync.webEditBases[p].baseContent;
        } else {
          const prevText = prevCommittedContents.get(p);
          if (prevText !== undefined && (prevText === null ? null : sha256Hex(prevText)) === baseHash) {
            baseContent = prevText;
          }
        }
        const knChange = summarizeRuleSideChange(baseContent, knContent);
        const repoChange = summarizeRuleSideChange(baseContent, repoContent);
        conflicts.push({
          path: p,
          knChange,
          repoChange,
          reason: buildTwoWayConflictReason(knChange, repoChange),
        });
      }

      const now = nowIso();
      if (conflicts.length > 0) {
        const isSameConflict =
          latestSync.lastConflict?.commit === fullSha && sameConflictList(latestSync.lastConflict.files, conflicts);
        latestSync.lastConflict = {
          commit: fullSha,
          shortSha,
          subject,
          detectedAt: isSameConflict ? (latestSync.lastConflict?.detectedAt ?? now) : now,
          files: conflicts,
        };
        latestSync.lastCheckedCommit = fullSha;
        latestSync.lastCheckedProjectRevision = latestDraft.revision;
        saveProjectRulesSyncState(this.repos, projectId, latestSync);
        if (!isSameConflict) {
          const pathsText = conflicts.map(c => c.path).join('、');
          this.audit.recordAuto({
            action: 'rules.project.auto-import-conflict',
            entityType: 'rules',
            entityId: projectId,
            projectId,
            summary: `自動匯入略過 ${latestProject.integrationBranch} 提交 ${shortSha}：${conflicts.length} 個專案規範檔兩邊皆有改動（${pathsText}）`,
          });
          this.repos.bus.queuePatch({ kind: 'rules', projectId });
        }
        return { status: 'conflict', commit: fullSha, conflicts };
      }

      // No conflicts: validate resulting file set and apply repo-only changes atomically.
      if (toApply.length > 0) {
        const nextMap = new Map(knMap);
        for (const item of toApply) {
          if (item.content === null) nextMap.delete(item.path);
          else nextMap.set(item.path, item.content);
        }
        const nextPaths = [...nextMap.keys()];
        if (nextPaths.length > MAX_RULES_FILES_PER_SET || hasPathCollision(nextPaths)) {
          log.warn('rules-auto-import.validate', 'skipping auto-import due to path limit or collision', {
            projectId,
            commit: fullSha,
          });
          latestSync.lastCheckedCommit = fullSha;
          latestSync.lastCheckedProjectRevision = latestDraft.revision;
          saveProjectRulesSyncState(this.repos, projectId, latestSync);
          return { status: 'noop' };
        }

        const scope = projectScope(projectId);
        for (const item of toApply) {
          if (item.content === null) {
            this.repos.meta.deleteRuleFile(scope, item.path);
          } else {
            this.repos.meta.upsertRuleFile(scope, { path: item.path, content: item.content }, now);
          }
          recordFileSynced(latestSync, item.path, item.trackedHash, item.repoHash);
        }
        this.repos.meta.setSetting(seededKey(scope), '1');
      }

      for (const item of equalPaths) {
        recordFileSynced(latestSync, item.path, item.trackedHash, item.hash);
      }

      latestSync.lastConflict = null;
      const nextDraftRevision = this.rules.getProjectDraft(projectId).revision;
      latestSync.lastCheckedCommit = fullSha;
      latestSync.lastCheckedProjectRevision = nextDraftRevision;

      if (toApply.length > 0) {
        const importedPaths = toApply.map(item => item.path);
        latestSync.lastAutoImport = {
          commit: fullSha,
          shortSha,
          subject,
          importedAt: now,
          files: importedPaths,
        };
        saveProjectRulesSyncState(this.repos, projectId, latestSync);
        this.audit.recordAuto({
          action: 'rules.project.auto-import',
          entityType: 'rules',
          entityId: projectId,
          projectId,
          summary: `自動匯入 ${latestProject.integrationBranch} 提交 ${shortSha} 的 ${importedPaths.length} 個專案規範檔（${importedPaths.join('、')}）`,
        });
        this.repos.bus.queuePatch({ kind: 'rules', projectId });
        log.info('rules-auto-import.imported', 'auto-imported project rules from integration branch', {
          projectId,
          branch: latestProject.integrationBranch,
          commit: shortSha,
          files: importedPaths,
        });
        return { status: 'imported', commit: fullSha, files: importedPaths };
      }

      saveProjectRulesSyncState(this.repos, projectId, latestSync);
      if (hadConflictBefore) {
        this.repos.bus.queuePatch({ kind: 'rules', projectId });
      }
      return { status: 'noop' };
    });
  }
}
