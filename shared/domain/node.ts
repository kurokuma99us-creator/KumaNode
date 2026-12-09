/**
 * @file Unified project, unlimited-depth node tree, attachment, Git ref and active agent session pointer types.
 */

/** Unified workflow statuses shared by root and descendant nodes. */
export const nodeStatuses = ['todo', 'doing', 'blocked', 'review', 'done'] as const;
export type NodeStatus = (typeof nodeStatuses)[number];

/** Chinese UI labels for node statuses. */
export const nodeStatusNames: Record<NodeStatus, string> = {
  todo: '待辦',
  doing: '進行中',
  blocked: '阻塞',
  review: '待確認',
  done: '已完成',
};

/**
 * Behavioural node kinds (independent of tree depth):
 * - `project`: the single root node; managed continuously and never closed by a delivery.
 * - `group`: management node (milestone, module, ...); closes only after all active children are done.
 * - `task`: executable work; an approved delivery marks it done.
 */
export const nodeKinds = ['project', 'group', 'task'] as const;
export type NodeKind = (typeof nodeKinds)[number];

/** Chinese UI labels for node kinds. */
export const nodeKindNames: Record<NodeKind, string> = {
  project: '專案',
  group: '管理類',
  task: '任務',
};

/** Node lifecycle states; recycled items are hidden until restored or purged. */
export const nodeLifecycles = ['active', 'archived', 'recycled'] as const;
export type NodeLifecycle = (typeof nodeLifecycles)[number];

/** Project lifecycle states. */
export const projectLifecycles = ['active', 'archived'] as const;
export type ProjectLifecycle = (typeof projectLifecycles)[number];

/** Built-in project rule template kinds (all share the exact same unlimited-depth node tree). */
export const projectKinds = ['h5-game', 'unity-game', 'general'] as const;
export type ProjectKind = (typeof projectKinds)[number];

/** Chinese UI labels for project template kinds. */
export const projectKindNames: Record<ProjectKind, string> = {
  'h5-game': 'H5 遊戲專案',
  'unity-game': 'Unity 遊戲專案',
  general: '一般專案',
};

/** Short descriptions of what each built-in project rule template includes. */
export const projectKindDescriptions: Record<ProjectKind, string> = {
  'h5-game': '含 KN 協作、H5 遊戲執行時、畫幅與音效資源、角色序列幀、美術工具及 kn demo publish 發佈驗收規範。',
  'unity-game': '承接 KP 完整 Unity／團結遊戲工程規範、C#、資料歸屬、YooAsset、TDE、Arch ECS、UI 與微信小遊戲技能。',
  general: '精簡通用的 KN 協作、工程紀律、工作區 Git、設計評審與驗證交付規範（適用於軟體、Web、後端與工具專案）。',
};

/**
 * Registered project container. Its root node is the single node with `parentId === null` (`shortCode === 'N-0'`).
 */
export type Project = {
  id: string;
  kind: ProjectKind;
  localPath: string;
  remoteUrl: string;
  integrationBranch: string;
  commitUrlTemplate: string;
  demoPort: number;
  nextNodeSeq: number;
  lifecycle: ProjectLifecycle;
  revision: number;
  createdAt: string;
  updatedAt: string;
};

/** File or image stored inside the KN server data directory (`<data>/assets/<projectId>/<sha12>-<safeName>`). */
export type NodeAttachment = {
  id: string;
  name: string;
  mime: string;
  size: number;
  checksum: string;
  storagePath: string;
  candidate?: string;
};

/** Git branch, worktree or commit linked to a node (reported automatically by `kn` or added manually). */
export type NodeGitRef = {
  kind: 'branch' | 'worktree' | 'commit';
  value: string;
  source: 'cli' | 'manual';
  memberId: string;
  note?: string;
  addedAt: string;
};

/**
 * Unified node forming an arbitrary-depth tree under a project.
 * `parentId === null` identifies the project root node (`N-0`).
 */
export type KumaNode = {
  id: string;
  projectId: string;
  parentId: string | null;
  shortCode: string;
  title: string;
  kind: NodeKind;
  /** Free display labels such as 里程碑, 模組, 長期; they never change behaviour. */
  labels: string[];
  /** Intended executor for tasks (e.g. Codex, Claude, 任何會話); empty when unassigned. */
  executor: string;
  status: NodeStatus;
  details: string;
  references: string[];
  dependencies: string[];
  images: NodeAttachment[];
  attachments: NodeAttachment[];
  gitRefs: NodeGitRef[];
  position: number;
  lifecycle: NodeLifecycle;
  revision: number;
  createdAt: string;
  updatedAt: string;
};

/** Active external-client session pointer recorded by `kn node start` and refreshed on subsequent CLI writes. */
export type NodeSession = {
  id: string;
  projectId: string;
  nodeId: string;
  memberId: string;
  client: string;
  sessionRef?: string;
  resumeHint?: string;
  cwd: string;
  branch?: string;
  startedAt: string;
  lastSeenAt: string;
};

/** Lightweight Git context reported by `kn` on writes and `kn status`. */
export type ClientGitContext = {
  cwd: string;
  toplevel?: string;
  branch?: string;
  head?: string;
  isMainWorktree?: boolean;
};

/** Comparator for sibling ordering by `position`, falling back to shortCode. */
export function byPosition<T extends { position: number; shortCode?: string }>(a: T, b: T): number {
  if (a.position !== b.position) return a.position - b.position;
  return (a.shortCode ?? '').localeCompare(b.shortCode ?? '', undefined, { numeric: true });
}
