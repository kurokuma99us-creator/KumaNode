/**
 * @file Strictly read-only local checkout rule inspection & `rules/project/` scanner.
 * NEVER writes to any project repository and NEVER runs Git write commands (KN Principles 2 & 3).
 */
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { MergedRulesPayload, ProjectRulesInspection, RuleFile } from '../../shared/domain/rules.ts';
import { KN_MANIFEST_PATH } from '../../shared/domain/rules.ts';
import {
  allowedRulePath,
  computeLocalRulesPlan,
  isSkillPath,
  isSkillReferencePath,
  normalizeLineEndings,
  parseKnManifest,
} from '../../shared/rules-utils.ts';
import { nowIso } from '../../shared/time.ts';
import { log } from '../infra/log.ts';

function sha256Text(content: string): string {
  return createHash('sha256').update(normalizeLineEndings(content), 'utf8').digest('hex');
}

/**
 * Safely reads a UTF-8 text file under `root` without following symlinks or allowing traversal.
 * Returns `null` when missing, non-regular, symlinked or invalid.
 */
export function safeReadFileUnderRoot(root: string, relPath: string): string | null {
  const parts = relPath.split('/');
  if (!parts.length || !parts.every(part => part && part !== '.' && part !== '..' && !/[\\:\0]/.test(part))) {
    return null;
  }
  let cursor = resolve(root);
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i];
    if (!part) return null;
    cursor = join(cursor, part);
    const stat = lstatSync(cursor, { throwIfNoEntry: false });
    if (!stat || stat.isSymbolicLink()) return null;
    const isLast = i === parts.length - 1;
    if (isLast ? !stat.isFile() : !stat.isDirectory()) return null;
  }
  try {
    return normalizeLineEndings(readFileSync(cursor, 'utf8'));
  } catch (error) {
    log.debug('rules-inspect.safeReadFileUnderRoot', 'unable to read file', { root, relPath, error });
    return null;
  }
}

/** Checks whether a repository still has a legacy `.kumaplatform/` folder. */
export function hasLegacyKpDirectory(root: string): boolean {
  const stat = lstatSync(join(resolve(root), '.kumaplatform'), { throwIfNoEntry: false });
  return Boolean(stat?.isDirectory() && !stat.isSymbolicLink());
}

/**
 * Read-only scan of a project's `localPath` for `rules/project/**\/*.md` and any project-owned skills listed in
 * `rules/.kn-manifest.json`. Used to seed or import project rules into KN's SQLite DB without writing to the repo.
 */
export function scanRepoProjectRules(localPath: string): RuleFile[] {
  const absRoot = resolve(localPath);
  if (!existsSync(absRoot)) return [];
  const rootStat = lstatSync(absRoot, { throwIfNoEntry: false });
  if (!rootStat?.isDirectory() || rootStat.isSymbolicLink()) return [];

  const collected = new Map<string, string>();

  const walkProjectRules = (dirAbs: string, relPrefix: string) => {
    const stat = lstatSync(dirAbs, { throwIfNoEntry: false });
    if (!stat?.isDirectory() || stat.isSymbolicLink()) return;
    for (const entry of readdirSync(dirAbs, { withFileTypes: true })) {
      if (entry.isSymbolicLink()) continue;
      const rel = `${relPrefix}/${entry.name}`;
      const abs = join(dirAbs, entry.name);
      if (entry.isDirectory()) {
        walkProjectRules(abs, rel);
      } else if (entry.isFile() && allowedRulePath(rel, 'project')) {
        const text = safeReadFileUnderRoot(absRoot, rel);
        if (text !== null && !text.includes('\0')) {
          collected.set(rel, text);
        }
      }
    }
  };

  walkProjectRules(join(absRoot, 'rules', 'project'), 'rules/project');

  const manifestRaw = safeReadFileUnderRoot(absRoot, KN_MANIFEST_PATH);
  if (manifestRaw) {
    const manifest = parseKnManifest(manifestRaw);
    for (const entry of manifest?.files ?? []) {
      if (entry.owner !== 'project' || !allowedRulePath(entry.path, 'project')) continue;
      const text = safeReadFileUnderRoot(absRoot, entry.path);
      if (text !== null && !text.includes('\0')) {
        collected.set(entry.path, text);
      }
    }
  }

  // Reference files follow their skill: pick up `references/*.md` of every project-owned skill found above,
  // including files not yet listed in the manifest.
  for (const skillPath of [...collected.keys()].filter(isSkillPath)) {
    const skillDir = skillPath.slice(0, -'/SKILL.md'.length);
    const refsAbs = join(absRoot, ...skillDir.split('/'), 'references');
    const refsStat = lstatSync(refsAbs, { throwIfNoEntry: false });
    if (!refsStat?.isDirectory() || refsStat.isSymbolicLink()) continue;
    for (const entry of readdirSync(refsAbs, { withFileTypes: true })) {
      const rel = `${skillDir}/references/${entry.name}`;
      if (!entry.isFile() || entry.isSymbolicLink() || !isSkillReferencePath(rel)) continue;
      const text = safeReadFileUnderRoot(absRoot, rel);
      if (text !== null && !text.includes('\0')) {
        collected.set(rel, text);
      }
    }
  }

  return [...collected.entries()]
    .map(([path, content]) => ({ path, content }))
    .sort((a, b) => a.path.localeCompare(b.path));
}

/**
 * Read-only comparison between a project's registered `localPath` and the KN server's merged rules payload.
 * Never creates, modifies, or deletes any files inside `localPath`.
 */
export function inspectLocalCheckout(localPath: string, merged: MergedRulesPayload): ProjectRulesInspection {
  const inspectedAt = nowIso();
  const lastAutoImport = merged.projectSync?.lastAutoImport ?? null;
  const lastAutoImportConflict = merged.projectSync?.lastConflict ?? null;
  const trimmed = localPath.trim();
  if (!trimmed) {
    return {
      projectId: merged.projectId,
      kind: merged.kind,
      serverVersion: merged.version,
      hasLocalPath: false,
      localPath: '',
      localPathExists: false,
      hasLegacyKpDir: false,
      state: 'no-local-path',
      localVersion: null,
      agentsBlockVersion: null,
      claudeHasImport: false,
      changes: [],
      conflictCount: 0,
      pendingCount: 0,
      linkIssues: merged.linkIssues,
      lastAutoImport,
      lastAutoImportConflict,
      inspectedAt,
    };
  }

  const absRoot = resolve(trimmed);
  const rootStat = lstatSync(absRoot, { throwIfNoEntry: false });
  if (!rootStat?.isDirectory() || rootStat.isSymbolicLink()) {
    return {
      projectId: merged.projectId,
      kind: merged.kind,
      serverVersion: merged.version,
      hasLocalPath: true,
      localPath: absRoot,
      localPathExists: false,
      hasLegacyKpDir: false,
      state: 'no-local-path',
      localVersion: null,
      agentsBlockVersion: null,
      claudeHasImport: false,
      changes: [],
      conflictCount: 0,
      pendingCount: 0,
      linkIssues: merged.linkIssues,
      lastAutoImport,
      lastAutoImportConflict,
      inspectedAt,
    };
  }

  const plan = computeLocalRulesPlan({
    merged,
    readText: relPath => safeReadFileUnderRoot(absRoot, relPath),
    sha256: sha256Text,
  });

  return {
    projectId: merged.projectId,
    kind: merged.kind,
    serverVersion: merged.version,
    hasLocalPath: true,
    localPath: absRoot,
    localPathExists: true,
    hasLegacyKpDir: hasLegacyKpDirectory(absRoot),
    state: plan.state,
    localVersion: plan.localVersion,
    agentsBlockVersion: plan.agentsBlockVersion,
    claudeHasImport: plan.claudeHasImport,
    changes: plan.changes,
    conflictCount: plan.conflictCount,
    pendingCount: plan.pendingCount,
    linkIssues: merged.linkIssues,
    lastAutoImport,
    lastAutoImportConflict,
    inspectedAt,
  };
}
