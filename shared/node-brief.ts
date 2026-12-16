/**
 * @file Node start brief: the server collects only what an Agent needs for this round (`collectNodeBrief`),
 * and `formatNodeBrief` renders it in a fixed order per node kind. Everything else is reduced to counts plus the
 * command that shows it (`kn node show <ref> --history`).
 */
import type { KumaNode, NodeKind, NodeStatus } from './domain/node.ts';
import { nodeKindNames, nodeStatusNames } from './domain/node.ts';
import type { DeliveryArtifact, NodeProgress, NodeProposal, ProposalVersion } from './domain/writeback.ts';
import { proposalKindNames } from './domain/writeback.ts';
import { extractGoalLine, findSection } from './node-template.ts';
import { formatSelectionLines } from './proposal-choices.ts';
import { normalizeProposalDisplay } from './proposal-format.ts';

/** Target maximum length of a start brief. */
export const NODE_BRIEF_LINE_BUDGET = 80;

type NodeRef = { shortCode: string; title: string };

export type BriefDependency = NodeRef & {
  status: NodeStatus;
  delivery?: { summary: string; commit: string; demoPublishId?: string; artifacts?: DeliveryArtifact[] };
  /** The dependency's own latest status/handoff entry: what it produced and where, as curated on that node. */
  statusText?: string;
};

export type BriefChild = NodeRef & {
  kind: NodeKind;
  labels: string[];
  status: NodeStatus;
  executor: string;
  pendingProposals: number;
  openBlockers: number;
  lastDelivery?: string;
  /** Descendant tasks (or the child itself when it is a task). */
  tasksDone: number;
  tasksTotal: number;
  activeTasks: string[];
};

/** A milestone (child of the root) and its task progress, for the project-wide overview. */
export type BriefMilestone = NodeRef & {
  labels: string[];
  tasksDone: number;
  tasksTotal: number;
  activeTasks: string[];
};

/** Another task in progress at the same time; `overlaps` lists output paths it shares with this task. */
export type BriefParallelTask = NodeRef & {
  status: NodeStatus;
  branches: string[];
  outputs: string[];
  overlaps: string[];
};

/** Integration-branch snapshot: newest clean Demo built from it and the latest accepted tasks. */
export type BriefMainState = {
  branch: string;
  latestDemo?: { id: string; commit: string; createdAt: string };
  /** Fixed URL that always serves the newest clean integration Demo. */
  latestUrl?: string;
  recentAccepted: (NodeRef & { commit: string })[];
};

export type BriefPendingItem = NodeRef & { type: 'proposal' | 'blocker'; id: string; text: string };

export type NodeBrief = {
  ancestorGoals: (NodeRef & { goal: string })[];
  dependencies: BriefDependency[];
  children: BriefChild[];
  currentStatus?: { text: string; createdAt: string };
  decisions: { text: string; createdAt: string }[];
  hiddenDecisions: number;
  /** Active decisions recorded on non-root ancestors (milestones, modules), nearest ancestor first. */
  ancestorDecisions: (NodeRef & { text: string; createdAt: string })[];
  hiddenAncestorDecisions: number;
  pending: BriefPendingItem[];
  approvedPlan?: { id: string; title: string };
  sinceLastRound?: { since: string; completed: NodeRef[]; newBlockers: number; newPending: number };
  hidden: { progress: number; superseded: number; proposals: number };
  /** Project-wide overview (task and group nodes only; the root already lists its children). */
  milestones: BriefMilestone[];
  parallelTasks: BriefParallelTask[];
  /** 待辦 tasks whose 「產出」 paths share a directory with this task. */
  upcomingOverlaps: (NodeRef & { overlaps: string[] })[];
  main?: BriefMainState;
  /** Critical project README sections that are missing or blank (advisory). */
  readmeGaps?: string[];
  /** Reviewer notes from this node's sent-back proposal versions, newest first. */
  rejections: { title: string; version: number; state: 'changes' | 'rejected'; note: string; decidedAt: string }[];
  /** Options the reviewer clicked on this node's approved proposals, newest first. */
  approvedPicks?: { title: string; version: number; lines: string[] }[];
};

const MAX_DECISIONS = 5;
const MAX_ANCESTOR_DECISIONS = 6;
const MAX_ACTIVE_TASKS = 3;
const MAX_RECENT_ACCEPTED = 3;
const MAX_REJECTIONS = 2;

/** Repo paths named in backticks in a brief's 「產出」 section (only tokens that look like paths). */
export function extractOutputPaths(details: string): string[] {
  const section = findSection(details, '產出') ?? '';
  const paths = new Set<string>();
  for (const m of section.matchAll(/`([^`\s]+)`/g)) {
    const token = (m[1] ?? '').replace(/^\.\//, '');
    if (token.includes('/') && !token.includes('<') && !/^https?:/.test(token)) paths.add(token);
  }
  return [...paths];
}

/** Directory a path stands for: itself when it ends with `/`, otherwise its parent directory. */
function pathScope(path: string): string {
  if (path.endsWith('/')) return path;
  const cut = path.lastIndexOf('/');
  return cut >= 0 ? path.slice(0, cut + 1) : path;
}

function sharedScopes(a: string[], b: string[]): string[] {
  const out = new Set<string>();
  for (const x of a.map(pathScope)) {
    for (const y of b.map(pathScope)) {
      if (x.startsWith(y)) out.add(x);
      else if (y.startsWith(x)) out.add(y);
    }
  }
  return [...out];
}

function latest(proposal: NodeProposal): ProposalVersion | undefined {
  return proposal.versions[proposal.versions.length - 1];
}

function lastApproved(proposal: NodeProposal): ProposalVersion | undefined {
  return [...proposal.versions].reverse().find(v => v.state === 'approved');
}

function oneLine(text: string, max = 100): string {
  const lines = text
    .split('\n')
    .map(l => l.trim())
    .filter(Boolean);
  let first = lines[0] ?? '';
  // A lead-in line ending with a colon says nothing alone; pull in the following lines.
  for (let i = 1; /[：:]$/.test(first) && i < lines.length && first.length < max; i++) {
    first += (lines[i] ?? '').replace(/^[-*]\s+/, '');
  }
  return first.length > max ? `${first.slice(0, max - 1)}…` : first;
}

/** Collects the brief for `node` from project-wide nodes, proposals and progress (server side). */
export function collectNodeBrief(input: {
  node: KumaNode;
  ancestors: KumaNode[];
  allNodes: KumaNode[];
  proposals: NodeProposal[];
  progress: NodeProgress[];
  /** Newest clean Demo published from the integration branch, if any. */
  integration?: { branch: string; latestDemo?: { id: string; commit: string; createdAt: string }; latestUrl?: string };
  readmeGaps?: string[];
}): NodeBrief {
  const { node, ancestors } = input;
  const active = input.allNodes.filter(n => n.lifecycle === 'active');
  const byId = new Map(input.allNodes.map(n => [n.id, n]));
  const childrenOf = new Map<string, KumaNode[]>();
  for (const n of active) {
    if (!n.parentId) continue;
    const list = childrenOf.get(n.parentId) ?? [];
    list.push(n);
    childrenOf.set(n.parentId, list);
  }
  const descendants = (rootId: string): KumaNode[] => {
    const out: KumaNode[] = [];
    const queue = [...(childrenOf.get(rootId) ?? [])];
    while (queue.length > 0) {
      const next = queue.shift();
      if (!next) continue;
      out.push(next);
      queue.push(...(childrenOf.get(next.id) ?? []));
    }
    return out;
  };
  const proposalsByNode = new Map<string, NodeProposal[]>();
  for (const p of input.proposals) {
    const list = proposalsByNode.get(p.nodeId) ?? [];
    list.push(p);
    proposalsByNode.set(p.nodeId, list);
  }
  const progressByNode = new Map<string, NodeProgress[]>();
  for (const item of input.progress) {
    const list = progressByNode.get(item.nodeId) ?? [];
    list.push(item);
    progressByNode.set(item.nodeId, list);
  }
  const pendingCount = (id: string) =>
    (proposalsByNode.get(id) ?? []).filter(p => latest(p)?.state === 'pending').length;
  const blockerCount = (id: string) =>
    (progressByNode.get(id) ?? []).filter(p => p.kind === 'blocker' && !p.resolvedAt && !p.supersededAt).length;
  const lastDeliveryOf = (id: string) => {
    const deliveries = (proposalsByNode.get(id) ?? []).filter(p => p.kind === 'delivery');
    let best: ProposalVersion | undefined;
    for (const p of deliveries) {
      const v = lastApproved(p);
      if (v && (!best || (v.decidedAt ?? '') > (best.decidedAt ?? ''))) best = v;
    }
    return best;
  };

  const ancestorGoals = ancestors
    .filter(a => a.parentId !== null)
    .map(a => ({ shortCode: a.shortCode, title: a.title, goal: extractGoalLine(a.details) }));

  const dependencies: BriefDependency[] = node.dependencies
    .map(id => byId.get(id))
    .filter((d): d is KumaNode => !!d)
    .map(dep => {
      const v = lastDeliveryOf(dep.id);
      const depStatus = [...(progressByNode.get(dep.id) ?? [])]
        .reverse()
        .find(p => !p.supersededAt && (p.kind === 'status' || p.kind === 'handoff'));
      return {
        shortCode: dep.shortCode,
        title: dep.title,
        status: dep.status,
        ...(depStatus ? { statusText: oneLine(depStatus.text, 240) } : {}),
        ...(v
          ? {
              delivery: {
                summary: normalizeProposalDisplay(v, dep.title).singleLineSummary,
                commit: v.commit,
                ...(v.demoPublishId ? { demoPublishId: v.demoPublishId } : {}),
                ...(v.artifacts?.length ? { artifacts: v.artifacts } : {}),
              },
            }
          : {}),
      };
    });

  const children: BriefChild[] =
    node.kind === 'task'
      ? []
      : (childrenOf.get(node.id) ?? []).map(child => {
          const tasks = child.kind === 'task' ? [child] : descendants(child.id).filter(d => d.kind === 'task');
          const v = lastDeliveryOf(child.id);
          return {
            shortCode: child.shortCode,
            title: child.title,
            kind: child.kind,
            labels: child.labels,
            status: child.status,
            executor: child.executor,
            pendingProposals: pendingCount(child.id),
            openBlockers: blockerCount(child.id),
            ...(v ? { lastDelivery: normalizeProposalDisplay(v, child.title).singleLineSummary } : {}),
            tasksDone: tasks.filter(t => t.status === 'done').length,
            tasksTotal: tasks.length,
            activeTasks: tasks
              .filter(t => t.status === 'doing' || t.status === 'review' || t.status === 'blocked')
              .slice(0, MAX_ACTIVE_TASKS)
              .map(t => t.title),
          };
        });

  const own = (progressByNode.get(node.id) ?? []).filter(p => !p.supersededAt);
  const statusEntry = [...own].reverse().find(p => p.kind === 'status' || p.kind === 'handoff');
  const allDecisions = own.filter(p => p.kind === 'decision');
  const decisions = allDecisions.slice(-MAX_DECISIONS).map(p => ({ text: p.text, createdAt: p.createdAt }));

  // Nearest ancestor first, newest decision first within each; project-wide decisions live in the project rules.
  const allAncestorDecisions = [...ancestors]
    .filter(a => a.parentId !== null)
    .reverse()
    .flatMap(a =>
      (progressByNode.get(a.id) ?? [])
        .filter(p => p.kind === 'decision' && !p.supersededAt)
        .reverse()
        .map(p => ({ shortCode: a.shortCode, title: a.title, text: p.text, createdAt: p.createdAt })),
    );
  const ancestorDecisions = allAncestorDecisions.slice(0, MAX_ANCESTOR_DECISIONS);

  const scope = node.kind === 'task' ? [node] : [node, ...descendants(node.id)];
  const pending: BriefPendingItem[] = [];
  for (const n of scope) {
    for (const p of proposalsByNode.get(n.id) ?? []) {
      const v = latest(p);
      if (v?.state !== 'pending') continue;
      pending.push({
        type: 'proposal',
        id: p.id,
        shortCode: n.shortCode,
        title: n.title,
        text: `${proposalKindNames[p.kind]} v${v.version}「${p.title}」`,
      });
    }
    for (const b of progressByNode.get(n.id) ?? []) {
      if (b.kind !== 'blocker' || b.resolvedAt || b.supersededAt) continue;
      pending.push({ type: 'blocker', id: b.id, shortCode: n.shortCode, title: n.title, text: oneLine(b.text) });
    }
  }

  const ownProposals = proposalsByNode.get(node.id) ?? [];
  const approvedPlan = ownProposals
    .filter(p => p.kind === 'plan' && lastApproved(p))
    .sort((a, b) => (lastApproved(b)?.decidedAt ?? '').localeCompare(lastApproved(a)?.decidedAt ?? ''))[0];

  let sinceLastRound: NodeBrief['sinceLastRound'];
  if (node.kind !== 'task') {
    const since = ownProposals
      .filter(p => p.kind === 'review')
      .flatMap(p => p.versions.map(v => v.createdAt))
      .sort()
      .pop();
    if (since) {
      const sub = descendants(node.id);
      const completed = sub.filter(n => {
        const v = lastDeliveryOf(n.id);
        return n.status === 'done' && v?.decidedAt && v.decidedAt > since;
      });
      sinceLastRound = {
        since,
        completed: completed.map(n => ({ shortCode: n.shortCode, title: n.title })),
        newBlockers: sub.reduce(
          (acc, n) =>
            acc +
            (progressByNode.get(n.id) ?? []).filter(
              p => p.kind === 'blocker' && !p.resolvedAt && !p.supersededAt && p.createdAt > since,
            ).length,
          0,
        ),
        newPending: pending.filter(item => item.type === 'proposal').length,
      };
    }
  }

  // Project-wide overview: milestones under the root, other tasks in flight, and the integration branch.
  const root = ancestors.find(a => a.parentId === null);
  const isTaskOrGroup = node.kind !== 'project';
  const inFlight = (n: KumaNode) => n.status === 'doing' || n.status === 'review' || n.status === 'blocked';
  const milestones: BriefMilestone[] =
    isTaskOrGroup && root
      ? (childrenOf.get(root.id) ?? []).map(m => {
          const tasks = m.kind === 'task' ? [m] : descendants(m.id).filter(d => d.kind === 'task');
          return {
            shortCode: m.shortCode,
            title: m.title,
            labels: m.labels,
            tasksDone: tasks.filter(t => t.status === 'done').length,
            tasksTotal: tasks.length,
            activeTasks: tasks.filter(inFlight).map(t => t.title),
          };
        })
      : [];
  const ownOutputs = extractOutputPaths(node.details);
  const integrationBranch = input.integration?.branch ?? 'main';
  const parallelTasks: BriefParallelTask[] = isTaskOrGroup
    ? active
        .filter(n => n.kind === 'task' && n.id !== node.id && inFlight(n))
        .map(n => {
          const outputs = extractOutputPaths(n.details);
          return {
            shortCode: n.shortCode,
            title: n.title,
            status: n.status,
            branches: [
              ...new Set(n.gitRefs.filter(r => r.kind === 'branch' && r.value !== integrationBranch).map(r => r.value)),
            ],
            outputs,
            overlaps: node.kind === 'task' ? sharedScopes(ownOutputs, outputs) : [],
          };
        })
    : [];
  // Not-yet-started tasks whose outputs share a directory with this task: who will touch the same files later.
  const upcomingOverlaps: NodeBrief['upcomingOverlaps'] =
    node.kind === 'task' && ownOutputs.length > 0
      ? active
          .filter(n => n.kind === 'task' && n.id !== node.id && n.status === 'todo')
          .map(n => ({
            shortCode: n.shortCode,
            title: n.title,
            overlaps: sharedScopes(ownOutputs, extractOutputPaths(n.details)),
          }))
          .filter(n => n.overlaps.length > 0)
      : [];
  let main: BriefMainState | undefined;
  if (isTaskOrGroup && input.integration) {
    const accepted = active
      .filter(n => n.kind === 'task' && n.status === 'done')
      .map(n => ({ n, v: lastDeliveryOf(n.id) }))
      .filter((x): x is { n: KumaNode; v: ProposalVersion } => !!x.v?.decidedAt)
      .sort((a, b) => (b.v.decidedAt ?? '').localeCompare(a.v.decidedAt ?? ''))
      .slice(0, MAX_RECENT_ACCEPTED)
      .map(({ n, v }) => ({ shortCode: n.shortCode, title: n.title, commit: v.commit }));
    main = {
      branch: integrationBranch,
      ...(input.integration.latestDemo ? { latestDemo: input.integration.latestDemo } : {}),
      ...(input.integration.latestUrl ? { latestUrl: input.integration.latestUrl } : {}),
      recentAccepted: accepted,
    };
  }
  const rejections = ownProposals
    .flatMap(p =>
      p.versions
        .filter(v => (v.state === 'changes' || v.state === 'rejected') && v.decidedAt)
        .map(v => ({
          title: p.title,
          version: v.version,
          state: v.state as 'changes' | 'rejected',
          note: v.decision.trim(),
          decidedAt: v.decidedAt ?? '',
        })),
    )
    .sort((a, b) => b.decidedAt.localeCompare(a.decidedAt))
    .slice(0, MAX_REJECTIONS);

  const approvedPicks = ownProposals
    .flatMap(p =>
      p.versions
        .filter(v => v.state === 'approved' && v.decidedAt)
        .map(v => ({
          title: p.title,
          version: v.version,
          lines: formatSelectionLines(v),
          decidedAt: v.decidedAt ?? '',
        })),
    )
    .filter(x => x.lines.length > 0)
    .sort((a, b) => b.decidedAt.localeCompare(a.decidedAt))
    .slice(0, MAX_REJECTIONS)
    .map(({ title, version, lines }) => ({ title, version, lines }));

  const allOwnProgress = progressByNode.get(node.id) ?? [];
  const shownProgress = (statusEntry ? 1 : 0) + decisions.length;
  return {
    ancestorGoals,
    dependencies,
    children,
    ...(statusEntry ? { currentStatus: { text: statusEntry.text, createdAt: statusEntry.createdAt } } : {}),
    decisions,
    hiddenDecisions: Math.max(0, allDecisions.length - decisions.length),
    ancestorDecisions,
    hiddenAncestorDecisions: allAncestorDecisions.length - ancestorDecisions.length,
    pending,
    ...(approvedPlan ? { approvedPlan: { id: approvedPlan.id, title: approvedPlan.title } } : {}),
    ...(sinceLastRound ? { sinceLastRound } : {}),
    milestones,
    parallelTasks,
    upcomingOverlaps,
    ...(main ? { main } : {}),
    rejections,
    ...(approvedPicks.length > 0 ? { approvedPicks } : {}),
    ...(input.readmeGaps?.length ? { readmeGaps: input.readmeGaps } : {}),
    hidden: {
      progress: Math.max(0, allOwnProgress.filter(p => !p.supersededAt).length - shownProgress),
      superseded: allOwnProgress.filter(p => p.supersededAt).length,
      proposals: ownProposals.length,
    },
  };
}

function shortSha(commit: string): string {
  return /^[0-9a-f]{7,40}$/i.test(commit) ? commit.slice(0, 7) : '';
}

const code = (text: string) => `\`${text}\``;

/** 「專案進度」: milestone counts, tasks running in parallel (with overlap warnings) and the integration branch. */
function projectOverviewLines(brief: NodeBrief): string[] {
  if (
    brief.milestones.length === 0 &&
    brief.parallelTasks.length === 0 &&
    brief.upcomingOverlaps.length === 0 &&
    !brief.main
  )
    return [];
  const lines = ['', '## 專案進度'];
  for (const m of brief.milestones) {
    const tag = m.labels.length ? `（${m.labels.join('、')}）` : '';
    const active = m.activeTasks.slice(0, MAX_ACTIVE_TASKS);
    const activeText = active.length ? `，進行中：${active.join('、')}` : '';
    lines.push(`- ${m.title}${tag}：${progressText(m.tasksDone, m.tasksTotal)}${activeText}`);
  }
  const overlapping = brief.parallelTasks.filter(t => t.overlaps.length > 0);
  const others = brief.parallelTasks.filter(t => t.overlaps.length === 0);
  for (const t of overlapping) {
    const branch = t.branches.length ? `，分支 ${t.branches.map(code).join('、')}` : '';
    lines.push(
      `- ⚠ 「${t.title}」（${nodeStatusNames[t.status]}${branch}）也會改 ${t.overlaps.map(code).join('、')}：可以同時進行。開工前先看它的分支；送驗收前合併最新整合分支，兩邊的改動都保留，對方改過要重新產生的產物（測試基線、快照、圖集）就重新產生；後合併的自己解衝突。`,
    );
  }
  if (others.length > 0) lines.push(`- 其他進行中的任務：${others.map(t => t.title).join('、')}`);
  if (brief.upcomingOverlaps.length > 0) {
    const byScope = new Map<string, string[]>();
    for (const t of brief.upcomingOverlaps) {
      for (const scope of t.overlaps) byScope.set(scope, [...(byScope.get(scope) ?? []), t.title]);
    }
    const groups = [...byScope].map(([scope, titles]) => `${code(scope)}：${titles.join('、')}`);
    lines.push(`- 之後也會改同一批目錄的待辦任務（${groups.join('；')}）：照常開工，不用等；後合併的任務自己解衝突。`);
  }
  if (brief.main) {
    const { main } = brief;
    let demo = '還沒有從整合分支發佈的 Demo';
    if (main.latestDemo) {
      const meta = [shortSha(main.latestDemo.commit), main.latestDemo.createdAt.slice(0, 10)].filter(Boolean);
      demo = `最新 Demo ${code(main.latestDemo.id)}（${meta.join('，')}）${main.latestUrl ? `，${main.latestUrl}` : ''}`;
    }
    const accepted = main.recentAccepted.length
      ? `；最近驗收：${main.recentAccepted.map(a => a.title).join('、')}`
      : '';
    lines.push(`- ${main.branch}：${demo}${accepted}`);
  }
  lines.push('- 完整節點樹：`kn tree`');
  return lines;
}

/** Human-facing node name: title first, short code in parentheses. */
export function nodeName(ref: NodeRef): string {
  return `${ref.title}（${ref.shortCode}）`;
}

/** Tells the executor to send a plan only when something needs the user's decision (standard: workflow skill). */
function planGateLine(node: KumaNode): string {
  return [
    '有需要使用者決定的事才送計畫，判斷標準見協作手冊「什麼事要使用者決定」。',
    '有：`kn plan submit --wait`（範本：`kn plan template`），問題用 `--option` 或 `--choices-file` 列成可點選的選項，正文只寫要決定的事與做完會看到什麼；核准後先把選定的內容寫成完整句子的決議（`kn progress add --kind decision`）再動手。',
    `沒有：把做法記一筆狀態紀錄（\`kn progress add ${node.shortCode} --kind status\`）直接開工，不送計畫。`,
    '動工後才冒出符合標準的事，用 `kn review submit --option … --wait` 一次問完，其餘照做並記錄。',
  ].join('');
}

function roleLines(node: KumaNode): string[] {
  const hasSection = (name: string) => findSection(node.details, name) !== undefined;
  const reportHint = (cmd: string) =>
    `回報用 \`kn ${cmd} submit ${node.shortCode} --wait\`（範本：\`kn ${cmd} template\`），等使用者在瀏覽器決議。`;
  if (node.kind === 'project') {
    if (hasSection('管理職責')) {
      return [
        '你是整個專案的管理者；每輪要做、可以自己做、要先問的事見下方「管理職責」。',
        `${reportHint('review')}根節點不交付。`,
      ];
    }
    return [
      '你是整個專案的管理者：盤點狀態、整理節點與文件、提出下一步派工建議。',
      '可以自己做：建立與整理節點、記錄進展、維護規範與文件。要先問使用者：派工、改範圍或里程碑、花錢。',
      `${reportHint('review')}根節點不交付。`,
    ];
  }
  if (node.kind === 'group') {
    return [
      `你是「${node.title}」的管理者：拆解、追蹤、整合底下的子節點。`,
      '可以自己做：建立與整理子節點、記錄進展。要先問使用者：派工、改範圍。',
      '平時用 `kn review submit` 或 `kn progress add` 回報；子節點全部完成後才能用 `kn deliver` 送驗收。',
    ];
  }
  return [
    `你是執行者${node.executor ? `（指定：${node.executor}）` : ''}：依任務書完成並自測驗收項目。`,
    hasSection('權限')
      ? '提交、推送、合併與要先問的事照任務書「權限」一節。'
      : '任務書沒寫權限：照專案規範的合併約定；規範也沒寫的，只在任務分支提交，合併回整合分支前先問使用者。',
    planGateLine(node),
    '送驗收前先把最新整合分支合併進任務分支並跑過測試，再 `kn deliver --wait`（任務書另有寫明結束點的，照任務書）。遇到阻塞用 `kn progress add --kind blocker`。',
    '驗收通過後做完「任務收尾」（通用規範 `rules/common/project-memory.md`，專案規範有專案指令）：合併並推送、從整合分支發佈 Demo、寫狀態紀錄、補決議、刪除 worktree 與分支。',
  ];
}

/** Pushes the details' Markdown headings one level down so they nest under the brief's own `##` section. */
function demoteHeadings(markdown: string): string {
  let inFence = false;
  return markdown
    .split('\n')
    .map(line => {
      if (/^\s*(```|~~~)/.test(line)) inFence = !inFence;
      if (inFence) return line;
      return /^#{1,5} /.test(line) ? `#${line}` : line;
    })
    .join('\n');
}

function progressText(done: number, total: number): string {
  return total === 0 ? '尚未拆分' : `${done}/${total} 已完成`;
}

function ownBriefSection(node: KumaNode): string[] {
  const details = node.details.trim();
  if (!details) return ['（尚未撰寫任務書，請先問使用者或用 `kn node template` 補上）'];
  if (node.kind !== 'project') return [demoteHeadings(details)];
  const duties = findSection(details, '管理職責');
  const docs = findSection(details, '依據文件');
  if (duties === undefined && docs === undefined) {
    return ['（根節點尚未改用專案範本，以下為原說明）', details];
  }
  return [
    ...(duties !== undefined ? ['### 管理職責', duties] : []),
    ...(docs !== undefined ? ['### 依據文件', docs] : []),
  ];
}

/** Context fields the brief formatter needs (subset of the node context API response). */
export type NodeBriefContext = {
  projectTitle?: string;
  node: KumaNode;
  ancestors: Pick<KumaNode, 'shortCode' | 'title'>[];
  brief: NodeBrief;
  attachments: { name: string; mime: string; localPath: string }[];
};

/** Renders the start brief (Markdown, title-first naming, fixed section order). */
export function formatNodeBrief(ctx: NodeBriefContext, options?: { workflowHint?: boolean }): string {
  const { node, brief } = ctx;
  const path = [...ctx.ancestors, node].map(n => n.title).join(' / ');
  const meta = [
    `類型：${nodeKindNames[node.kind]}${node.labels.length ? `（${node.labels.join('、')}）` : ''}`,
    `狀態：${nodeStatusNames[node.status]}`,
    ...(node.kind === 'task' ? [`執行者：${node.executor || '未指定'}`] : []),
  ];
  const lines: string[] = [`# ${nodeName(node)}`, `- 路徑：${path}`, `- ${meta.join(' · ')}`];

  lines.push(
    '',
    '## 你的角色',
    '- 開工必讀：專案規範 `rules/project/README.md` 的「已定的關鍵決定」「使用者偏好」「已知問題」，與本任務相關的都要遵守；找程式或素材先查該檔「專案地圖」（或它連結的地圖檔）。',
    ...(brief.readmeGaps?.length
      ? [
          `- ⚠ 專案規範還沒有${brief.readmeGaps.map(g => `「${g}」`).join('')}的內容：相關的事先問使用者，不要自行假設。`,
        ]
      : []),
    ...roleLines(node).map(l => `- ${l}`),
  );
  lines.push('', node.kind === 'project' ? '## 管理說明' : '## 任務書', ...ownBriefSection(node));

  if (brief.ancestorGoals.length > 0) {
    lines.push('', '## 上層目標', ...brief.ancestorGoals.map(a => `- ${a.title}：${a.goal || '（未寫目標）'}`));
  }

  if (brief.ancestorDecisions.length > 0) {
    lines.push('', '## 上層決議');
    for (const d of brief.ancestorDecisions) {
      lines.push(`- ${d.title}（${d.createdAt.slice(0, 10)}）：${oneLine(d.text, 160)}`);
    }
    if (brief.hiddenAncestorDecisions > 0) {
      lines.push(`- （另有上層決議 ${brief.hiddenAncestorDecisions} 筆，見 \`kn node show <上層節點> --history\`）`);
    }
  }

  if (brief.dependencies.length > 0) {
    lines.push('', '## 前置依賴');
    for (const dep of brief.dependencies) {
      if (dep.status === 'done' && dep.delivery) {
        const extras = [
          // Older records stored the branch name here; show only real SHAs.
          /^[0-9a-f]{7,40}$/i.test(dep.delivery.commit) ? `提交 \`${dep.delivery.commit.slice(0, 7)}\`` : '',
          dep.delivery.demoPublishId ? `Demo \`${dep.delivery.demoPublishId}\`` : '',
          ...(dep.delivery.artifacts ?? []).slice(0, 3).map(a => `\`${a.path}\``),
        ].filter(Boolean);
        lines.push(
          `- ${nodeName(dep)} 已完成：${dep.delivery.summary}${extras.length ? `（${extras.join('、')}）` : ''}`,
        );
      } else if (dep.status === 'done') {
        lines.push(`- ${nodeName(dep)} 已完成（沒有交付紀錄）`);
      } else {
        lines.push(`- ${nodeName(dep)} ${nodeStatusNames[dep.status]}：尚未完成，動工前先問使用者`);
      }
      if (dep.statusText) lines.push(`  - 現況：${dep.statusText}`);
    }
    lines.push(`- 前置成果的細節：\`kn node show <前置節點>\``);
  }

  lines.push(...projectOverviewLines(brief));

  if (brief.rejections.length > 0) {
    lines.push('', '## 之前的退回');
    for (const r of brief.rejections) {
      const verdict = r.state === 'changes' ? '需修改' : '退回';
      const note = r.note ? oneLine(r.note, 160) : '沒有附說明';
      lines.push(`- 「${r.title}」v${r.version} ${verdict}（${r.decidedAt.slice(0, 10)}）：${note}`);
    }
  }

  if (brief.children.length > 0) {
    lines.push('', '## 子節點');
    for (const child of brief.children) {
      const tag = child.labels.length ? child.labels.join('、') : nodeKindNames[child.kind];
      const flags = [
        child.pendingProposals ? `待審批 ${child.pendingProposals}` : '',
        child.openBlockers ? `阻塞 ${child.openBlockers}` : '',
      ].filter(Boolean);
      if (node.kind === 'project') {
        const activeText = child.activeTasks.length ? ` · 進行中：${child.activeTasks.join('、')}` : '';
        lines.push(
          `- ${nodeName(child)} ${tag} · ${progressText(child.tasksDone, child.tasksTotal)}${activeText}${flags.length ? ` · ${flags.join(' · ')}` : ''}`,
        );
      } else {
        const parts = [
          tag,
          nodeStatusNames[child.status],
          ...(child.kind === 'task'
            ? [child.executor || '未指定執行者']
            : [progressText(child.tasksDone, child.tasksTotal)]),
          ...flags,
          ...(child.lastDelivery ? [`最近交付：${child.lastDelivery}`] : []),
        ];
        lines.push(`- ${nodeName(child)} ${parts.join(' · ')}`);
      }
    }
  }

  if (brief.sinceLastRound) {
    const s = brief.sinceLastRound;
    lines.push('', `## 上次盤點後的變化（${s.since.slice(0, 10)} 起）`);
    lines.push(`- 新完成：${s.completed.length ? s.completed.map(nodeName).join('、') : '無'}`);
    lines.push(`- 新阻塞：${s.newBlockers} 項 · 待審批提案：${s.newPending} 份`);
  }

  lines.push('', '## 目前狀態', brief.currentStatus ? brief.currentStatus.text.trim() : '（沒有狀態紀錄）');

  if (brief.decisions.length > 0) {
    lines.push('', '## 有效決議');
    if (brief.hiddenDecisions > 0) lines.push(`- （另有較早的決議 ${brief.hiddenDecisions} 筆，見 --history）`);
    for (const d of brief.decisions) lines.push(`- ${d.createdAt.slice(0, 10)}：${oneLine(d.text, 160)}`);
  }

  if (brief.pending.length === 0) {
    const scope = node.kind === 'task' ? '本節點' : node.kind === 'project' ? '整個專案' : '整棵子樹';
    lines.push('', '## 待處理', `- ${scope}沒有待審批提案或未解除的阻塞。`);
  } else {
    lines.push('', '## 待處理');
    for (const item of brief.pending) {
      const where = item.shortCode === node.shortCode ? '' : `${nodeName(item)}：`;
      lines.push(`- ${item.type === 'proposal' ? '待審批' : '阻塞'} ${where}${item.text}（\`${item.id}\`）`);
    }
  }

  if (brief.approvedPicks?.length) {
    lines.push('', '## 使用者點選的選項');
    for (const pick of brief.approvedPicks) {
      lines.push(`- 「${pick.title}」v${pick.version}：`, ...pick.lines.map(l => `  ${l}`));
    }
  }

  if (brief.approvedPlan) {
    lines.push(
      '',
      '## 已核准的計畫',
      `- 「${brief.approvedPlan.title}」（\`${brief.approvedPlan.id}\`），全文：\`kn node show ${node.shortCode} --history\``,
    );
  }

  if (ctx.attachments.length > 0) {
    lines.push('', '## 附件', ...ctx.attachments.map(a => `- ${a.name} → ${a.localPath}`));
  }

  const hiddenParts = [
    brief.hidden.progress ? `歷史進展 ${brief.hidden.progress} 筆` : '',
    brief.hidden.superseded ? `已作廢 ${brief.hidden.superseded} 筆` : '',
    brief.hidden.proposals ? `提案 ${brief.hidden.proposals} 份` : '',
  ].filter(Boolean);
  if (hiddenParts.length > 0) {
    lines.push('', `另有：${hiddenParts.join('、')}。完整紀錄：\`kn node show ${node.shortCode} --history\``);
  }

  if (options?.workflowHint) {
    lines.push(
      '',
      '## 回報指令',
      `- 計畫：\`kn plan submit ${node.shortCode} --title "<標題>" --summary "<一句話>" --file <plan.md> --wait\`（範本：\`kn plan template\`）`,
      `- 目前狀態：\`kn progress add ${node.shortCode} --kind status --file <f>\`；過時紀錄：\`kn progress supersede <id> --reason "<原因>"\``,
    );
  }

  if (lines.length > NODE_BRIEF_LINE_BUDGET) {
    lines.push(
      '',
      `> 提醒：這份開工簡報有 ${lines.length} 行，超過 ${NODE_BRIEF_LINE_BUDGET} 行。請精簡任務書，或把過時紀錄標成作廢。`,
    );
  }
  return lines.join('\n');
}
