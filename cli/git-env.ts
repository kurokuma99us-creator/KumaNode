/**
 * @file Minimal read-only Git context inspector for `kn` CLI (at most 2 git invocations, `--no-optional-locks`).
 */
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';
import type { ClientGitContext } from '../shared/domain/node.ts';

export type LocalGitInspection = {
  inRepo: boolean;
  cwd: string;
  toplevel?: string;
  mainRepoPath?: string;
  branch?: string;
  head?: string;
  isMainWorktree?: boolean;
  configProjectId?: string;
  remoteUrl?: string;
};

function runGitSync(cwd: string, args: string[]): string | null {
  try {
    return execFileSync('git', ['--no-optional-locks', ...args], {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      windowsHide: true,
    });
  } catch {
    return null;
  }
}

/**
 * Inspects current checkout/worktree in at most 2 read-only Git calls.
 * Resolves `mainRepoPath` via `--git-common-dir` so linked worktrees map cleanly to the registered project.
 */
export function inspectLocalGit(cwd: string = process.cwd()): LocalGitInspection {
  const absCwd = resolve(cwd);
  const revOut = runGitSync(absCwd, ['rev-parse', '--show-toplevel', '--git-common-dir', '--git-dir']);
  if (!revOut) {
    return { inRepo: false, cwd: absCwd };
  }
  const lines = revOut.trim().split(/\r?\n/);
  const toplevel = lines[0] ? resolve(absCwd, lines[0].trim()) : undefined;
  const commonDir = lines[1] ? resolve(absCwd, lines[1].trim()) : undefined;
  const gitDir = lines[2] ? resolve(absCwd, lines[2].trim()) : undefined;
  const mainRepoPath = commonDir ? dirname(commonDir) : toplevel;
  const isMainWorktree = commonDir && gitDir ? commonDir.toLowerCase() === gitDir.toLowerCase() : true;

  // `--abbrev-ref` is sticky in `git rev-parse`: combining both in one call prints the branch name twice,
  // so the branch and the full commit SHA must come from separate calls.
  const branch = runGitSync(absCwd, ['rev-parse', '--abbrev-ref', 'HEAD'])?.trim() || undefined;
  const head = runGitSync(absCwd, ['rev-parse', '--verify', 'HEAD'])?.trim() || undefined;

  const cfgOut = runGitSync(absCwd, ['config', '--get-regexp', '^(kumanode\\.projectid|remote\\.origin\\.url)$']);
  let configProjectId: string | undefined;
  let remoteUrl: string | undefined;
  if (cfgOut) {
    for (const line of cfgOut.trim().split(/\r?\n/)) {
      const sp = line.indexOf(' ');
      if (sp <= 0) continue;
      const key = line.slice(0, sp).trim().toLowerCase();
      const val = line.slice(sp + 1).trim();
      if (key === 'kumanode.projectid' && val) configProjectId = val;
      if (key === 'remote.origin.url' && val) remoteUrl = val;
    }
  }

  return {
    inRepo: true,
    cwd: absCwd,
    toplevel,
    mainRepoPath,
    branch,
    head,
    isMainWorktree,
    configProjectId,
    remoteUrl,
  };
}

/** Converts a `LocalGitInspection` into the `ClientGitContext` payload attached to CLI requests. */
export function toClientGitContext(info: LocalGitInspection): ClientGitContext | undefined {
  if (!info.inRepo) return undefined;
  return {
    cwd: info.cwd,
    ...(info.toplevel ? { toplevel: info.toplevel } : {}),
    ...(info.branch ? { branch: info.branch } : {}),
    ...(info.head ? { head: info.head } : {}),
    ...(info.isMainWorktree !== undefined ? { isMainWorktree: info.isMainWorktree } : {}),
  };
}

/**
 * Checks if the checkout has uncommitted changes (read-only). With `scope` (a folder inside the repository) only
 * changes under that folder count, so unrelated work elsewhere in the checkout does not mark a build dirty.
 */
export function isWorkingTreeDirty(cwd: string, scope?: string): boolean {
  const args = ['status', '--porcelain=v1'];
  if (scope) args.push('--', scope);
  const out = runGitSync(cwd, args);
  return Boolean(out && out.trim().length > 0);
}

const BUILD_ROOT_MARKERS = ['package.json', 'ProjectSettings'];

/**
 * Finds the game project folder a build directory belongs to: the nearest ancestor of `buildDir` (below the
 * repository top level) holding a `package.json` or Unity `ProjectSettings`. Returns undefined when the build is
 * outside the repository or the nearest project root is the repository itself (then the whole checkout counts).
 */
export function findBuildProjectRoot(buildDir: string, toplevel: string | undefined): string | undefined {
  if (!toplevel) return undefined;
  const top = resolve(toplevel);
  const norm = (p: string) => (process.platform === 'win32' ? p.toLowerCase() : p);
  let dir = resolve(buildDir);
  if (norm(dir) !== norm(top) && !norm(dir).startsWith(norm(top) + sep)) return undefined;
  while (norm(dir) !== norm(top)) {
    if (BUILD_ROOT_MARKERS.some(marker => existsSync(join(dir, marker)))) return dir;
    const parent = dirname(dir);
    if (parent === dir) return undefined;
    dir = parent;
  }
  return undefined;
}

/** Computes the Git blob hash of a repository file if available (read-only). */
export function hashObjectReadOnly(cwd: string, filePath: string): string | undefined {
  const out = runGitSync(cwd, ['hash-object', filePath]);
  return out?.trim() || undefined;
}

/** Writes `kumanode.projectId` to the repository's local `.git/config` (shared by all worktrees, never committed). */
export function setLocalConfigProjectId(cwd: string, projectId: string): void {
  execFileSync('git', ['config', '--local', 'kumanode.projectId', projectId], {
    cwd,
    stdio: 'ignore',
    windowsHide: true,
  });
}
