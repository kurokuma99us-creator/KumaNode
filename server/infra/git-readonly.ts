/**
 * @file Strictly read-only Git execution helpers (`--no-optional-locks`, never `fetch`, never `gc`, never writes repo).
 * Also provides a zero-subprocess fast path to read `refs/heads/<branch>` from loose refs or `packed-refs`.
 */
import { execFile } from 'node:child_process';
import { existsSync, lstatSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { log } from './log.ts';

const execFileAsync = promisify(execFile);
const FULL_SHA_RE = /^[0-9a-f]{40,64}$/i;

function gitEnv(): NodeJS.ProcessEnv {
  return { ...process.env, GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0' };
}

/** Runs a strictly read-only Git command returning UTF-8 stdout. */
export async function gitReadOnly(cwd: string, args: string[]): Promise<string> {
  const { stdout } = await execFileAsync('git', ['--no-optional-locks', ...args], {
    cwd,
    windowsHide: true,
    maxBuffer: 16 * 1024 * 1024,
    env: gitEnv(),
  });
  return stdout;
}

/** Runs a strictly read-only Git command, returning `null` on non-zero exit. */
export async function gitReadOnlySafe(cwd: string, args: string[]): Promise<string | null> {
  try {
    return await gitReadOnly(cwd, args);
  } catch (error) {
    log.debug('git-readonly.safe', 'read-only git query returned non-zero', { cwd, args, error });
    return null;
  }
}

/** Runs a strictly read-only Git command returning raw bytes, or `null` on non-zero exit. */
export async function gitReadOnlyBufferSafe(cwd: string, args: string[]): Promise<Buffer | null> {
  try {
    const { stdout } = await execFileAsync('git', ['--no-optional-locks', ...args], {
      cwd,
      windowsHide: true,
      maxBuffer: 16 * 1024 * 1024,
      encoding: 'buffer',
      env: gitEnv(),
    });
    return Buffer.isBuffer(stdout) ? stdout : Buffer.from(stdout);
  } catch (error) {
    log.debug('git-readonly.buffer', 'read-only git buffer query returned non-zero', { cwd, args, error });
    return null;
  }
}

/** Resolves the repository's shared Git directory (handling both normal `.git/` and worktree `.git` files). */
export function resolveGitCommonDir(repoRoot: string): string | null {
  const absRoot = resolve(repoRoot);
  const dotGit = join(absRoot, '.git');
  const stat = lstatSync(dotGit, { throwIfNoEntry: false });
  if (!stat) return null;

  let gitDir: string;
  if (stat.isDirectory()) {
    gitDir = dotGit;
  } else if (stat.isFile()) {
    try {
      const content = readFileSync(dotGit, 'utf8');
      const match = /^gitdir:\s*(.+)$/m.exec(content);
      if (!match?.[1]) return null;
      gitDir = resolve(absRoot, match[1].trim());
    } catch {
      return null;
    }
  } else {
    return null;
  }

  const commonDirFile = join(gitDir, 'commondir');
  if (existsSync(commonDirFile)) {
    try {
      const rel = readFileSync(commonDirFile, 'utf8').trim();
      if (rel) return resolve(gitDir, rel);
    } catch {
      return gitDir;
    }
  }
  return gitDir;
}

function readBranchRefFromFs(commonDir: string, branch: string): string | null {
  const parts = branch.split('/');
  if (!parts.length || !parts.every(p => p && p !== '.' && p !== '..' && !/[\\:\0]/.test(p))) {
    return null;
  }
  // 1. Loose ref always takes precedence over packed-refs in Git.
  const loosePath = join(commonDir, 'refs', 'heads', ...parts);
  const looseStat = lstatSync(loosePath, { throwIfNoEntry: false });
  if (looseStat?.isFile()) {
    try {
      const text = readFileSync(loosePath, 'utf8').trim();
      if (FULL_SHA_RE.test(text)) return text;
    } catch {
      return null;
    }
  }

  // 2. Fallback to packed-refs if present (still zero subprocesses).
  const packedPath = join(commonDir, 'packed-refs');
  const packedStat = lstatSync(packedPath, { throwIfNoEntry: false });
  if (packedStat?.isFile()) {
    try {
      const targetRef = `refs/heads/${branch}`;
      const lines = readFileSync(packedPath, 'utf8').split(/\r?\n/);
      for (const line of lines) {
        if (!line || line.startsWith('#') || line.startsWith('^')) continue;
        const spaceIdx = line.indexOf(' ');
        if (spaceIdx <= 0) continue;
        if (line.slice(spaceIdx + 1).trim() === targetRef) {
          const sha = line.slice(0, spaceIdx).trim();
          if (FULL_SHA_RE.test(sha)) return sha;
        }
      }
    } catch {
      return null;
    }
  }

  return null;
}

/**
 * Reads `refs/heads/<branch>` HEAD SHA without locking. Uses direct loose/packed ref reading first
 * (avoiding spawning `git` on idle polling ticks) and falls back to `git rev-parse` for unusual layouts.
 */
export async function readLocalBranchHeadFast(repoRoot: string, branch: string): Promise<string | null> {
  const trimmedBranch = branch.trim();
  if (!trimmedBranch || !existsSync(repoRoot)) return null;
  const commonDir = resolveGitCommonDir(repoRoot);
  if (commonDir) {
    const fastSha = readBranchRefFromFs(commonDir, trimmedBranch);
    if (fastSha) return fastSha;
  }
  const sha = await gitReadOnlySafe(repoRoot, ['rev-parse', '--verify', '--quiet', `refs/heads/${trimmedBranch}`]);
  const trimmed = sha?.trim() ?? '';
  return FULL_SHA_RE.test(trimmed) ? trimmed : null;
}
