/**
 * @file Append-only audit logging service recording every web and CLI mutation.
 */
import { randomUUID } from 'node:crypto';
import type { AuthIdentity } from '../../shared/domain/auth.ts';
import type { AuditLogEntry } from '../../shared/domain/writeback.ts';
import { nowIso } from '../../shared/time.ts';
import type { Repositories } from '../db/index.ts';

/** Appends and queries audit log records. */
export class AuditService {
  private readonly repos: Repositories;

  constructor(repos: Repositories) {
    this.repos = repos;
  }

  record(input: {
    identity: AuthIdentity;
    via?: 'cli' | 'web';
    author?: string;
    action: string;
    entityType: string;
    entityId: string;
    projectId?: string;
    summary: string;
  }): AuditLogEntry {
    const inferredVia: 'cli' | 'web' = input.via ?? (input.identity.via === 'cookie' ? 'web' : 'cli');
    const entry: AuditLogEntry = {
      id: randomUUID(),
      at: nowIso(),
      memberId: input.identity.member.id,
      via: inferredVia,
      ...(input.author ? { author: input.author } : {}),
      action: input.action,
      entityType: input.entityType,
      entityId: input.entityId,
      ...(input.projectId ? { projectId: input.projectId } : {}),
      summary: input.summary,
    };
    return this.repos.writebacks.insertAudit(entry);
  }

  /** Appends an automatic server-initiated audit record (e.g. rules auto-import from integration branch). */
  recordAuto(input: {
    action: string;
    entityType: string;
    entityId: string;
    projectId?: string;
    author?: string;
    summary: string;
  }): AuditLogEntry {
    const entry: AuditLogEntry = {
      id: randomUUID(),
      at: nowIso(),
      memberId: 'system',
      via: 'auto',
      author: input.author ?? '自動匯入',
      action: input.action,
      entityType: input.entityType,
      entityId: input.entityId,
      ...(input.projectId ? { projectId: input.projectId } : {}),
      summary: input.summary,
    };
    return this.repos.writebacks.insertAudit(entry);
  }

  list(options?: { projectId?: string; limit?: number }): AuditLogEntry[] {
    return this.repos.writebacks.listAudit(options);
  }
}
