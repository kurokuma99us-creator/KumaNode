/**
 * @file Strictly read-only local Git reader (`--no-optional-locks`, never `fetch`, never `gc`, never writes repo).
 * Only active for projects with an existing `localPath`; never mutates `.git/index`.
 */
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { promisify } from 'node:util';
import type {
  CommitDiffResponse,
  GitCommitEntry,
  GitWorktreeInfo,
  ProjectGitSnapshot,
} from '../../shared/domain/git.ts';
import { errorMessage } from '../../shared/error-message.ts';
import { nowIso } from '../../shared/time.ts';
import { AppError } from '../core/errors.ts';
import type { Repositories } from '../db/index.ts';
import { extractNodeShortCodes } from '../infra/git-url.ts';
import { log } from '../infra/log.ts';

const execFileAsync = promisify(execFile);
const COMMIT_SHA_RE = /^[0-9a-f]{4,40}$/i;
const MAX_DIFF_CHARS = 200_000;

async function gitReadOnly(cwd: string, args: string[]): Promise<string> {
  const { stdout } = await execFileAsync('git', ['--no-optional-locks', ...args], {
    cwd,
    windowsHide: true,
    maxBuffer: 16 * 1024 * 1024,
    env: { ...process.env, GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0' },
  });
  return stdout;
}

async function gitReadOnlySafe(cwd: string, args: string[]): Promise<string | null> {
  try {
    return await gitReadOnly(cwd, args);
  } catch (error) {
    log.debug('git-reader.safe', 'read-only git query returned non-zero', { cwd, args, error });
    return null;
  }
}

function buildCommitUrl(template: string, sha: string): string | undefined {
  const trimmed = template.trim();
  if (!trimmed) return undefined;
  return trimmed.includes('{sha}') ? trimmed.replace(/\{sha\}/g, sha) : `${trimmed.replace(/\/+$/, '')}/${sha}`;
}

/** Read-only Git inspection service for projects with a registered local path. */
export class GitReaderService {
  private readonly repos: Repositories;

  constructor(repos: Repositories) {
    this.repos = repos;
  }

  /** Reads integration branch HEAD SHA without locking, or returns `undefined` if unavailable. */
  async readIntegrationHead(projectId: string): Promise<string | undefined> {
    const project = this.repos.nodes.getProject(projectId);
    if (!project.localPath || !existsSync(project.localPath)) return undefined;
    const sha = await gitReadOnlySafe(project.localPath, ['rev-parse', '--verify', project.integrationBranch]);
    return sha?.trim() || undefined;
  }

  /** Returns full read-only Git snapshot (integration branch, worktrees, recent commits) for one project. */
  async getProjectSnapshot(projectId: string): Promise<ProjectGitSnapshot> {
    const project = this.repos.nodes.getProject(projectId);
    const fetchedAt = nowIso();
    if (!project.localPath.trim()) {
      return {
        projectId,
        hasLocalPath: false,
        localPath: '',
        localPathExists: false,
        integrationBranch: project.integrationBranch,
        integrationHead: '',
        worktrees: [],
        commits: [],
        commitUrlTemplate: project.commitUrlTemplate,
        fetchedAt,
      };
    }

    const absPath = resolve(project.localPath);
    if (!existsSync(absPath)) {
      return {
        projectId,
        hasLocalPath: true,
        localPath: absPath,
        localPathExists: false,
        integrationBranch: project.integrationBranch,
        integrationHead: '',
        worktrees: [],
        commits: [],
        commitUrlTemplate: project.commitUrlTemplate,
        error: '登記的本機路徑不存在',
        fetchedAt,
      };
    }

    try {
      const integrationHead =
        (await gitReadOnlySafe(absPath, ['rev-parse', '--verify', project.integrationBranch]))?.trim() ??
        (await gitReadOnlySafe(absPath, ['rev-parse', '--verify', 'HEAD']))?.trim() ??
        '';
      const worktrees = await this.readWorktrees(absPath, project.integrationBranch, integrationHead);
      const commits = await this.readRecentCommits(absPath, project.integrationBranch, project.commitUrlTemplate);
      return {
        projectId,
        hasLocalPath: true,
        localPath: absPath,
        localPathExists: true,
        integrationBranch: project.integrationBranch,
        integrationHead,
        worktrees,
        commits,
        commitUrlTemplate: project.commitUrlTemplate,
        fetchedAt,
      };
    } catch (error) {
      return {
        projectId,
        hasLocalPath: true,
        localPath: absPath,
        localPathExists: true,
        integrationBranch: project.integrationBranch,
        integrationHead: '',
        worktrees: [],
        commits: [],
        commitUrlTemplate: project.commitUrlTemplate,
        error: `讀取 Git 狀態失敗：${errorMessage(error)}`,
        fetchedAt,
      };
    }
  }

  /** Returns read-only commit diff for one SHA on a project with `localPath`. */
  async getCommitDiff(projectId: string, sha: string): Promise<CommitDiffResponse> {
    const project = this.repos.nodes.getProject(projectId);
    if (!COMMIT_SHA_RE.test(sha)) {
      throw new AppError(422, '無效的 Commit SHA 格式');
    }
    if (!project.localPath || !existsSync(project.localPath)) {
      throw new AppError(404, '此專案未登記可用的本機路徑，無法讀取 Commit Diff');
    }
    const absPath = resolve(project.localPath);
    const metaRaw = await gitReadOnlySafe(absPath, ['show', '-s', '--format=%H%x1f%s%x1f%an%x1f%aI', sha]);
    if (!metaRaw) throw new AppError(404, `找不到 Commit：${sha}`);
    const [fullSha = sha, subject = '', author = '', time = ''] = metaRaw.trim().split('\x1f');
    const stat = (await gitReadOnlySafe(absPath, ['show', '--stat', '--format=', fullSha])) ?? '';
    let diff = (await gitReadOnlySafe(absPath, ['show', '--patch', '--no-color', '--format=', fullSha])) ?? '';
    if (diff.length > MAX_DIFF_CHARS) {
      diff = `${diff.slice(0, MAX_DIFF_CHARS)}\n\n...（Diff 過長已截斷）`;
    }
    return {
      projectId,
      sha: fullSha,
      subject,
      author,
      time,
      stat: stat.trim(),
      diff,
      url: buildCommitUrl(project.commitUrlTemplate, fullSha),
    };
  }

  private async readWorktrees(
    repoRoot: string,
    integrationBranch: string,
    integrationHead: string,
  ): Promise<GitWorktreeInfo[]> {
    const porcelain = await gitReadOnlySafe(repoRoot, ['worktree', 'list', '--porcelain']);
    if (!porcelain) return [];

    type RawWt = { path: string; head: string; branch: string };
    const rawList: RawWt[] = [];
    let current: RawWt | null = null;
    for (const line of porcelain.split(/\r?\n/)) {
      if (line.startsWith('worktree ')) {
        if (current) rawList.push(current);
        current = { path: line.slice(9).trim(), head: '', branch: 'HEAD' };
      } else if (current && line.startsWith('HEAD ')) {
        current.head = line.slice(5).trim();
      } else if (current && line.startsWith('branch ')) {
        current.branch = line
          .slice(7)
          .trim()
          .replace(/^refs\/heads\//, '');
      }
    }
    if (current) rawList.push(current);

    const results: GitWorktreeInfo[] = [];
    for (let i = 0; i < rawList.length; i++) {
      const wt = rawList[i];
      if (!wt) continue;
      let dirtyCount = 0;
      let ahead = 0;
      let behind = 0;
      let rebasing = false;
      let merging = false;
      if (existsSync(wt.path)) {
        const statusOut = await gitReadOnlySafe(wt.path, ['status', '--porcelain=v1']);
        if (statusOut !== null) {
          dirtyCount = statusOut.split(/\r?\n/).filter(Boolean).length;
        }
        if (integrationHead && wt.head) {
          const counts = await gitReadOnlySafe(wt.path, [
            'rev-list',
            '--left-right',
            '--count',
            `${integrationBranch}...HEAD`,
          ]);
          if (counts) {
            const [bStr, aStr] = counts.trim().split(/\s+/);
            behind = Number(bStr ?? 0) || 0;
            ahead = Number(aStr ?? 0) || 0;
          }
        }
        const mergePath = await gitReadOnlySafe(wt.path, ['rev-parse', '--git-path', 'MERGE_HEAD']);
        const rebaseMerge = await gitReadOnlySafe(wt.path, ['rev-parse', '--git-path', 'rebase-merge']);
        const rebaseApply = await gitReadOnlySafe(wt.path, ['rev-parse', '--git-path', 'rebase-apply']);
        merging = Boolean(mergePath && existsSync(resolve(wt.path, mergePath.trim())));
        rebasing = Boolean(
          (rebaseMerge && existsSync(resolve(wt.path, rebaseMerge.trim()))) ||
            (rebaseApply && existsSync(resolve(wt.path, rebaseApply.trim()))),
        );
      }
      results.push({
        path: wt.path,
        branch: wt.branch,
        head: wt.head,
        isMain: i === 0,
        dirtyCount,
        ahead,
        behind,
        rebasing,
        merging,
        matchedShortCodes: extractNodeShortCodes(`${wt.branch} ${wt.path}`),
      });
    }
    return results;
  }

  private async readRecentCommits(
    repoRoot: string,
    integrationBranch: string,
    urlTemplate: string,
  ): Promise<GitCommitEntry[]> {
    const raw =
      (await gitReadOnlySafe(repoRoot, [
        'log',
        integrationBranch,
        '-n',
        '30',
        '--format=%H%x1f%h%x1f%s%x1f%an%x1f%aI',
      ])) ?? (await gitReadOnlySafe(repoRoot, ['log', '-n', '30', '--format=%H%x1f%h%x1f%s%x1f%an%x1f%aI']));
    if (!raw) return [];
    const commits: GitCommitEntry[] = [];
    for (const line of raw.split(/\r?\n/).filter(Boolean)) {
      const [sha = '', shortSha = '', subject = '', author = '', time = ''] = line.split('\x1f');
      if (!sha) continue;
      commits.push({
        sha,
        shortSha,
        subject,
        author,
        time,
        matchedShortCodes: extractNodeShortCodes(subject),
        url: buildCommitUrl(urlTemplate, sha),
      });
    }
    return commits;
  }
}
