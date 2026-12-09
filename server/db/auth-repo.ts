/**
 * @file Repository for members and hashed access tokens; guarantees an initial owner member exists on boot.
 */
import { randomUUID } from 'node:crypto';
import type {
  AccessToken,
  AccessTokenKind,
  AccessTokenOrigin,
  Member,
  MemberRole,
  PublicAccessToken,
} from '../../shared/domain/auth.ts';
import { nowIso } from '../../shared/time.ts';
import { AppError } from '../core/errors.ts';
import type { SqliteDatabase } from './database.ts';

type RawRow = Record<string, unknown>;

function mapMember(row: RawRow): Member {
  return {
    id: String(row.id),
    name: String(row.name),
    role: row.role === 'owner' ? 'owner' : 'member',
    createdAt: String(row.created_at),
    ...(row.disabled_at ? { disabledAt: String(row.disabled_at) } : {}),
  };
}

function mapToken(row: RawRow): AccessToken {
  return {
    id: String(row.id),
    memberId: String(row.member_id),
    kind: row.kind === 'browser' ? 'browser' : 'cli',
    origin: row.origin === 'loopback' ? 'loopback' : 'issued',
    label: String(row.label),
    hash: String(row.hash),
    createdAt: String(row.created_at),
    ...(row.last_used_at ? { lastUsedAt: String(row.last_used_at) } : {}),
  };
}

/** Persistence layer for members and hashed access tokens. */
export class AuthRepo {
  private readonly database: SqliteDatabase;

  constructor(database: SqliteDatabase) {
    this.database = database;
  }

  /** Ensures at least one active owner member exists on fresh database start. */
  ensureDefaultOwner(defaultName = '擁有者'): Member {
    const existing = this.listMembers().find(m => m.role === 'owner' && !m.disabledAt);
    if (existing) return existing;
    return this.createMember(defaultName, 'owner');
  }

  listMembers(): Member[] {
    const rows = this.database.db.prepare('SELECT * FROM members ORDER BY created_at ASC').all() as RawRow[];
    return rows.map(mapMember);
  }

  getMember(id: string): Member {
    const row = this.database.db.prepare('SELECT * FROM members WHERE id = ?').get(id) as RawRow | undefined;
    if (!row) throw new AppError(404, `找不到成員：${id}`);
    return mapMember(row);
  }

  findMember(id: string): Member | undefined {
    const row = this.database.db.prepare('SELECT * FROM members WHERE id = ?').get(id) as RawRow | undefined;
    return row ? mapMember(row) : undefined;
  }

  createMember(name: string, role: MemberRole): Member {
    const member: Member = {
      id: randomUUID(),
      name,
      role,
      createdAt: nowIso(),
    };
    this.database.db
      .prepare('INSERT INTO members (id, name, role, created_at) VALUES (?, ?, ?, ?)')
      .run(member.id, member.name, member.role, member.createdAt);
    return member;
  }

  disableMember(id: string): Member {
    return this.database.transaction(() => {
      const member = this.getMember(id);
      if (member.role === 'owner') {
        const otherOwners = this.listMembers().filter(m => m.role === 'owner' && !m.disabledAt && m.id !== id);
        if (otherOwners.length === 0) throw new AppError(409, '至少必須保留一位啟用中的擁有者');
      }
      const disabledAt = nowIso();
      this.database.db.prepare('UPDATE members SET disabled_at = ? WHERE id = ?').run(disabledAt, id);
      this.database.db.prepare('DELETE FROM access_tokens WHERE member_id = ?').run(id);
      return { ...member, disabledAt };
    });
  }

  insertToken(input: {
    memberId: string;
    kind: AccessTokenKind;
    origin?: AccessTokenOrigin;
    label: string;
    hash: string;
  }): PublicAccessToken {
    const token: AccessToken = {
      id: randomUUID(),
      memberId: input.memberId,
      kind: input.kind,
      origin: input.origin ?? 'issued',
      label: input.label,
      hash: input.hash,
      createdAt: nowIso(),
    };
    this.database.db
      .prepare(
        'INSERT INTO access_tokens (id, member_id, kind, origin, label, hash, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      )
      .run(token.id, token.memberId, token.kind, token.origin, token.label, token.hash, token.createdAt);
    const { hash: _hidden, ...pub } = token;
    return pub;
  }

  findTokenByHash(hash: string): AccessToken | undefined {
    const row = this.database.db.prepare('SELECT * FROM access_tokens WHERE hash = ?').get(hash) as RawRow | undefined;
    return row ? mapToken(row) : undefined;
  }

  touchTokenUsage(id: string): void {
    this.database.db.prepare('UPDATE access_tokens SET last_used_at = ? WHERE id = ?').run(nowIso(), id);
  }

  listPublicTokens(): PublicAccessToken[] {
    const rows = this.database.db.prepare('SELECT * FROM access_tokens ORDER BY created_at DESC').all() as RawRow[];
    return rows.map(row => {
      const { hash: _hidden, ...pub } = mapToken(row);
      return pub;
    });
  }

  revokeToken(id: string): PublicAccessToken {
    const row = this.database.db.prepare('SELECT * FROM access_tokens WHERE id = ?').get(id) as RawRow | undefined;
    if (!row) throw new AppError(404, `找不到存取憑證：${id}`);
    this.database.db.prepare('DELETE FROM access_tokens WHERE id = ?').run(id);
    const { hash: _hidden, ...pub } = mapToken(row);
    return pub;
  }

  /** Deletes loopback-issued tokens whose last use (or creation, if never used) is before `cutoffIso`. */
  deleteIdleLoopbackTokens(cutoffIso: string): number {
    const result = this.database.db
      .prepare("DELETE FROM access_tokens WHERE origin = 'loopback' AND COALESCE(last_used_at, created_at) < ?")
      .run(cutoffIso);
    return Number(result.changes);
  }

  /** Deletes every loopback-issued token; local browsers silently receive a new one on their next page load. */
  deleteAllLoopbackTokens(): number {
    const result = this.database.db.prepare("DELETE FROM access_tokens WHERE origin = 'loopback'").run();
    return Number(result.changes);
  }
}
