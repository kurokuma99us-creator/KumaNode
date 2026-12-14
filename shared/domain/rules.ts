/**
 * @file Shared project rule management types: multi-file drafts, built-in templates, link validation,
 * merged output, checkout manifest and read-only inspection results.
 * Server only stores, validates, merges and read-only inspects rules; `kn rules apply` writes files locally.
 */
import type { ProjectKind } from './node.ts';

/** Fixed entry file of every common rule template. */
export const COMMON_ENTRY_PATH = 'AGENTS.md';

/** Fixed entry file of every project-specific rule set; common `AGENTS.md` must link to it. */
export const PROJECT_ENTRY_PATH = 'rules/project/README.md';

/** Claude Code import shim kept in sync with `AGENTS.md` by `kn rules apply`. */
export const CLAUDE_ENTRY_PATH = 'CLAUDE.md';

/** Manifest written locally by `kn rules apply` to track managed rule files and detect local edits. */
export const KN_MANIFEST_PATH = 'rules/.kn-manifest.json';

/** Primary KN workflow skill shipped in every template. */
export const WORKFLOW_SKILL_PATH = '.agents/skills/kumanode-workflow/SKILL.md';

/** Maximum number of files allowed in a single rule draft. */
export const MAX_RULES_FILES_PER_SET = 256;

/** Single rule file keyed by repository-relative POSIX path. */
export type RuleFile = {
  path: string;
  content: string;
};

/** Editable multi-file rule set; `revision` is the deterministic SHA-256 content hash for optimistic concurrency. */
export type RuleDraft = {
  id: string;
  revision: string;
  files: RuleFile[];
};

/** Rule layer owning a file in the merged rule set. */
export type RuleFileOwner = 'common' | 'project';

/** File included in a project's merged rule payload. */
export type MergedRuleFile = {
  path: string;
  content: string;
  owner: RuleFileOwner;
  sha256: string;
};

/** Broken relative Markdown link or heading anchor reported by rule link validation. */
export type RuleLinkIssue = {
  file: string;
  href: string;
  reason: string;
};

/** Overview of one built-in template kind in the Rules workspace. */
export type RuleTemplateSummary = {
  kind: ProjectKind;
  label: string;
  description: string;
  fileCount: number;
  builtinFileCount: number;
  modifiedCount: number;
  missingBuiltinCount: number;
  revision: string;
  linkIssueCount: number;
};

/** Full response for inspecting or editing a common template rule set. */
export type CommonRulesResponse = {
  kind: ProjectKind;
  draft: RuleDraft;
  builtinPaths: string[];
  modifiedPaths: string[];
  missingBuiltinPaths: string[];
  linkIssues: RuleLinkIssue[];
};

/** Full response for inspecting or editing a project's rule set alongside its template and merged view. */
export type ProjectRulesResponse = {
  projectId: string;
  kind: ProjectKind;
  common: RuleDraft;
  project: RuleDraft;
  merged: MergedRulesPayload;
  linkIssues: RuleLinkIssue[];
};

/** Baseline metadata for one project-owned rule file recorded on auto-import or manual local import. */
export type ProjectRuleSyncMeta = {
  /** Hash of this file in `rules/.kn-manifest.json` when `syncedHash` was recorded (`null` if absent). */
  manifestHash: string | null;
  /** Hash agreed upon between the integration branch and KN (`null` if deleted on both sides). */
  syncedHash: string | null;
};

/** Pre-edit content snapshot of a project-owned rule file modified via KN web UI since last sync. */
export type ProjectRuleBaseSnapshot = {
  baseHash: string | null;
  baseContent: string | null;
};

/** Metadata of the most recent automatic import from the project's integration branch. */
export type RulesAutoImportRecord = {
  commit: string;
  shortSha: string;
  subject: string;
  importedAt: string;
  files: string[];
};

/** One file where both KN web UI and the repository modified a project-owned rule since the last sync baseline. */
export type RulesConflictDetail = {
  path: string;
  reason: string;
  knChange: string;
  repoChange: string;
};

/** Conflict report recorded when automatic import encounters two-sided changes on the integration branch. */
export type RulesAutoImportConflict = {
  commit: string;
  shortSha: string;
  subject: string;
  detectedAt: string;
  files: RulesConflictDetail[];
};

/** Three-way sync state for project-owned rule files exposed to `kn` CLI and the web UI. */
export type ProjectRulesSyncInfo = {
  syncedFiles: Record<string, ProjectRuleSyncMeta>;
  baseSnapshots: Record<string, ProjectRuleBaseSnapshot>;
  lastAutoImport: RulesAutoImportRecord | null;
  lastConflict: RulesAutoImportConflict | null;
};

/** Merged rule payload returned to the web preview and `kn rules status` / `diff` / `apply`. */
export type MergedRulesPayload = {
  projectId: string;
  kind: ProjectKind;
  version: string;
  commonRevision: string;
  projectRevision: string;
  files: MergedRuleFile[];
  /** Convenience projection of `AGENTS.md` content for managed-block embedding. */
  agentsBlock: string;
  /** Convenience projection of `.agents/skills/kumanode-workflow/SKILL.md`. */
  skillContent: string;
  linkIssues: RuleLinkIssue[];
  /** Optional three-way sync baselines and latest auto-import metadata for project-owned rules. */
  projectSync?: ProjectRulesSyncInfo;
};

/** Manifest file written locally into `rules/.kn-manifest.json` by `kn rules apply`. */
export type KnRuleManifest = {
  version: string;
  templateKind: ProjectKind;
  commonRevision: string;
  projectRevision: string;
  files: { path: string; owner: RuleFileOwner; sha256: string }[];
  removed: string[];
};

/** Synchronization state of a project checkout relative to the KN server's merged rules. */
export type LocalRulesState = 'no-local-path' | 'unmanaged' | 'current' | 'outdated' | 'modified' | 'conflict';

/** Chinese UI labels for checkout synchronization states. */
export const localRulesStateNames: Record<LocalRulesState, string> = {
  'no-local-path': '未登記本機路徑（請在工作區執行 kn rules status）',
  unmanaged: '尚未套用規範',
  current: '已同步（最新）',
  outdated: '有可用更新',
  modified: '本機有未同步修改',
  conflict: '存在衝突需確認',
};

/** Per-file action computed between a local checkout and the server's merged rule payload. */
export type RuleChangeAction = 'add' | 'update' | 'delete' | 'adopt' | 'keep-local' | 'unchanged';

/** Chinese UI labels for rule file change actions. */
export const ruleChangeActionNames: Record<RuleChangeAction, string> = {
  add: '新增',
  update: '更新',
  delete: '刪除',
  adopt: '納管',
  'keep-local': '保留本機',
  unchanged: '未變更',
};

/** One file comparison entry in a read-only inspect preview or `kn rules diff` / `apply` plan. */
export type RuleFileChange = {
  path: string;
  owner: RuleFileOwner | 'meta';
  action: RuleChangeAction;
  conflict: boolean;
  /** When true, even `kn rules apply --force` refuses to overwrite this local project-owned rule file. */
  protectedFromForce?: boolean;
  reason?: string;
  /** Concise description of what changed on KN web UI (present for three-way project rule conflicts). */
  knChange?: string;
  /** Concise description of what changed in the repository (present for three-way project rule conflicts). */
  repoChange?: string;
  before: string | null;
  after: string | null;
};

/** Read-only inspection report comparing `project.localPath` against the server's merged rule set. */
export type ProjectRulesInspection = {
  projectId: string;
  kind: ProjectKind;
  serverVersion: string;
  hasLocalPath: boolean;
  localPath: string;
  localPathExists: boolean;
  hasLegacyKpDir: boolean;
  state: LocalRulesState;
  localVersion: string | null;
  agentsBlockVersion: string | null;
  claudeHasImport: boolean;
  changes: RuleFileChange[];
  conflictCount: number;
  pendingCount: number;
  linkIssues: RuleLinkIssue[];
  lastAutoImport: RulesAutoImportRecord | null;
  lastAutoImportConflict: RulesAutoImportConflict | null;
  inspectedAt: string;
};
