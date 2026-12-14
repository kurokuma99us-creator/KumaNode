/**
 * @file Repository for proposals (plan/review/delivery), progress logs, active node sessions, demo publishes and audit logs.
 */
import type { DemoPublish } from '../../shared/domain/demo.ts';
import type { NodeSession } from '../../shared/domain/node.ts';
import type {
  AuditLogEntry,
  NodeProgress,
  NodeProposal,
  ProgressKind,
  ProposalKind,
  ProposalVersion,
} from '../../shared/domain/writeback.ts';
import { AppError } from '../core/errors.ts';
import type { SqliteDatabase } from './database.ts';
import type { WorkspaceBus } from './workspace-bus.ts';

type RawRow = Record<string, unknown>;

function parseVersions(raw: unknown): ProposalVersion[] {
  if (typeof raw !== 'string' || !raw.trim()) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as ProposalVersion[]) : [];
  } catch {
    return [];
  }
}

function mapProposal(row: RawRow): NodeProposal {
  return {
    id: String(row.id),
    projectId: String(row.project_id),
    nodeId: String(row.node_id),
    kind: String(row.kind) as ProposalKind,
    title: String(row.title),
    versions: parseVersions(row.versions_json),
    revision: Number(row.revision ?? 1),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

function mapProgress(row: RawRow): NodeProgress {
  return {
    id: String(row.id),
    projectId: String(row.project_id),
    nodeId: String(row.node_id),
    memberId: String(row.member_id),
    kind: String(row.kind) as ProgressKind,
    text: String(row.text),
    ...(row.commit_sha ? { commit: String(row.commit_sha) } : {}),
    ...(row.author ? { author: String(row.author) } : {}),
    byAgent: Number(row.by_agent ?? 1) === 1,
    createdAt: String(row.created_at),
    ...(row.resolved_at ? { resolvedAt: String(row.resolved_at) } : {}),
    ...(row.resolved_by ? { resolvedBy: String(row.resolved_by) } : {}),
    ...(row.superseded_at ? { supersededAt: String(row.superseded_at) } : {}),
    ...(row.superseded_by ? { supersededBy: String(row.superseded_by) } : {}),
    ...(row.supersede_reason ? { supersedeReason: String(row.supersede_reason) } : {}),
  };
}

function mapSession(row: RawRow): NodeSession {
  return {
    id: String(row.id),
    projectId: String(row.project_id),
    nodeId: String(row.node_id),
    memberId: String(row.member_id),
    client: String(row.client),
    ...(row.session_ref ? { sessionRef: String(row.session_ref) } : {}),
    ...(row.resume_hint ? { resumeHint: String(row.resume_hint) } : {}),
    cwd: String(row.cwd),
    ...(row.branch ? { branch: String(row.branch) } : {}),
    startedAt: String(row.started_at),
    lastSeenAt: String(row.last_seen_at),
  };
}

function mapDemo(row: RawRow): DemoPublish {
  return {
    id: String(row.id),
    projectId: String(row.project_id),
    ...(row.node_id ? { nodeId: String(row.node_id) } : {}),
    ...(row.label ? { label: String(row.label) } : {}),
    commit: String(row.commit_sha ?? ''),
    branch: String(row.branch ?? ''),
    dirty: Number(row.dirty ?? 0) === 1,
    entry: String(row.entry ?? 'index.html'),
    fileCount: Number(row.file_count ?? 0),
    bytes: Number(row.bytes ?? 0),
    memberId: String(row.member_id),
    createdAt: String(row.created_at),
  };
}

function mapAudit(row: RawRow): AuditLogEntry {
  return {
    id: String(row.id),
    at: String(row.at),
    memberId: String(row.member_id),
    via: row.via === 'cli' ? 'cli' : row.via === 'auto' ? 'auto' : 'web',
    ...(row.author ? { author: String(row.author) } : {}),
    action: String(row.action),
    entityType: String(row.entity_type),
    entityId: String(row.entity_id),
    ...(row.project_id ? { projectId: String(row.project_id) } : {}),
    summary: String(row.summary),
  };
}

/** Persistence layer for proposals, progress logs, sessions, demo publishes and audit logs. */
export class WritebackRepo {
  private readonly database: SqliteDatabase;
  private readonly bus: WorkspaceBus;

  constructor(database: SqliteDatabase, bus: WorkspaceBus) {
    this.database = database;
    this.bus = bus;
  }

  listAllProposals(): NodeProposal[] {
    const rows = this.database.db.prepare('SELECT * FROM proposals ORDER BY updated_at DESC').all() as RawRow[];
    return rows.map(row => this.toProposal(row));
  }

  listNodeProposals(nodeId: string): NodeProposal[] {
    const rows = this.database.db
      .prepare('SELECT * FROM proposals WHERE node_id = ? ORDER BY updated_at DESC')
      .all(nodeId) as RawRow[];
    return rows.map(row => this.toProposal(row));
  }

  findProposal(id: string): NodeProposal | undefined {
    const row = this.database.db.prepare('SELECT * FROM proposals WHERE id = ?').get(id) as RawRow | undefined;
    return row ? this.toProposal(row) : undefined;
  }

  getProposal(id: string): NodeProposal {
    const proposal = this.findProposal(id);
    if (!proposal) throw new AppError(404, `找不到提案：${id}`);
    return proposal;
  }

  saveProposal(proposal: NodeProposal): NodeProposal {
    this.database.db
      .prepare(
        `INSERT INTO proposals (id, project_id, node_id, kind, title, versions_json, revision, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           title = excluded.title,
           versions_json = excluded.versions_json,
           revision = excluded.revision,
           updated_at = excluded.updated_at`,
      )
      .run(
        proposal.id,
        proposal.projectId,
        proposal.nodeId,
        proposal.kind,
        proposal.title,
        JSON.stringify(proposal.versions),
        proposal.revision,
        proposal.createdAt,
        proposal.updatedAt,
      );
    this.bus.queuePatch({ kind: 'proposal', proposal });
    return proposal;
  }

  listAllProgress(): NodeProgress[] {
    const rows = this.database.db.prepare('SELECT * FROM progress_logs ORDER BY created_at ASC').all() as RawRow[];
    return rows.map(mapProgress);
  }

  listNodeProgress(nodeId: string): NodeProgress[] {
    const rows = this.database.db
      .prepare('SELECT * FROM progress_logs WHERE node_id = ? ORDER BY created_at ASC')
      .all(nodeId) as RawRow[];
    return rows.map(mapProgress);
  }

  getProgress(id: string): NodeProgress {
    const row = this.database.db.prepare('SELECT * FROM progress_logs WHERE id = ?').get(id) as RawRow | undefined;
    if (!row) throw new AppError(404, `找不到進展紀錄：${id}`);
    return mapProgress(row);
  }

  saveProgress(entry: NodeProgress): NodeProgress {
    this.database.db
      .prepare(
        `INSERT INTO progress_logs (
          id, project_id, node_id, member_id, kind, text, commit_sha, author, by_agent, created_at, resolved_at, resolved_by,
          superseded_at, superseded_by, supersede_reason
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          resolved_at = excluded.resolved_at,
          resolved_by = excluded.resolved_by,
          superseded_at = excluded.superseded_at,
          superseded_by = excluded.superseded_by,
          supersede_reason = excluded.supersede_reason`,
      )
      .run(
        entry.id,
        entry.projectId,
        entry.nodeId,
        entry.memberId,
        entry.kind,
        entry.text,
        entry.commit ?? null,
        entry.author ?? null,
        entry.byAgent ? 1 : 0,
        entry.createdAt,
        entry.resolvedAt ?? null,
        entry.resolvedBy ?? null,
        entry.supersededAt ?? null,
        entry.supersededBy ?? null,
        entry.supersedeReason ?? null,
      );
    this.bus.queuePatch({ kind: 'progress', progress: entry });
    return entry;
  }

  listAllSessions(): NodeSession[] {
    const rows = this.database.db.prepare('SELECT * FROM node_sessions ORDER BY last_seen_at DESC').all() as RawRow[];
    return rows.map(mapSession);
  }

  listNodeSessions(nodeId: string): NodeSession[] {
    const rows = this.database.db
      .prepare('SELECT * FROM node_sessions WHERE node_id = ? ORDER BY last_seen_at DESC')
      .all(nodeId) as RawRow[];
    return rows.map(mapSession);
  }

  findSessionByKey(nodeId: string, memberId: string, cwd: string): NodeSession | undefined {
    const row = this.database.db
      .prepare('SELECT * FROM node_sessions WHERE node_id = ? AND member_id = ? AND cwd = ? LIMIT 1')
      .get(nodeId, memberId, cwd) as RawRow | undefined;
    return row ? mapSession(row) : undefined;
  }

  saveSession(session: NodeSession): NodeSession {
    this.database.db
      .prepare(
        `INSERT INTO node_sessions (
          id, project_id, node_id, member_id, client, session_ref, resume_hint, cwd, branch, started_at, last_seen_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          client = excluded.client,
          session_ref = COALESCE(excluded.session_ref, node_sessions.session_ref),
          resume_hint = COALESCE(excluded.resume_hint, node_sessions.resume_hint),
          branch = COALESCE(excluded.branch, node_sessions.branch),
          last_seen_at = excluded.last_seen_at`,
      )
      .run(
        session.id,
        session.projectId,
        session.nodeId,
        session.memberId,
        session.client,
        session.sessionRef ?? null,
        session.resumeHint ?? null,
        session.cwd,
        session.branch ?? null,
        session.startedAt,
        session.lastSeenAt,
      );
    this.bus.queuePatch({ kind: 'session', session });
    return session;
  }

  listAllDemos(): DemoPublish[] {
    const rows = this.database.db.prepare('SELECT * FROM demo_publishes ORDER BY created_at DESC').all() as RawRow[];
    return rows.map(mapDemo);
  }

  listProjectDemos(projectId: string): DemoPublish[] {
    const rows = this.database.db
      .prepare('SELECT * FROM demo_publishes WHERE project_id = ? ORDER BY created_at DESC')
      .all(projectId) as RawRow[];
    return rows.map(mapDemo);
  }

  /** Newest Demo of the project whose id (e.g. `0e4db9db-7fe`) appears in the given texts. */
  findMentionedDemo(projectId: string, texts: (string | undefined)[]): DemoPublish | undefined {
    const ids = new Set<string>();
    for (const text of texts) {
      for (const match of (text ?? '').matchAll(/(?<![0-9a-f-])[0-9a-f]{8}-[0-9a-f]{3}(?![0-9a-f-])/gi)) {
        ids.add(match[0].toLowerCase());
      }
    }
    let newest: DemoPublish | undefined;
    for (const id of ids) {
      const publish = this.findDemo(id);
      if (publish?.projectId === projectId && (!newest || publish.createdAt > newest.createdAt)) newest = publish;
    }
    return newest;
  }

  /** Maps a row; versions that only name their Demo in the text get it linked so KN shows the Demo buttons. */
  private toProposal(row: RawRow): NodeProposal {
    const proposal = mapProposal(row);
    for (const version of proposal.versions) {
      if (version.demoPublishId) continue;
      const demo = this.findMentionedDemo(proposal.projectId, [version.summary, version.content, version.evidence]);
      if (demo) version.demoPublishId = demo.id;
    }
    return proposal;
  }

  findDemo(id: string): DemoPublish | undefined {
    const row = this.database.db.prepare('SELECT * FROM demo_publishes WHERE id = ?').get(id) as RawRow | undefined;
    return row ? mapDemo(row) : undefined;
  }

  insertDemo(publish: DemoPublish): DemoPublish {
    this.database.db
      .prepare(
        `INSERT INTO demo_publishes (
          id, project_id, node_id, label, commit_sha, branch, dirty, entry, file_count, bytes, member_id, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        publish.id,
        publish.projectId,
        publish.nodeId ?? null,
        publish.label ?? null,
        publish.commit,
        publish.branch,
        publish.dirty ? 1 : 0,
        publish.entry,
        publish.fileCount,
        publish.bytes,
        publish.memberId,
        publish.createdAt,
      );
    this.bus.queuePatch({ kind: 'demo', publish });
    return publish;
  }

  deleteDemo(projectId: string, publishId: string): void {
    this.database.db.prepare('DELETE FROM demo_publishes WHERE id = ?').run(publishId);
    this.bus.queuePatch({ kind: 'demo-delete', projectId, publishId });
  }

  insertAudit(entry: AuditLogEntry): AuditLogEntry {
    this.database.db
      .prepare(
        `INSERT INTO audit_logs (id, at, member_id, via, author, action, entity_type, entity_id, project_id, summary)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        entry.id,
        entry.at,
        entry.memberId,
        entry.via,
        entry.author ?? null,
        entry.action,
        entry.entityType,
        entry.entityId,
        entry.projectId ?? null,
        entry.summary,
      );
    this.bus.queuePatch({ kind: 'audit', entry });
    return entry;
  }

  listAudit(options?: { projectId?: string; limit?: number }): AuditLogEntry[] {
    const limit = Math.min(Math.max(options?.limit ?? 100, 1), 500);
    if (options?.projectId) {
      const rows = this.database.db
        .prepare('SELECT * FROM audit_logs WHERE project_id = ? ORDER BY at DESC LIMIT ?')
        .all(options.projectId, limit) as RawRow[];
      return rows.map(mapAudit);
    }
    const rows = this.database.db.prepare('SELECT * FROM audit_logs ORDER BY at DESC LIMIT ?').all(limit) as RawRow[];
    return rows.map(mapAudit);
  }
}
