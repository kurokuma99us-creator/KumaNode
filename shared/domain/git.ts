/**
 * @file Read-only Git inspection types (worktrees, integration branch summary, commits and diffs).
 */

/** Summary of one Git worktree discovered via read-only `git worktree list --porcelain`. */
export type GitWorktreeInfo = {
  path: string;
  branch: string;
  head: string;
  isMain: boolean;
  dirtyCount: number;
  ahead: number;
  behind: number;
  rebasing: boolean;
  merging: boolean;
  matchedShortCodes: string[];
};

/** One commit row in the read-only Git log. */
export type GitCommitEntry = {
  sha: string;
  shortSha: string;
  subject: string;
  author: string;
  time: string;
  matchedShortCodes: string[];
  url?: string;
};

/** Complete read-only Git snapshot for a project (only populated via Git CLI when `localPath` is registered). */
export type ProjectGitSnapshot = {
  projectId: string;
  hasLocalPath: boolean;
  localPath: string;
  localPathExists: boolean;
  integrationBranch: string;
  integrationHead: string;
  worktrees: GitWorktreeInfo[];
  commits: GitCommitEntry[];
  commitUrlTemplate: string;
  error?: string;
  fetchedAt: string;
};

/** Read-only unified diff for one commit. */
export type CommitDiffResponse = {
  projectId: string;
  sha: string;
  subject: string;
  author: string;
  time: string;
  stat: string;
  diff: string;
  url?: string;
};
