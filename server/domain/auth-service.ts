/**
 * @file Authentication, member management, 256-bit SHA-256 access tokens, 5-minute single-use pairing codes and
 * browser-only approval enforcement.
 */
import { createHash, randomBytes } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  LOOPBACK_TOKEN_IDLE_DAYS,
  LOOPBACK_TOKEN_LABEL,
  type AccessTokenKind,
  type AccessTokenOrigin,
  type AuthIdentity,
  type Member,
  type MemberRole,
  type PairingCodeResponse,
  type PublicAccessToken,
} from '../../shared/domain/auth.ts';
import type { Repositories } from '../db/index.ts';
import { AppError } from '../core/errors.ts';
import { discoverReachableEndpoints, isTrueLoopbackRequest } from '../infra/network.ts';
import type { NetworkConfig } from '../../shared/domain/platform.ts';

export const SESSION_COOKIE_NAME = 'kn_session';
const PAIRING_TTL_MS = 5 * 60 * 1000;

type PendingPairing = {
  memberId: string;
  label: string;
  expiresAtMs: number;
};

/** Computes SHA-256 hex digest of a plaintext token. */
export function hashToken(plaintext: string): string {
  return createHash('sha256').update(plaintext, 'utf8').digest('hex');
}

function generateSecretToken(): string {
  return randomBytes(32).toString('base64url');
}

/** Parses one cookie value from a raw `Cookie` header string. */
export function readCookie(cookieHeader: string | undefined, name: string): string | undefined {
  if (!cookieHeader) return undefined;
  for (const part of cookieHeader.split(';')) {
    const eq = part.indexOf('=');
    if (eq <= 0) continue;
    const key = part.slice(0, eq).trim();
    if (key === name) {
      return decodeURIComponent(part.slice(eq + 1).trim());
    }
  }
  return undefined;
}

/** Handles members, hashed tokens, pairing codes, request authentication and browser-only decision enforcement. */
export class AuthService {
  private readonly repos: Repositories;
  private readonly pairings = new Map<string, PendingPairing>();

  constructor(repos: Repositories) {
    this.repos = repos;
  }

  getDefaultOwner(): Member {
    return this.repos.auth.ensureDefaultOwner();
  }

  listMembers(): Member[] {
    return this.repos.auth.listMembers();
  }

  listTokens(): PublicAccessToken[] {
    return this.repos.auth.listPublicTokens();
  }

  createMember(name: string, role: MemberRole): Member {
    return this.repos.auth.createMember(name, role);
  }

  disableMember(id: string): Member {
    return this.repos.auth.disableMember(id);
  }

  /** Issues a new 256-bit token; plaintext is returned once and never stored. */
  issueToken(input: { memberId: string; kind: AccessTokenKind; label: string; origin?: AccessTokenOrigin }): {
    token: PublicAccessToken;
    plaintext: string;
  } {
    const member = this.repos.auth.getMember(input.memberId);
    if (member.disabledAt) throw new AppError(409, '此成員已停用，無法發放憑證');
    const plaintext = generateSecretToken();
    const token = this.repos.auth.insertToken({
      memberId: member.id,
      kind: input.kind,
      origin: input.origin ?? 'issued',
      label: input.label,
      hash: hashToken(plaintext),
    });
    return { token, plaintext };
  }

  revokeToken(id: string): PublicAccessToken {
    return this.repos.auth.revokeToken(id);
  }

  /** Revokes every loopback-issued browser token at once (they are re-issued transparently on next local load). */
  revokeAllLoopbackTokens(): number {
    return this.repos.auth.deleteAllLoopbackTokens();
  }

  /**
   * Prunes loopback-issued browser tokens idle for more than {@link LOOPBACK_TOKEN_IDLE_DAYS} days. Each fresh cookie
   * jar on this machine (another browser, a private window, `localhost` vs `127.0.0.1`, cleared cookies) gets its own
   * token, so without pruning they accumulate forever. Losing one costs nothing: a returning local browser simply
   * receives a new cookie on its next page load.
   */
  pruneIdleLoopbackTokens(nowMs = Date.now()): number {
    const cutoff = new Date(nowMs - LOOPBACK_TOKEN_IDLE_DAYS * 24 * 60 * 60 * 1000).toISOString();
    return this.repos.auth.deleteIdleLoopbackTokens(cutoff);
  }

  /** Creates a 5-minute single-use pairing code rendered as `#pair=<code>` QR / URL. */
  createPairingCode(input: {
    memberId: string;
    label: string;
    port: number;
    network: NetworkConfig;
  }): PairingCodeResponse {
    this.pruneExpiredPairings();
    const member = this.repos.auth.getMember(input.memberId);
    if (member.disabledAt) throw new AppError(409, '此成員已停用');
    const code = randomBytes(24).toString('base64url');
    const expiresAtMs = Date.now() + PAIRING_TTL_MS;
    this.pairings.set(code, { memberId: member.id, label: input.label, expiresAtMs });
    const endpoints = discoverReachableEndpoints(input.port, input.network);
    return {
      code,
      memberId: member.id,
      memberName: member.name,
      label: input.label,
      expiresAt: new Date(expiresAtMs).toISOString(),
      urls: endpoints.map(ep => `${ep.url}/#pair=${encodeURIComponent(code)}`),
    };
  }

  /** Redeems a single-use pairing code into a browser HttpOnly cookie token. */
  redeemPairingCode(code: string, response: ServerResponse): { member: Member; token: PublicAccessToken } {
    this.pruneExpiredPairings();
    const pending = this.pairings.get(code);
    if (!pending) throw new AppError(401, '配對碼無效、已使用或已過期');
    this.pairings.delete(code);
    if (pending.expiresAtMs < Date.now()) {
      throw new AppError(401, '配對碼已過期，請重新產生');
    }
    const member = this.repos.auth.getMember(pending.memberId);
    if (member.disabledAt) throw new AppError(403, '此成員已停用');
    const { token, plaintext } = this.issueToken({
      memberId: member.id,
      kind: 'browser',
      label: pending.label,
    });
    this.writeSessionCookie(response, plaintext);
    return { member, token };
  }

  /** Issues or reuses an owner browser cookie on true-loopback SPA bootstrap (keeps GET side-effect-free). */
  issueLocalBrowserCookie(request: IncomingMessage, response: ServerResponse, serverPort: number): Member {
    if (!isTrueLoopbackRequest(request, serverPort)) {
      throw new AppError(403, '僅限本機連線自動建立瀏覽器工作階段');
    }
    if (request.headers.authorization) {
      throw new AppError(403, '此端點僅供瀏覽器使用');
    }
    const existingCookie = readCookie(request.headers.cookie, SESSION_COOKIE_NAME);
    if (existingCookie) {
      const existing = this.resolveBrowserCookie(existingCookie);
      if (existing) return existing.member;
    }
    this.pruneIdleLoopbackTokens();
    const owner = this.getDefaultOwner();
    const { plaintext } = this.issueToken({
      memberId: owner.id,
      kind: 'browser',
      origin: 'loopback',
      label: LOOPBACK_TOKEN_LABEL,
    });
    this.writeSessionCookie(response, plaintext);
    return owner;
  }

  writeSessionCookie(response: ServerResponse, plaintext: string): void {
    const value = `${SESSION_COOKIE_NAME}=${encodeURIComponent(plaintext)}; HttpOnly; SameSite=Lax; Path=/; Max-Age=31536000`;
    response.setHeader('Set-Cookie', value);
  }

  /** Resolves a browser cookie token strictly requiring `kind === 'browser'`, active token and active member. */
  resolveBrowserCookie(plaintext: string): { member: Member; tokenId: string } | null {
    const token = this.repos.auth.findTokenByHash(hashToken(plaintext));
    if (token?.kind !== 'browser') return null;
    const member = this.repos.auth.findMember(token.memberId);
    if (!member || member.disabledAt) return null;
    this.repos.auth.touchTokenUsage(token.id);
    return { member, tokenId: token.id };
  }

  /** Resolves a Bearer token for CLI authentication. */
  resolveBearerToken(plaintext: string): { member: Member; tokenId: string } | null {
    const token = this.repos.auth.findTokenByHash(hashToken(plaintext));
    if (!token) return null;
    const member = this.repos.auth.findMember(token.memberId);
    if (!member || member.disabledAt) return null;
    this.repos.auth.touchTokenUsage(token.id);
    return { member, tokenId: token.id };
  }

  /**
   * Authenticates an incoming HTTP request using the single unified solo+team path:
   * - If `Authorization: Bearer <t>` is present, verify token (`via: 'bearer'`).
   * - Else if valid browser `kn_session` cookie is present, verify cookie (`via: 'cookie'`).
   * - Else if request is true loopback, grant owner identity (`via: 'loopback'`).
   * - Otherwise reject with 401.
   */
  authenticateRequest(request: IncomingMessage, serverPort: number): AuthIdentity {
    const isLoopback = isTrueLoopbackRequest(request, serverPort);
    const authHeader = request.headers.authorization;
    if (authHeader) {
      const match = /^Bearer\s+(.+)$/i.exec(authHeader.trim());
      if (!match?.[1]) throw new AppError(401, '無效的 Authorization 標頭');
      const resolved = this.resolveBearerToken(match[1].trim());
      if (!resolved) throw new AppError(401, '存取憑證無效或已撤銷');
      return { member: resolved.member, via: 'bearer', isTrueLoopback: isLoopback, tokenId: resolved.tokenId };
    }

    const cookieValue = readCookie(request.headers.cookie, SESSION_COOKIE_NAME);
    if (cookieValue) {
      const resolved = this.resolveBrowserCookie(cookieValue);
      if (resolved) {
        return { member: resolved.member, via: 'cookie', isTrueLoopback: isLoopback, tokenId: resolved.tokenId };
      }
      if (!isLoopback) {
        throw new AppError(401, '瀏覽器登入已失效或已撤銷，請重新配對');
      }
    }

    if (isLoopback) {
      return { member: this.getDefaultOwner(), via: 'loopback', isTrueLoopback: true };
    }

    throw new AppError(401, '需要登入或提供存取憑證');
  }

  /** Enforces owner role for member/token/settings/backup operations. */
  requireOwner(identity: AuthIdentity): void {
    if (identity.member.role !== 'owner') {
      throw new AppError(403, '此操作僅限擁有者執行');
    }
  }

  /**
   * Enforces Principle 5: human decisions (approve/changes/reject) require a valid browser HttpOnly cookie.
   * Rejects CLI Bearer tokens and cookie-less requests (even on loopback) with 403.
   */
  requireBrowserDecisionSession(identity: AuthIdentity): void {
    if (identity.via !== 'cookie') {
      throw new AppError(403, '核准、退回與驗收僅能在瀏覽器中由使用者操作，CLI 不可呼叫審批端點');
    }
  }

  private pruneExpiredPairings(): void {
    const now = Date.now();
    for (const [code, item] of this.pairings) {
      if (item.expiresAtMs < now) this.pairings.delete(code);
    }
  }
}
