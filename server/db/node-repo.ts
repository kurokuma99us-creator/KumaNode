/**
 * @file Repository for projects and the unlimited-depth unified node tree.
 */
import type {
  KumaNode,
  NodeAttachment,
  NodeGitRef,
  NodeKind,
  NodeLifecycle,
  NodeStatus,
  Project,
  ProjectKind,
  ProjectLifecycle,
} from '../../shared/domain/node.ts';
import { projectKinds } from '../../shared/domain/node.ts';
import { AppError } from '../core/errors.ts';
import { localPathBase, resolveStoredLocalPath, toStoredLocalPath } from '../infra/local-path.ts';
import type { SqliteDatabase } from './database.ts';
import type { WorkspaceBus } from './workspace-bus.ts';

type RawRow = Record<string, unknown>;

function parseJsonArray<T>(raw: unknown): T[] {
  if (typeof raw !== 'string' || !raw.trim()) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return [];
  }
}

function parseProjectKind(raw: unknown): ProjectKind {
  const value = String(raw ?? '');
  return (projectKinds as readonly string[]).includes(value) ? (value as ProjectKind) : 'general';
}

function parseNodeKind(raw: unknown, parentId: unknown): NodeKind {
  if (parentId === null || parentId === undefined) return 'project';
  const value = String(raw ?? '');
  return value === 'group' || value === 'task' ? value : 'task';
}

function mapProject(row: RawRow, localPathRoot: string): Project {
  return {
    id: String(row.id),
    kind: parseProjectKind(row.kind),
    localPath: resolveStoredLocalPath(String(row.local_path ?? ''), localPathRoot),
    remoteUrl: String(row.remote_url ?? ''),
    integrationBranch: String(row.integration_branch ?? 'main'),
    commitUrlTemplate: String(row.commit_url_template ?? ''),
    demoPort: Number(row.demo_port),
    nextNodeSeq: Number(row.next_node_seq ?? 1),
    lifecycle: row.lifecycle === 'archived' ? 'archived' : ('active' as ProjectLifecycle),
    revision: Number(row.revision ?? 1),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

function mapNode(row: RawRow): KumaNode {
  return {
    id: String(row.id),
    projectId: String(row.project_id),
    parentId: row.parent_id === null || row.parent_id === undefined ? null : String(row.parent_id),
    shortCode: String(row.short_code),
    title: String(row.title),
    kind: parseNodeKind(row.kind, row.parent_id),
    labels: parseJsonArray<string>(row.labels_json),
    executor: String(row.executor ?? ''),
    status: String(row.status) as NodeStatus,
    details: String(row.details ?? ''),
    references: parseJsonArray<string>(row.references_json),
    dependencies: parseJsonArray<string>(row.dependencies_json),
    images: parseJsonArray<NodeAttachment>(row.images_json),
    attachments: parseJsonArray<NodeAttachment>(row.attachments_json),
    gitRefs: parseJsonArray<NodeGitRef>(row.git_refs_json),
    position: Number(row.position ?? 0),
    lifecycle: String(row.lifecycle ?? 'active') as NodeLifecycle,
    revision: Number(row.revision ?? 1),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

/** Persistence layer for projects and unified nodes. */
export class NodeRepo {
  private readonly database: SqliteDatabase;
  private readonly bus: WorkspaceBus;
  /** KN root that relative `localPath` values are stored against (see `server/infra/local-path.ts`). */
  private readonly localPathRoot: string;

  constructor(database: SqliteDatabase, bus: WorkspaceBus) {
    this.database = database;
    this.bus = bus;
    this.localPathRoot = localPathBase(database.dataDirectory);
    this.migrateLocalPathsToStoredForm();
  }

  /** Rewrites legacy absolute `localPath` values into the portable stored form (no revision bump, no patch). */
  private migrateLocalPathsToStoredForm(): void {
    const hasProjects = this.database.db
      .prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'projects'")
      .get();
    if (!hasProjects) return;
    const rows = this.database.db.prepare('SELECT id, local_path FROM projects').all() as RawRow[];
    for (const row of rows) {
      const current = String(row.local_path ?? '');
      const stored = toStoredLocalPath(resolveStoredLocalPath(current, this.localPathRoot), this.localPathRoot);
      if (stored !== current) {
        this.database.db.prepare('UPDATE projects SET local_path = ? WHERE id = ?').run(stored, String(row.id));
      }
    }
  }

  listProjects(): Project[] {
    const rows = this.database.db.prepare('SELECT * FROM projects ORDER BY created_at ASC').all() as RawRow[];
    return rows.map(row => mapProject(row, this.localPathRoot));
  }

  findProject(id: string): Project | undefined {
    const row = this.database.db.prepare('SELECT * FROM projects WHERE id = ?').get(id) as RawRow | undefined;
    return row ? mapProject(row, this.localPathRoot) : undefined;
  }

  getProject(id: string): Project {
    const project = this.findProject(id);
    if (!project) throw new AppError(404, `找不到專案：${id}`);
    return project;
  }

  saveProject(input: Project): Project {
    const storedLocalPath = toStoredLocalPath(input.localPath, this.localPathRoot);
    const project: Project = { ...input, localPath: resolveStoredLocalPath(storedLocalPath, this.localPathRoot) };
    this.database.db
      .prepare(
        `INSERT INTO projects (
          id, kind, local_path, remote_url, integration_branch, commit_url_template,
          demo_port, next_node_seq, lifecycle, revision, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          kind = excluded.kind,
          local_path = excluded.local_path,
          remote_url = excluded.remote_url,
          integration_branch = excluded.integration_branch,
          commit_url_template = excluded.commit_url_template,
          demo_port = excluded.demo_port,
          next_node_seq = excluded.next_node_seq,
          lifecycle = excluded.lifecycle,
          revision = excluded.revision,
          updated_at = excluded.updated_at`,
      )
      .run(
        project.id,
        project.kind,
        storedLocalPath,
        project.remoteUrl,
        project.integrationBranch,
        project.commitUrlTemplate,
        project.demoPort,
        project.nextNodeSeq,
        project.lifecycle,
        project.revision,
        project.createdAt,
        project.updatedAt,
      );
    this.bus.queuePatch({ kind: 'project', project });
    return project;
  }

  deleteProject(projectId: string): void {
    this.getProject(projectId);
    this.database.db.prepare('DELETE FROM projects WHERE id = ?').run(projectId);
    this.database.db.prepare('DELETE FROM rule_files WHERE scope = ?').run(`project:${projectId}`);
    this.database.db.prepare('DELETE FROM settings WHERE key = ?').run(`rules:seeded:project:${projectId}`);
    this.database.db.prepare('DELETE FROM settings WHERE key = ?').run(`rules:sync:project:${projectId}`);
    this.bus.queuePatch({ kind: 'project-delete', projectId });
  }

  listAllNodes(): KumaNode[] {
    const rows = this.database.db
      .prepare('SELECT * FROM nodes ORDER BY position ASC, created_at ASC')
      .all() as RawRow[];
    return rows.map(mapNode);
  }

  listProjectNodes(projectId: string): KumaNode[] {
    const rows = this.database.db
      .prepare('SELECT * FROM nodes WHERE project_id = ? ORDER BY position ASC, created_at ASC')
      .all(projectId) as RawRow[];
    return rows.map(mapNode);
  }

  findNode(id: string): KumaNode | undefined {
    const row = this.database.db.prepare('SELECT * FROM nodes WHERE id = ?').get(id) as RawRow | undefined;
    return row ? mapNode(row) : undefined;
  }

  getNode(id: string): KumaNode {
    const node = this.findNode(id);
    if (!node) throw new AppError(404, `找不到節點：${id}`);
    return node;
  }

  findRootNode(projectId: string): KumaNode | undefined {
    const row = this.database.db
      .prepare('SELECT * FROM nodes WHERE project_id = ? AND parent_id IS NULL LIMIT 1')
      .get(projectId) as RawRow | undefined;
    return row ? mapNode(row) : undefined;
  }

  getRootNode(projectId: string): KumaNode {
    const root = this.findRootNode(projectId);
    if (!root) throw new AppError(404, `找不到專案根節點：${projectId}`);
    return root;
  }

  /** Resolves a node by UUID or case-insensitive shortCode (`N-0`, `N-12`) within a project. */
  resolveNodeRef(projectId: string, ref: string): KumaNode {
    const trimmed = ref.trim();
    const byId = this.findNode(trimmed);
    if (byId && byId.projectId === projectId) return byId;
    const normalizedCode = trimmed.toUpperCase();
    const row = this.database.db
      .prepare('SELECT * FROM nodes WHERE project_id = ? AND UPPER(short_code) = ?')
      .get(projectId, normalizedCode) as RawRow | undefined;
    if (!row) throw new AppError(404, `在專案中找不到節點：${ref}`);
    return mapNode(row);
  }

  listChildren(parentId: string): KumaNode[] {
    const rows = this.database.db
      .prepare('SELECT * FROM nodes WHERE parent_id = ? ORDER BY position ASC, created_at ASC')
      .all(parentId) as RawRow[];
    return rows.map(mapNode);
  }

  saveNode(node: KumaNode): KumaNode {
    this.database.db
      .prepare(
        `INSERT INTO nodes (
          id, project_id, parent_id, short_code, title, kind, labels_json, executor, status, details,
          references_json, dependencies_json, images_json, attachments_json, git_refs_json,
          position, lifecycle, revision, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          parent_id = excluded.parent_id,
          title = excluded.title,
          kind = excluded.kind,
          labels_json = excluded.labels_json,
          executor = excluded.executor,
          status = excluded.status,
          details = excluded.details,
          references_json = excluded.references_json,
          dependencies_json = excluded.dependencies_json,
          images_json = excluded.images_json,
          attachments_json = excluded.attachments_json,
          git_refs_json = excluded.git_refs_json,
          position = excluded.position,
          lifecycle = excluded.lifecycle,
          revision = excluded.revision,
          updated_at = excluded.updated_at`,
      )
      .run(
        node.id,
        node.projectId,
        node.parentId,
        node.shortCode,
        node.title,
        node.parentId === null ? 'project' : node.kind,
        JSON.stringify(node.labels ?? []),
        node.executor ?? '',
        node.status,
        node.details,
        JSON.stringify(node.references),
        JSON.stringify(node.dependencies),
        JSON.stringify(node.images),
        JSON.stringify(node.attachments),
        JSON.stringify(node.gitRefs),
        node.position,
        node.lifecycle,
        node.revision,
        node.createdAt,
        node.updatedAt,
      );
    this.bus.queuePatch({ kind: 'node', node });
    if (node.parentId) this.rollupGroupStatus(node.parentId);
    return node;
  }

  /**
   * Keeps a group's status in step with its children: a 待辦 group with any started or finished child becomes 進行中,
   * and a 已完成 group that gains an unfinished child reopens to 進行中. Groups are never closed here; that stays with the
   * group's own delivery (milestone acceptance). Saving the parent recurses up the tree.
   */
  rollupGroupStatus(groupId: string): void {
    const group = this.findNode(groupId);
    if (group?.kind !== 'group' || group.lifecycle !== 'active') return;
    const children = this.listChildren(group.id).filter(c => c.lifecycle === 'active');
    const reopen = group.status === 'done' && children.some(c => c.status !== 'done');
    const start = group.status === 'todo' && children.some(c => c.status !== 'todo');
    if (!reopen && !start) return;
    this.saveNode({ ...group, status: 'doing', revision: group.revision + 1, updatedAt: new Date().toISOString() });
  }

  /** Runs {@link rollupGroupStatus} for every group that has children (startup repair of stale statuses). */
  rollupAllGroupStatuses(): void {
    const parents = new Set(this.listAllNodes().flatMap(n => (n.parentId ? [n.parentId] : [])));
    for (const id of parents) this.rollupGroupStatus(id);
  }

  deleteNode(node: KumaNode): void {
    this.database.db.prepare('DELETE FROM nodes WHERE id = ?').run(node.id);
    this.bus.queuePatch({ kind: 'node-delete', projectId: node.projectId, nodeId: node.id });
  }
}
