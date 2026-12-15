/**
 * @file Project and unlimited-depth unified node tree service: CRUD, shortCode allocation, cycle checks,
 * session pointer tracking (`node start`) and automatic CLI Git ref recording.
 */
import { randomUUID } from 'node:crypto';
import type { AuthIdentity } from '../../shared/domain/auth.ts';
import type {
  ClientGitContext,
  KumaNode,
  NodeGitRef,
  NodeKind,
  NodeLifecycle,
  NodeSession,
  NodeStatus,
  Project,
  ProjectKind,
  ProjectLifecycle,
} from '../../shared/domain/node.ts';
import { byPosition, projectKindNames } from '../../shared/domain/node.ts';
import { collectNodeBrief } from '../../shared/node-brief.ts';
import { formatNodeLintError, lintNodeDetails } from '../../shared/node-template.ts';
import { nowIso } from '../../shared/time.ts';
import { AppError } from '../core/errors.ts';
import type { Repositories } from '../db/index.ts';
import { normalizeRemoteUrl } from '../infra/git-url.ts';
import { realPathOrResolved } from '../infra/local-path.ts';
import type { AuditService } from './audit-service.ts';
import { BRIEF_CRITICAL_SECTIONS, checkProjectReadme } from '../../shared/project-readme-check.ts';
import { PROJECT_ENTRY_PATH } from '../../shared/domain/rules.ts';

function normalizeLabels(raw: string[] | undefined): string[] {
  return [...new Set((raw ?? []).map(l => l.trim()).filter(Boolean))];
}

function normalizeLocalPathForMatch(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  return realPathOrResolved(trimmed)
    .replace(/[\\/]+$/, '')
    .toLowerCase();
}

/** Manages projects (root nodes `N-0`) and unlimited-depth child nodes (`N-1`, `N-2`, ...). */
export class ProjectNodeService {
  private readonly repos: Repositories;
  private readonly audit: AuditService;
  private readonly getDemoPortStart: () => number;
  private readonly onProjectChanged?: (project: Project) => void;
  private readonly onProjectDeleted?: (projectId: string) => void;

  constructor(deps: {
    repos: Repositories;
    audit: AuditService;
    getDemoPortStart: () => number;
    onProjectChanged?: (project: Project) => void;
    onProjectDeleted?: (projectId: string) => void;
  }) {
    this.repos = deps.repos;
    this.audit = deps.audit;
    this.getDemoPortStart = deps.getDemoPortStart;
    this.onProjectChanged = deps.onProjectChanged;
    this.onProjectDeleted = deps.onProjectDeleted;
  }

  private allocateDemoPort(requested?: number): number {
    const used = new Set(this.repos.nodes.listProjects().map(p => p.demoPort));
    if (requested !== undefined) {
      if (used.has(requested)) throw new AppError(409, `Demo 埠號 ${requested} 已被其他專案使用`);
      return requested;
    }
    let port = this.getDemoPortStart();
    while (used.has(port) && port < 65000) port++;
    return port;
  }

  listProjectsWithRoots(): { project: Project; rootNode: KumaNode }[] {
    return this.repos.nodes.listProjects().map(project => ({
      project,
      rootNode: this.repos.nodes.getRootNode(project.id),
    }));
  }

  /** Resolves a project by id, exact root title, normalized remoteUrl, or (loopback-only) localPath. */
  resolveProject(query: { project?: string; remoteUrl?: string; localPath?: string; isTrueLoopback: boolean }): {
    project: Project;
    rootNode: KumaNode;
  } {
    const all = this.listProjectsWithRoots();
    if (query.project) {
      const needle = query.project.trim();
      const byId = all.find(item => item.project.id === needle);
      if (byId) return byId;
      const lower = needle.toLowerCase();
      const byTitle = all.find(item => item.rootNode.title.toLowerCase() === lower);
      if (byTitle) return byTitle;
      throw new AppError(404, `找不到專案：${needle}`);
    }
    if (query.remoteUrl) {
      const norm = normalizeRemoteUrl(query.remoteUrl).toLowerCase();
      if (norm) {
        const match = all.find(
          item => item.project.remoteUrl && normalizeRemoteUrl(item.project.remoteUrl).toLowerCase() === norm,
        );
        if (match) return match;
      }
    }
    if (query.isTrueLoopback && query.localPath) {
      const normPath = normalizeLocalPathForMatch(query.localPath);
      if (normPath) {
        const match = all.find(
          item => item.project.localPath && normalizeLocalPathForMatch(item.project.localPath) === normPath,
        );
        if (match) return match;
      }
    }
    throw new AppError(404, '無法自動辨識所屬專案，請執行 kn link 或指定 --project');
  }

  createProject(
    input: {
      title: string;
      kind?: ProjectKind;
      details?: string;
      localPath?: string;
      remoteUrl?: string;
      integrationBranch?: string;
      commitUrlTemplate?: string;
      demoPort?: number;
    },
    identity: AuthIdentity,
  ): { project: Project; rootNode: KumaNode } {
    const result = this.repos.db.transaction(() => {
      const now = nowIso();
      const projectId = randomUUID();
      const demoPort = this.allocateDemoPort(input.demoPort);
      const kind: ProjectKind = input.kind ?? 'general';
      const draft: Project = {
        id: projectId,
        kind,
        localPath: input.localPath?.trim() ?? '',
        remoteUrl: input.remoteUrl ? normalizeRemoteUrl(input.remoteUrl) : '',
        integrationBranch: input.integrationBranch?.trim() || 'main',
        commitUrlTemplate: input.commitUrlTemplate?.trim() ?? '',
        demoPort,
        nextNodeSeq: 1,
        lifecycle: 'active',
        revision: 1,
        createdAt: now,
        updatedAt: now,
      };
      const project = this.repos.nodes.saveProject(draft);

      const rootNode: KumaNode = {
        id: randomUUID(),
        projectId,
        parentId: null,
        shortCode: 'N-0',
        title: input.title.trim(),
        kind: 'project',
        labels: [],
        executor: '',
        status: 'todo',
        details: input.details ?? '',
        references: [],
        dependencies: [],
        images: [],
        attachments: [],
        gitRefs: [],
        position: 0,
        lifecycle: 'active',
        revision: 1,
        createdAt: now,
        updatedAt: now,
      };
      this.repos.nodes.saveNode(rootNode);

      this.audit.record({
        identity,
        action: 'project.create',
        entityType: 'project',
        entityId: project.id,
        projectId: project.id,
        summary: `建立${projectKindNames[kind]}「${rootNode.title}」(Demo 埠 ${demoPort})`,
      });
      return { project, rootNode };
    });

    this.onProjectChanged?.(result.project);
    return result;
  }

  updateProject(
    projectId: string,
    input: {
      revision: number;
      kind?: ProjectKind;
      localPath?: string;
      remoteUrl?: string;
      integrationBranch?: string;
      commitUrlTemplate?: string;
      demoPort?: number;
      lifecycle?: ProjectLifecycle;
    },
    identity: AuthIdentity,
  ): Project {
    const updated = this.repos.db.transaction(() => {
      const existing = this.repos.nodes.getProject(projectId);
      if (existing.revision !== input.revision) {
        throw new AppError(409, '專案設定已被他人更新，請重新載入後再試');
      }
      let nextDemoPort = existing.demoPort;
      if (input.demoPort !== undefined && input.demoPort !== existing.demoPort) {
        nextDemoPort = this.allocateDemoPort(input.demoPort);
      }
      const nextKind = input.kind ?? existing.kind;
      const draft: Project = {
        ...existing,
        kind: nextKind,
        localPath: input.localPath !== undefined ? input.localPath.trim() : existing.localPath,
        remoteUrl: input.remoteUrl !== undefined ? normalizeRemoteUrl(input.remoteUrl) : existing.remoteUrl,
        integrationBranch:
          input.integrationBranch !== undefined ? input.integrationBranch.trim() || 'main' : existing.integrationBranch,
        commitUrlTemplate:
          input.commitUrlTemplate !== undefined ? input.commitUrlTemplate.trim() : existing.commitUrlTemplate,
        demoPort: nextDemoPort,
        lifecycle: input.lifecycle ?? existing.lifecycle,
        revision: existing.revision + 1,
        updatedAt: nowIso(),
      };
      const next = this.repos.nodes.saveProject(draft);
      const kindNote = nextKind !== existing.kind ? `（規範範本變更為 ${projectKindNames[nextKind]}）` : '';
      this.audit.record({
        identity,
        action: 'project.update',
        entityType: 'project',
        entityId: projectId,
        projectId,
        summary: `更新專案設定${kindNote}`,
      });
      return next;
    });

    this.onProjectChanged?.(updated);
    return updated;
  }

  deleteProject(projectId: string, identity: AuthIdentity): void {
    const root = this.repos.nodes.getRootNode(projectId);
    this.repos.db.transaction(() => {
      this.repos.nodes.deleteProject(projectId);
      this.audit.record({
        identity,
        action: 'project.delete',
        entityType: 'project',
        entityId: projectId,
        summary: `刪除專案「${root.title}」`,
      });
    });
    this.onProjectDeleted?.(projectId);
  }

  /** Resolves `<nodeRef>` (UUID or shortCode) within a project and returns full tree context. */
  getNodeContext(projectId: string, nodeRef: string) {
    const project = this.repos.nodes.getProject(projectId);
    const node = this.repos.nodes.resolveNodeRef(projectId, nodeRef);
    const allNodes = this.repos.nodes.listProjectNodes(projectId);
    const byId = new Map(allNodes.map(n => [n.id, n]));
    const ancestors: KumaNode[] = [];
    let cursor = node.parentId ? byId.get(node.parentId) : undefined;
    while (cursor) {
      ancestors.unshift(cursor);
      cursor = cursor.parentId ? byId.get(cursor.parentId) : undefined;
    }
    const children = allNodes.filter(n => n.parentId === node.id).sort(byPosition);
    const dependencies = node.dependencies.map(id => byId.get(id)).filter((item): item is KumaNode => !!item);
    const proposals = this.repos.writebacks.listNodeProposals(node.id);
    const progress = this.repos.writebacks.listNodeProgress(node.id);
    const sessions = this.repos.writebacks.listNodeSessions(node.id);
    const brief = collectNodeBrief({
      node,
      ancestors,
      allNodes,
      proposals: this.repos.writebacks.listAllProposals().filter(p => p.projectId === projectId),
      progress: this.repos.writebacks.listAllProgress().filter(p => p.projectId === projectId),
      integration: this.integrationSnapshot(project),
      readmeGaps: this.readmeGaps(project.id),
    });
    return { project, node, ancestors, children, dependencies, proposals, progress, sessions, brief };
  }

  /** Critical project README sections still missing or blank, for the start brief warning. */
  private readmeGaps(projectId: string): string[] {
    const readme = this.repos.meta.listRuleFiles(`project:${projectId}`).find(f => f.path === PROJECT_ENTRY_PATH);
    if (!readme) return [];
    const gaps = checkProjectReadme(readme.content);
    return [...gaps.missing, ...gaps.empty].filter(name => BRIEF_CRITICAL_SECTIONS.includes(name));
  }

  /** Integration branch, its newest clean Demo (same rule as the Demo port's `/latest/`) and that fixed URL. */
  private integrationSnapshot(project: Project) {
    const branch = project.integrationBranch || 'main';
    const demo = this.repos.writebacks.listProjectDemos(project.id).find(p => p.branch === branch && !p.dirty);
    return {
      branch,
      ...(demo ? { latestDemo: { id: demo.id, commit: demo.commit, createdAt: demo.createdAt } } : {}),
      ...(demo && project.demoPort ? { latestUrl: `http://127.0.0.1:${project.demoPort}/latest/` } : {}),
    };
  }

  /** Enforces the kind's required brief sections for agent writes (`checkDetails`), unless `force` is set. */
  private checkNodeDetails(kind: NodeKind, details: string, input: { checkDetails?: boolean; force?: boolean }): void {
    if (!input.checkDetails || input.force) return;
    const error = formatNodeLintError(kind, lintNodeDetails(kind, details));
    if (error) throw new AppError(422, error);
  }

  createNode(
    projectId: string,
    input: {
      parentId?: string;
      parentRef?: string;
      title: string;
      kind?: NodeKind;
      labels?: string[];
      executor?: string;
      details?: string;
      status?: NodeStatus;
      references?: string[];
      dependencies?: string[];
      checkDetails?: boolean;
      force?: boolean;
      author?: string;
      git?: ClientGitContext;
    },
    identity: AuthIdentity,
  ): KumaNode {
    return this.repos.db.transaction(() => {
      const kind: NodeKind = input.kind ?? 'task';
      if (kind === 'project')
        throw new AppError(422, '只有根節點能是「專案」類型，子節點請用 group（管理類）或 task（任務）');
      this.checkNodeDetails(kind, input.details ?? '', input);
      const project = this.repos.nodes.getProject(projectId);
      const parent = input.parentRef
        ? this.repos.nodes.resolveNodeRef(projectId, input.parentRef)
        : input.parentId
          ? this.repos.nodes.resolveNodeRef(projectId, input.parentId)
          : this.repos.nodes.getRootNode(projectId);
      const siblings = this.repos.nodes.listChildren(parent.id);
      const maxPos = siblings.reduce((acc, item) => Math.max(acc, item.position), -1);
      const resolvedDeps = this.resolveDependencyRefs(projectId, input.dependencies ?? []);
      const seq = project.nextNodeSeq;
      const shortCode = `N-${seq}`;
      const now = nowIso();

      this.repos.nodes.saveProject({
        ...project,
        nextNodeSeq: seq + 1,
        revision: project.revision + 1,
        updatedAt: now,
      });

      const node: KumaNode = {
        id: randomUUID(),
        projectId,
        parentId: parent.id,
        shortCode,
        title: input.title.trim(),
        kind,
        labels: normalizeLabels(input.labels),
        executor: input.executor?.trim() ?? '',
        status: input.status ?? 'todo',
        details: input.details ?? '',
        references: input.references ?? [],
        dependencies: resolvedDeps,
        images: [],
        attachments: [],
        gitRefs: [],
        position: maxPos + 1,
        lifecycle: 'active',
        revision: 1,
        createdAt: now,
        updatedAt: now,
      };
      this.repos.nodes.saveNode(node);

      if (input.git) {
        this.applyClientGitToNode(node, input.git, identity);
      }

      this.audit.record({
        identity,
        author: input.author,
        action: 'node.create',
        entityType: 'node',
        entityId: node.id,
        projectId,
        summary: `建立節點 ${node.shortCode}「${node.title}」（父節點 ${parent.shortCode}）${input.checkDetails && input.force ? '；以 --force 略過範本檢查' : ''}`,
      });
      return this.repos.nodes.getNode(node.id);
    });
  }

  updateNode(
    projectId: string,
    nodeRef: string,
    input: {
      revision?: number;
      title?: string;
      kind?: NodeKind;
      labels?: string[];
      executor?: string;
      status?: NodeStatus;
      details?: string;
      references?: string[];
      dependencies?: string[];
      lifecycle?: NodeLifecycle;
      checkDetails?: boolean;
      force?: boolean;
      author?: string;
      git?: ClientGitContext;
    },
    identity: AuthIdentity,
  ): KumaNode {
    return this.repos.db.transaction(() => {
      const existing = this.repos.nodes.resolveNodeRef(projectId, nodeRef);
      if (input.revision !== undefined && existing.revision !== input.revision) {
        throw new AppError(409, `節點 ${existing.shortCode} 已被更新，請重新讀取後再試`);
      }
      const isRoot = existing.parentId === null;
      if (input.kind !== undefined && (isRoot ? input.kind !== 'project' : input.kind === 'project')) {
        throw new AppError(422, isRoot ? '根節點固定是「專案」類型' : '只有根節點能是「專案」類型');
      }
      const nextKind: NodeKind = isRoot ? 'project' : (input.kind ?? existing.kind);
      if (input.details !== undefined || nextKind !== existing.kind) {
        this.checkNodeDetails(nextKind, input.details ?? existing.details, input);
      }
      if (existing.parentId === null && input.lifecycle && input.lifecycle !== 'active') {
        throw new AppError(409, '根節點 N-0 無法個別封存或回收，請改從專案設定封存專案');
      }
      let nextDeps = existing.dependencies;
      if (input.dependencies !== undefined) {
        nextDeps = this.resolveDependencyRefs(projectId, input.dependencies);
        this.assertNoDependencyCycle(projectId, existing.id, nextDeps);
      }

      const now = nowIso();
      const updated: KumaNode = {
        ...existing,
        title: input.title !== undefined ? input.title.trim() : existing.title,
        kind: nextKind,
        labels: input.labels !== undefined ? normalizeLabels(input.labels) : existing.labels,
        executor: input.executor !== undefined ? input.executor.trim() : existing.executor,
        status: input.status ?? existing.status,
        details: input.details !== undefined ? input.details : existing.details,
        references: input.references !== undefined ? input.references : existing.references,
        dependencies: nextDeps,
        lifecycle: input.lifecycle ?? existing.lifecycle,
        revision: existing.revision + 1,
        updatedAt: now,
      };
      this.repos.nodes.saveNode(updated);

      if (input.lifecycle !== undefined && input.lifecycle !== existing.lifecycle) {
        this.cascadeLifecycle(projectId, existing.id, input.lifecycle, now);
      }
      if (input.git) {
        this.applyClientGitToNode(updated, input.git, identity);
      }

      this.audit.record({
        identity,
        author: input.author,
        action: 'node.update',
        entityType: 'node',
        entityId: updated.id,
        projectId,
        summary: `更新節點 ${updated.shortCode}「${updated.title}」${input.checkDetails && input.force ? '；以 --force 略過範本檢查' : ''}`,
      });
      return this.repos.nodes.getNode(updated.id);
    });
  }

  moveNode(
    projectId: string,
    nodeRef: string,
    input: { parentRef: string; position?: number; author?: string; git?: ClientGitContext },
    identity: AuthIdentity,
  ): KumaNode {
    return this.repos.db.transaction(() => {
      const node = this.repos.nodes.resolveNodeRef(projectId, nodeRef);
      if (node.parentId === null) {
        throw new AppError(409, '專案根節點 N-0 無法移動');
      }
      const targetParent = this.repos.nodes.resolveNodeRef(projectId, input.parentRef);
      if (targetParent.id === node.id) {
        throw new AppError(422, '節點不可移動至自己底下');
      }
      const all = this.repos.nodes.listProjectNodes(projectId);
      const byId = new Map(all.map(n => [n.id, n]));
      let ancestor = targetParent.parentId ? byId.get(targetParent.parentId) : undefined;
      while (ancestor) {
        if (ancestor.id === node.id) {
          throw new AppError(422, '不可將節點移動至自己的子孫節點底下（會造成循環）');
        }
        ancestor = ancestor.parentId ? byId.get(ancestor.parentId) : undefined;
      }

      const siblings = this.repos.nodes
        .listChildren(targetParent.id)
        .filter(item => item.id !== node.id)
        .sort(byPosition);
      const insertAt =
        input.position !== undefined ? Math.max(0, Math.min(input.position, siblings.length)) : siblings.length;
      const now = nowIso();
      const moved: KumaNode = {
        ...node,
        parentId: targetParent.id,
        position: insertAt,
        revision: node.revision + 1,
        updatedAt: now,
      };
      siblings.splice(insertAt, 0, moved);
      siblings.forEach((sib, idx) => {
        if (sib.id === moved.id) {
          this.repos.nodes.saveNode({ ...moved, position: idx });
        } else if (sib.position !== idx) {
          this.repos.nodes.saveNode({ ...sib, position: idx, revision: sib.revision + 1, updatedAt: now });
        }
      });

      if (input.git) {
        this.applyClientGitToNode(this.repos.nodes.getNode(moved.id), input.git, identity);
      }

      this.audit.record({
        identity,
        author: input.author,
        action: 'node.move',
        entityType: 'node',
        entityId: moved.id,
        projectId,
        summary: `移動節點 ${moved.shortCode} 至 ${targetParent.shortCode} 底下`,
      });
      return this.repos.nodes.getNode(moved.id);
    });
  }

  /** Browser-only hard delete of a non-root node (CLI never exposes hard delete). */
  deleteNodeHard(projectId: string, nodeRef: string, identity: AuthIdentity): void {
    const node = this.repos.nodes.resolveNodeRef(projectId, nodeRef);
    if (node.parentId === null) throw new AppError(409, '不可直接刪除專案根節點 N-0');
    this.repos.db.transaction(() => {
      this.repos.nodes.deleteNode(node);
      this.audit.record({
        identity,
        action: 'node.delete',
        entityType: 'node',
        entityId: node.id,
        projectId,
        summary: `永久刪除節點 ${node.shortCode}「${node.title}」`,
      });
    });
  }

  /**
   * Records `kn node start`: upserts the active session pointer, captures Git context, transitions `todo` -> `doing`,
   * and returns full node context for the Agent.
   */
  startNode(
    projectId: string,
    nodeRef: string,
    input: { client: string; sessionRef?: string; resumeHint?: string; author?: string; git?: ClientGitContext },
    identity: AuthIdentity,
  ) {
    this.repos.db.transaction(() => {
      let node = this.repos.nodes.resolveNodeRef(projectId, nodeRef);
      const now = nowIso();
      if (node.status === 'todo') {
        node = this.repos.nodes.saveNode({
          ...node,
          status: 'doing',
          revision: node.revision + 1,
          updatedAt: now,
        });
      }
      const cwd = input.git?.cwd || '';
      const existingSession = this.repos.writebacks.findSessionByKey(node.id, identity.member.id, cwd);
      const session: NodeSession = existingSession
        ? {
            ...existingSession,
            client: input.client || existingSession.client,
            ...(input.sessionRef ? { sessionRef: input.sessionRef } : {}),
            ...(input.resumeHint ? { resumeHint: input.resumeHint } : {}),
            ...(input.git?.branch ? { branch: input.git.branch } : {}),
            lastSeenAt: now,
          }
        : {
            id: randomUUID(),
            projectId,
            nodeId: node.id,
            memberId: identity.member.id,
            client: input.client || 'unknown',
            ...(input.sessionRef ? { sessionRef: input.sessionRef } : {}),
            ...(input.resumeHint ? { resumeHint: input.resumeHint } : {}),
            cwd,
            ...(input.git?.branch ? { branch: input.git.branch } : {}),
            startedAt: now,
            lastSeenAt: now,
          };
      this.repos.writebacks.saveSession(session);

      if (input.git) {
        this.applyClientGitToNode(node, input.git, identity);
      }

      this.audit.record({
        identity,
        author: input.author ?? input.client,
        action: 'node.start',
        entityType: 'node',
        entityId: node.id,
        projectId,
        summary: `開始處理節點 ${node.shortCode}（${input.client}${input.git?.branch ? ` · ${input.git.branch}` : ''}）`,
      });
    });

    return this.getNodeContext(projectId, nodeRef);
  }

  /** Links a Git branch, worktree or commit to a node (manual or CLI). */
  linkGit(
    projectId: string,
    nodeRef: string,
    input: {
      kind: 'branch' | 'worktree' | 'commit';
      value: string;
      note?: string;
      author?: string;
      git?: ClientGitContext;
    },
    identity: AuthIdentity,
  ): KumaNode {
    return this.repos.db.transaction(() => {
      const node = this.repos.nodes.resolveNodeRef(projectId, nodeRef);
      const source: 'cli' | 'manual' = identity.via === 'cookie' ? 'manual' : 'cli';
      const updated = this.upsertGitRef(node, {
        kind: input.kind,
        value: input.value.trim(),
        source,
        memberId: identity.member.id,
        ...(input.note ? { note: input.note } : {}),
        addedAt: nowIso(),
      });
      if (input.git) this.applyClientGitToNode(updated, input.git, identity);
      this.audit.record({
        identity,
        author: input.author,
        action: 'node.link-git',
        entityType: 'node',
        entityId: updated.id,
        projectId,
        summary: `關聯 Git ${input.kind}「${input.value}」至 ${updated.shortCode}`,
      });
      return this.repos.nodes.getNode(updated.id);
    });
  }

  /** Refreshes session `lastSeenAt` and appends CLI-reported branch/worktree refs on any CLI write. */
  applyClientGitToNode(node: KumaNode, git: ClientGitContext, identity: AuthIdentity): KumaNode {
    const now = nowIso();
    const existingSession = this.repos.writebacks.findSessionByKey(node.id, identity.member.id, git.cwd);
    if (existingSession) {
      this.repos.writebacks.saveSession({
        ...existingSession,
        ...(git.branch ? { branch: git.branch } : {}),
        lastSeenAt: now,
      });
    }
    let current = node;
    if (git.branch && git.branch !== 'HEAD') {
      current = this.upsertGitRef(current, {
        kind: 'branch',
        value: git.branch,
        source: 'cli',
        memberId: identity.member.id,
        addedAt: now,
      });
    }
    if (git.toplevel && git.isMainWorktree === false) {
      current = this.upsertGitRef(current, {
        kind: 'worktree',
        value: git.toplevel,
        source: 'cli',
        memberId: identity.member.id,
        addedAt: now,
      });
    }
    return current;
  }

  private upsertGitRef(node: KumaNode, ref: NodeGitRef): KumaNode {
    const exists = node.gitRefs.some(item => item.kind === ref.kind && item.value === ref.value);
    if (exists) return node;
    const next: KumaNode = {
      ...node,
      gitRefs: [...node.gitRefs, ref],
      revision: node.revision + 1,
      updatedAt: nowIso(),
    };
    return this.repos.nodes.saveNode(next);
  }

  private resolveDependencyRefs(projectId: string, refs: string[]): string[] {
    const ids = new Set<string>();
    for (const ref of refs) {
      const target = this.repos.nodes.resolveNodeRef(projectId, ref);
      ids.add(target.id);
    }
    return [...ids];
  }

  private assertNoDependencyCycle(projectId: string, nodeId: string, proposedDeps: string[]): void {
    if (proposedDeps.includes(nodeId)) {
      throw new AppError(422, '節點不可依賴自身');
    }
    const nodes = this.repos.nodes.listProjectNodes(projectId);
    const depsMap = new Map<string, string[]>(nodes.map(n => [n.id, n.id === nodeId ? proposedDeps : n.dependencies]));
    const visited = new Set<string>();
    const stack = [...proposedDeps];
    while (stack.length > 0) {
      const current = stack.pop();
      if (!current || visited.has(current)) continue;
      if (current === nodeId) {
        throw new AppError(422, '偵測到循環依賴，請檢查前置節點設定');
      }
      visited.add(current);
      for (const next of depsMap.get(current) ?? []) stack.push(next);
    }
  }

  private cascadeLifecycle(projectId: string, rootId: string, lifecycle: NodeLifecycle, now: string): void {
    const all = this.repos.nodes.listProjectNodes(projectId);
    const queue = [rootId];
    while (queue.length > 0) {
      const parentId = queue.shift();
      for (const child of all) {
        if (child.parentId !== parentId) continue;
        if (child.lifecycle !== lifecycle) {
          this.repos.nodes.saveNode({
            ...child,
            lifecycle,
            revision: child.revision + 1,
            updatedAt: now,
          });
        }
        queue.push(child.id);
      }
    }
  }
}
