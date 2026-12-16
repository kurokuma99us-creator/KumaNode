/**
 * @file Multi-file project rule storage, template management, validation, merging and read-only checkout inspection.
 * All editable rules live in KN's single-server SQLite database (`rule_files`); built-in templates in
 * `server/rules/templates/<kind>/` are never mutated, and the server NEVER writes into project repositories.
 */
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { posix } from 'node:path';
import type { ProjectKind } from '../../shared/domain/node.ts';
import { projectKindDescriptions, projectKindNames, projectKinds } from '../../shared/domain/node.ts';
import type {
  CommonRulesResponse,
  MergedRuleFile,
  MergedRulesPayload,
  ProjectRulesInspection,
  ProjectRulesResponse,
  RuleDraft,
  RuleFile,
  RuleTemplateSummary,
} from '../../shared/domain/rules.ts';
import {
  COMMON_ENTRY_PATH,
  KN_MANIFEST_PATH,
  MAX_RULES_FILES_PER_SET,
  PROJECT_ENTRY_PATH,
  WORKFLOW_SKILL_PATH,
} from '../../shared/domain/rules.ts';
import {
  allowedRulePath,
  isForbiddenCustomAgentPath,
  isSkillPath,
  isSkillReferencePath,
  normalizeLineEndings,
  parseKnManifest,
  skillEntryPathOf,
  validateMarkdownLinks,
  validateSkillFrontmatter,
} from '../../shared/rules-utils.ts';
import { nowIso } from '../../shared/time.ts';
import { AppError } from '../core/errors.ts';
import type { Repositories } from '../db/index.ts';
import { inspectLocalCheckout, safeReadFileUnderRoot, scanRepoProjectRules } from './rules-inspect.ts';
import {
  loadProjectRulesSyncState,
  recordFileSynced,
  saveProjectRulesSyncState,
  toPublicProjectRulesSync,
  trackWebEditBase,
} from './rules-sync-state.ts';
import { buildStarterProjectReadme, loadBuiltinTemplateFiles } from './templates.ts';

const commonScope = (kind: ProjectKind) => `common:${kind}`;
const projectScope = (projectId: string) => `project:${projectId}`;
const seededKey = (scope: string) => `rules:seeded:${scope}`;

function sha256Hex(content: string): string {
  return createHash('sha256').update(normalizeLineEndings(content), 'utf8').digest('hex');
}

function buildDraft(id: string, files: RuleFile[]): RuleDraft {
  const sorted = [...files]
    .map(file => ({ path: file.path, content: normalizeLineEndings(file.content) }))
    .sort((a, b) => a.path.localeCompare(b.path));
  const revision = createHash('sha256').update(JSON.stringify(sorted), 'utf8').digest('hex');
  return { id, revision, files: sorted };
}

function assertNoPathPrefixCollision(paths: string[]): void {
  const lowerSet = new Set(paths.map(p => p.toLowerCase()));
  if (lowerSet.size !== paths.length) {
    throw new AppError(409, '規範包含重複或大小寫衝突的路徑');
  }
  for (const lower of lowerSet) {
    for (let dir = posix.dirname(lower); dir !== '.'; dir = posix.dirname(dir)) {
      if (lowerSet.has(dir)) {
        throw new AppError(409, `規範檔案與資料夾同名：${dir}`);
      }
    }
  }
}

/** Manages per-kind common rule templates, per-project multi-file rule drafts, link validation and read-only inspect. */
export class RulesService {
  private readonly repos: Repositories;
  private readonly templatesRoot?: string;

  constructor(repos: Repositories, options?: { templatesRoot?: string }) {
    this.repos = repos;
    this.templatesRoot = options?.templatesRoot;
  }

  private getBuiltinFiles(kind: ProjectKind): RuleFile[] {
    return loadBuiltinTemplateFiles(kind, this.templatesRoot);
  }

  private ensureCommonSeeded(kind: ProjectKind): RuleFile[] {
    const scope = commonScope(kind);
    const existing = this.repos.meta.listRuleFiles(scope);
    if (existing.length > 0 || this.repos.meta.getSetting(seededKey(scope)) === '1') {
      return existing;
    }
    const builtins = this.getBuiltinFiles(kind);
    const now = nowIso();
    this.repos.db.transaction(() => {
      if (this.repos.meta.listRuleFiles(scope).length === 0) {
        this.repos.meta.replaceRuleFiles(scope, builtins, now);
        this.repos.meta.setSetting(seededKey(scope), '1');
      }
    });
    return this.repos.meta.listRuleFiles(scope);
  }

  private ensureProjectSeeded(projectId: string): RuleFile[] {
    const project = this.repos.nodes.getProject(projectId);
    const scope = projectScope(projectId);
    const existing = this.repos.meta.listRuleFiles(scope);
    if (existing.length > 0 && existing.some(f => f.path === PROJECT_ENTRY_PATH)) {
      return existing;
    }
    const alreadySeeded = this.repos.meta.getSetting(seededKey(scope)) === '1';
    const rootNode = this.repos.nodes.getRootNode(projectId);
    const now = nowIso();
    this.repos.db.transaction(() => {
      let current = this.repos.meta.listRuleFiles(scope);
      if (current.length === 0 && !alreadySeeded && project.localPath && existsSync(project.localPath)) {
        const scanned = scanRepoProjectRules(project.localPath);
        if (scanned.length > 0) {
          this.repos.meta.replaceRuleFiles(scope, scanned, now);
          current = scanned;
          const rawManifest = safeReadFileUnderRoot(project.localPath, KN_MANIFEST_PATH);
          const manifest = rawManifest ? parseKnManifest(rawManifest) : null;
          const manifestMap = new Map(manifest?.files.map(item => [item.path, item.sha256]) ?? []);
          const syncState = loadProjectRulesSyncState(this.repos, projectId);
          for (const file of scanned) {
            recordFileSynced(syncState, file.path, manifestMap.get(file.path) ?? null, sha256Hex(file.content));
          }
          saveProjectRulesSyncState(this.repos, projectId, syncState);
        }
      }
      if (!current.some(f => f.path === PROJECT_ENTRY_PATH)) {
        this.repos.meta.upsertRuleFile(
          scope,
          { path: PROJECT_ENTRY_PATH, content: buildStarterProjectReadme(rootNode.title, project.kind) },
          now,
        );
      }
      this.repos.meta.setSetting(seededKey(scope), '1');
    });
    return this.repos.meta.listRuleFiles(scope);
  }

  /** Lists all built-in project template summaries for the Rules workspace overview. */
  listTemplateSummaries(): RuleTemplateSummary[] {
    return projectKinds.map(kind => {
      const view = this.getCommonView(kind);
      return {
        kind,
        label: projectKindNames[kind],
        description: projectKindDescriptions[kind],
        fileCount: view.draft.files.length,
        builtinFileCount: view.builtinPaths.length,
        modifiedCount: view.modifiedPaths.length,
        missingBuiltinCount: view.missingBuiltinPaths.length,
        revision: view.draft.revision,
        linkIssueCount: view.linkIssues.length,
      };
    });
  }

  /** Returns the editable common rule draft for a project kind. */
  getCommonDraft(kind: ProjectKind): RuleDraft {
    return buildDraft(commonScope(kind), this.ensureCommonSeeded(kind));
  }

  /** Returns full common template inspection including diff status against built-in defaults and link issues. */
  getCommonView(kind: ProjectKind): CommonRulesResponse {
    const draft = this.getCommonDraft(kind);
    const builtins = this.getBuiltinFiles(kind);
    const builtinMap = new Map(builtins.map(file => [file.path, file.content]));
    const currentMap = new Map(draft.files.map(file => [file.path, file.content]));

    const builtinPaths = builtins.map(file => file.path);
    const modifiedPaths: string[] = [];
    const missingBuiltinPaths: string[] = [];

    for (const [path, builtinContent] of builtinMap) {
      const currentContent = currentMap.get(path);
      if (currentContent === undefined) {
        missingBuiltinPaths.push(path);
      } else if (currentContent !== builtinContent) {
        modifiedPaths.push(path);
      }
    }

    const linkIssues = validateMarkdownLinks([
      ...draft.files,
      { path: PROJECT_ENTRY_PATH, content: '# 專案專屬規範\n' },
    ]);

    return {
      kind,
      draft,
      builtinPaths,
      modifiedPaths,
      missingBuiltinPaths,
      linkIssues,
    };
  }

  /** Creates, updates, renames or deletes one file inside a common template rule set. */
  saveCommonFile(
    kind: ProjectKind,
    input: { revision: string; path: string; file: RuleFile | null },
  ): CommonRulesResponse {
    this.saveScopedFile({ scopeType: 'common', kind, revision: input.revision, path: input.path, file: input.file });
    return this.getCommonView(kind);
  }

  /** Restores either one file or the entire common template set back to built-in defaults. */
  resetCommon(kind: ProjectKind, path?: string): CommonRulesResponse {
    const builtins = this.getBuiltinFiles(kind);
    const scope = commonScope(kind);
    const now = nowIso();
    if (path) {
      const match = builtins.find(file => file.path === path);
      if (!match) {
        throw new AppError(404, `內建範本不包含此檔案：${path}`);
      }
      this.ensureCommonSeeded(kind);
      this.repos.meta.upsertRuleFile(scope, match, now);
    } else {
      this.repos.db.transaction(() => {
        this.repos.meta.replaceRuleFiles(scope, builtins, now);
        this.repos.meta.setSetting(seededKey(scope), '1');
      });
    }
    return this.getCommonView(kind);
  }

  /** Restores only missing built-in template files without overwriting customized files. */
  syncMissingCommon(kind: ProjectKind): CommonRulesResponse {
    const current = this.ensureCommonSeeded(kind);
    const existingLower = new Set(current.map(f => f.path.toLowerCase()));
    const builtins = this.getBuiltinFiles(kind);
    const scope = commonScope(kind);
    const now = nowIso();
    this.repos.db.transaction(() => {
      for (const file of builtins) {
        if (!existingLower.has(file.path.toLowerCase())) {
          this.repos.meta.upsertRuleFile(scope, file, now);
        }
      }
    });
    return this.getCommonView(kind);
  }

  /** Returns the editable per-project rule draft. */
  getProjectDraft(projectId: string): RuleDraft {
    return buildDraft(projectScope(projectId), this.ensureProjectSeeded(projectId));
  }

  /** Returns common template, project draft, merged output and link validation for one project. */
  getProjectView(projectId: string): ProjectRulesResponse {
    const project = this.repos.nodes.getProject(projectId);
    const common = this.getCommonDraft(project.kind);
    const projectDraft = this.getProjectDraft(projectId);
    const merged = this.computeMerged(project.id, project.kind, project.localPath, common, projectDraft);
    return {
      projectId: project.id,
      kind: project.kind,
      common,
      project: projectDraft,
      merged,
      linkIssues: merged.linkIssues,
    };
  }

  /** Creates, updates, renames or deletes one file inside a project's rule draft. */
  saveProjectFile(
    projectId: string,
    input: { revision: string; path: string; file: RuleFile | null },
  ): ProjectRulesResponse {
    const project = this.repos.nodes.getProject(projectId);
    if (project.lifecycle !== 'active') {
      throw new AppError(409, '已封存專案的專屬規範為唯讀，請先還原專案');
    }
    this.saveScopedFile({
      scopeType: 'project',
      projectId,
      kind: project.kind,
      revision: input.revision,
      path: input.path,
      file: input.file,
    });
    return this.getProjectView(projectId);
  }

  /** Resets `rules/project/README.md` or the whole project rule set back to the kind-specific starter. */
  resetProjectRules(projectId: string, path?: string): ProjectRulesResponse {
    const project = this.repos.nodes.getProject(projectId);
    if (project.lifecycle !== 'active') {
      throw new AppError(409, '已封存專案的專屬規範為唯讀，請先還原專案');
    }
    const rootNode = this.repos.nodes.getRootNode(projectId);
    const starter: RuleFile = {
      path: PROJECT_ENTRY_PATH,
      content: buildStarterProjectReadme(rootNode.title, project.kind),
    };
    const scope = projectScope(projectId);
    const now = nowIso();
    if (path && path !== PROJECT_ENTRY_PATH) {
      throw new AppError(404, `專案專屬範本僅提供入口檔 ${PROJECT_ENTRY_PATH} 還原`);
    }
    this.repos.db.transaction(() => {
      const prevFiles = this.ensureProjectSeeded(projectId);
      const syncState = loadProjectRulesSyncState(this.repos, projectId);
      const starterHash = sha256Hex(starter.content);
      if (path === PROJECT_ENTRY_PATH) {
        const prevEntry = prevFiles.find(f => f.path === PROJECT_ENTRY_PATH);
        const prevContent = prevEntry ? normalizeLineEndings(prevEntry.content) : null;
        trackWebEditBase(
          syncState,
          PROJECT_ENTRY_PATH,
          prevContent,
          prevContent !== null ? sha256Hex(prevContent) : null,
          starterHash,
        );
        this.repos.meta.upsertRuleFile(scope, starter, now);
      } else {
        for (const prev of prevFiles) {
          const prevContent = normalizeLineEndings(prev.content);
          const prevHash = sha256Hex(prevContent);
          const nextHash = prev.path === PROJECT_ENTRY_PATH ? starterHash : null;
          trackWebEditBase(syncState, prev.path, prevContent, prevHash, nextHash);
        }
        if (!prevFiles.some(f => f.path === PROJECT_ENTRY_PATH)) {
          trackWebEditBase(syncState, PROJECT_ENTRY_PATH, null, null, starterHash);
        }
        this.repos.meta.replaceRuleFiles(scope, [starter], now);
      }
      saveProjectRulesSyncState(this.repos, projectId, syncState);
      this.repos.meta.setSetting(seededKey(scope), '1');
      this.repos.bus.queuePatch({ kind: 'rules', projectId });
    });
    return this.getProjectView(projectId);
  }

  /**
   * Read-only import of `rules/project/**\/*.md` (and project-owned skills in `rules/.kn-manifest.json`) from
   * `project.localPath` into KN's SQLite database. Never writes to `localPath`.
   */
  importProjectRulesFromLocal(projectId: string): { imported: string[]; view: ProjectRulesResponse } {
    const project = this.repos.nodes.getProject(projectId);
    if (project.lifecycle !== 'active') {
      throw new AppError(409, '已封存專案不可匯入規範');
    }
    if (!project.localPath.trim() || !existsSync(project.localPath)) {
      throw new AppError(404, '此專案未登記可用的本機路徑，無法從本機倉庫匯入');
    }
    const scanned = scanRepoProjectRules(project.localPath);
    if (scanned.length === 0) {
      throw new AppError(404, '在本機倉庫中找不到可匯入的 rules/project/ 規範檔案');
    }
    const common = this.getCommonDraft(project.kind);
    const commonSkillsLower = new Set(common.files.filter(f => isSkillPath(f.path)).map(f => f.path.toLowerCase()));
    // Skill files follow their skill: anything under a common skill stays common, and a reference file is only
    // imported together with a valid project `SKILL.md` (scanned now or already stored).
    const projectSkillsLower = new Set(
      [...this.getProjectDraft(projectId).files, ...scanned]
        .filter(f => isSkillPath(f.path) && !validateSkillFrontmatter(f.path, f.content))
        .map(f => f.path.toLowerCase()),
    );
    const validFiles: RuleFile[] = [];
    for (const file of scanned) {
      const skillEntry = skillEntryPathOf(file.path)?.toLowerCase();
      if (skillEntry) {
        if (commonSkillsLower.has(skillEntry)) continue;
        if (isSkillPath(file.path) && validateSkillFrontmatter(file.path, file.content)) continue;
        if (isSkillReferencePath(file.path) && !projectSkillsLower.has(skillEntry)) continue;
      }
      validFiles.push(file);
    }
    if (validFiles.length === 0) {
      throw new AppError(422, '掃描到的本機規範檔均與通用技能重名或格式無效，無可匯入項目');
    }

    const scope = projectScope(projectId);
    const now = nowIso();
    const rawManifest = safeReadFileUnderRoot(project.localPath, KN_MANIFEST_PATH);
    const manifest = rawManifest ? parseKnManifest(rawManifest) : null;
    const manifestMap = new Map(manifest?.files.map(item => [item.path, item.sha256]) ?? []);
    this.repos.db.transaction(() => {
      this.ensureProjectSeeded(projectId);
      const syncState = loadProjectRulesSyncState(this.repos, projectId);
      const importedSet = new Set<string>();
      for (const file of validFiles) {
        this.repos.meta.upsertRuleFile(scope, file, now);
        recordFileSynced(syncState, file.path, manifestMap.get(file.path) ?? null, sha256Hex(file.content));
        importedSet.add(file.path);
      }
      if (syncState.lastConflict) {
        const remaining = syncState.lastConflict.files.filter(f => !importedSet.has(f.path));
        syncState.lastConflict = remaining.length > 0 ? { ...syncState.lastConflict, files: remaining } : null;
      }
      saveProjectRulesSyncState(this.repos, projectId, syncState);
      this.repos.meta.setSetting(seededKey(scope), '1');
      this.repos.bus.queuePatch({ kind: 'rules', projectId });
    });
    return {
      imported: validFiles.map(f => f.path),
      view: this.getProjectView(projectId),
    };
  }

  /** Computes the deterministic merged multi-file payload & SHA-256 version hash for one project. */
  getMergedForProject(projectId: string): MergedRulesPayload {
    const project = this.repos.nodes.getProject(projectId);
    const common = this.getCommonDraft(project.kind);
    const projectDraft = this.getProjectDraft(projectId);
    return this.computeMerged(project.id, project.kind, project.localPath, common, projectDraft);
  }

  /** Read-only checkout inspection comparing `project.localPath` against the merged server rules. */
  inspectProjectCheckout(projectId: string): ProjectRulesInspection {
    const project = this.repos.nodes.getProject(projectId);
    const merged = this.getMergedForProject(projectId);
    return inspectLocalCheckout(project.localPath, merged);
  }

  private computeMerged(
    projectId: string,
    kind: ProjectKind,
    localPath: string,
    common: RuleDraft,
    projectDraft: RuleDraft,
  ): MergedRulesPayload {
    const byLowerPath = new Map<string, MergedRuleFile>();
    for (const file of common.files) {
      byLowerPath.set(file.path.toLowerCase(), {
        path: file.path,
        content: file.content,
        owner: 'common',
        sha256: sha256Hex(file.content),
      });
    }
    const commonSkillsLower = new Set(common.files.filter(f => isSkillPath(f.path)).map(f => f.path.toLowerCase()));
    for (const file of projectDraft.files) {
      const key = file.path.toLowerCase();
      // A reference file belongs to its skill's layer: one stored under a common skill is not a project file.
      const skillEntry = skillEntryPathOf(file.path)?.toLowerCase();
      if (skillEntry && commonSkillsLower.has(skillEntry)) continue;
      if (!byLowerPath.has(key)) {
        byLowerPath.set(key, {
          path: file.path,
          content: file.content,
          owner: 'project',
          sha256: sha256Hex(file.content),
        });
      }
    }
    const files = [...byLowerPath.values()].sort((a, b) => a.path.localeCompare(b.path));

    const version = createHash('sha256')
      .update(kind, 'utf8')
      .update('\n')
      .update(JSON.stringify(files.map(f => [f.path, f.owner, f.sha256])), 'utf8')
      .digest('hex')
      .slice(0, 12);

    const agentsBlock = files.find(f => f.path === COMMON_ENTRY_PATH)?.content ?? '';
    const skillContent = files.find(f => f.path === WORKFLOW_SKILL_PATH)?.content ?? '';
    const trimmedLocal = localPath.trim();
    const resolveExternal =
      trimmedLocal && existsSync(trimmedLocal)
        ? (relPath: string) => safeReadFileUnderRoot(trimmedLocal, relPath)
        : undefined;
    const linkIssues = validateMarkdownLinks(
      files.map(f => ({ path: f.path, content: f.content })),
      resolveExternal,
    );

    const syncState = loadProjectRulesSyncState(this.repos, projectId);
    const projectSync = toPublicProjectRulesSync(syncState);

    return {
      projectId,
      kind,
      version,
      commonRevision: common.revision,
      projectRevision: projectDraft.revision,
      files,
      agentsBlock,
      skillContent,
      linkIssues,
      projectSync,
    };
  }

  private saveScopedFile(opts: {
    scopeType: 'common' | 'project';
    kind: ProjectKind;
    projectId?: string;
    revision: string;
    path: string;
    file: RuleFile | null;
  }): void {
    const { scopeType, kind, projectId, revision, path, file } = opts;
    const fixedEntry = scopeType === 'common' ? COMMON_ENTRY_PATH : PROJECT_ENTRY_PATH;
    const scope = scopeType === 'common' ? commonScope(kind) : projectScope(projectId ?? '');

    this.repos.db.transaction(() => {
      const draft = scopeType === 'common' ? this.getCommonDraft(kind) : this.getProjectDraft(projectId ?? '');
      if (draft.revision !== revision) {
        throw new AppError(409, '規範已被他人更新，請重新載入後再儲存');
      }

      if (isForbiddenCustomAgentPath(path) || (file && isForbiddenCustomAgentPath(file.path))) {
        throw new AppError(
          422,
          '禁止透過 KN 規範建立或部署自訂代理（agents/），請改寫於 AGENTS.md、rules/ 或 .agents/skills/ 以維持一致規範',
        );
      }

      if (!allowedRulePath(path, scopeType) || (file && !allowedRulePath(file.path, scopeType))) {
        throw new AppError(
          422,
          scopeType === 'common'
            ? '規範路徑無效，僅允許 AGENTS.md、rules/common/ 底下的 .md（可含子目錄）、.agents/skills/<name>/SKILL.md 或該技能的 references/<檔名>.md'
            : '規範路徑無效，僅允許 rules/project/ 底下的 .md（可含子目錄）、.agents/skills/<name>/SKILL.md 或該技能的 references/<檔名>.md',
        );
      }

      if (path === fixedEntry && file?.path !== fixedEntry) {
        throw new AppError(422, `固定規範入口 ${fixedEntry} 不可改名或刪除`);
      }

      if (!file && !draft.files.some(row => row.path === path)) {
        throw new AppError(404, `找不到規範檔案：${path}`);
      }

      const rest = draft.files.filter(row => row.path !== path);
      if (file && rest.some(row => row.path.toLowerCase() === file.path.toLowerCase())) {
        throw new AppError(409, `已有同名規範或技能：${file.path}`);
      }
      if (file && file.path !== path && file.path.toLowerCase() === path.toLowerCase()) {
        throw new AppError(422, '請使用大小寫以外的改名差異');
      }
      if (file?.content.includes('\0')) {
        throw new AppError(422, '規範檔案必須為純文字');
      }

      if (file && isSkillPath(file.path)) {
        const fmError = validateSkillFrontmatter(file.path, file.content);
        if (fmError) throw new AppError(422, fmError);

        if (scopeType === 'project') {
          const common = this.getCommonDraft(kind);
          if (common.files.some(entry => entry.path.toLowerCase() === file.path.toLowerCase())) {
            throw new AppError(409, `通用範本與專案規範不可有同名技能：${file.path}`);
          }
        } else {
          const projectsOfKind = this.repos.nodes.listProjects().filter(p => p.kind === kind);
          for (const proj of projectsOfKind) {
            const pDraft = this.getProjectDraft(proj.id);
            if (pDraft.files.some(entry => entry.path.toLowerCase() === file.path.toLowerCase())) {
              throw new AppError(409, `專案已存在同名技能：${file.path}`);
            }
          }
        }
      }

      if (file && isSkillReferencePath(file.path)) {
        const skillEntry = skillEntryPathOf(file.path) ?? '';
        if (!rest.some(row => row.path.toLowerCase() === skillEntry.toLowerCase())) {
          throw new AppError(
            422,
            `技能參考檔須放在本層規範已有的技能底下，請先建立 ${skillEntry}（通用技能的參考檔在通用範本維護）`,
          );
        }
      }
      if (isSkillPath(path) && file?.path !== path) {
        const referenceDir = `${path.slice(0, -'SKILL.md'.length)}references`;
        if (rest.some(row => row.path.toLowerCase().startsWith(`${referenceDir}/`.toLowerCase()))) {
          throw new AppError(409, `此技能底下還有參考檔，請先移除 ${referenceDir}/ 內的檔案`);
        }
      }

      if (file?.path === COMMON_ENTRY_PATH && !file.content.includes(`](${PROJECT_ENTRY_PATH})`)) {
        throw new AppError(422, `AGENTS.md 須直接連結至專案專屬規範入口（${PROJECT_ENTRY_PATH}）`);
      }

      const nextFiles = file ? [...rest, { path: file.path, content: normalizeLineEndings(file.content) }] : rest;

      if (nextFiles.length > MAX_RULES_FILES_PER_SET) {
        throw new AppError(422, `單套規範最多 ${MAX_RULES_FILES_PER_SET} 個檔案`);
      }

      assertNoPathPrefixCollision(nextFiles.map(f => f.path));

      const now = nowIso();
      if (scopeType === 'project' && projectId) {
        const syncState = loadProjectRulesSyncState(this.repos, projectId);
        const existingRow = draft.files.find(row => row.path === path);
        const oldContent = existingRow ? normalizeLineEndings(existingRow.content) : null;
        const oldHash = oldContent !== null ? sha256Hex(oldContent) : null;
        if (file && file.path !== path) {
          const newContent = normalizeLineEndings(file.content);
          trackWebEditBase(syncState, path, oldContent, oldHash, null);
          trackWebEditBase(syncState, file.path, null, null, sha256Hex(newContent));
        } else if (file) {
          const newContent = normalizeLineEndings(file.content);
          trackWebEditBase(syncState, file.path, oldContent, oldHash, sha256Hex(newContent));
        } else {
          trackWebEditBase(syncState, path, oldContent, oldHash, null);
        }
        saveProjectRulesSyncState(this.repos, projectId, syncState);
      }
      if (file && file.path !== path) {
        this.repos.meta.deleteRuleFile(scope, path);
      }
      if (file) {
        this.repos.meta.upsertRuleFile(scope, { path: file.path, content: normalizeLineEndings(file.content) }, now);
      } else {
        this.repos.meta.deleteRuleFile(scope, path);
      }
      this.repos.meta.setSetting(seededKey(scope), '1');
      if (scopeType === 'project' && projectId) {
        this.repos.bus.queuePatch({ kind: 'rules', projectId });
      }
    });
  }
}
