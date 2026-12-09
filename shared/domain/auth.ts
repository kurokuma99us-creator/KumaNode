/**
 * @file Member, access token, pairing code and authentication context domain types.
 */

/** Member authorization roles; only owners manage members, tokens, settings and backups. */
export const memberRoles = ['owner', 'member'] as const;
export type MemberRole = (typeof memberRoles)[number];

/** Access token category; approval endpoints reject `cli` tokens with 403. */
export const accessTokenKinds = ['cli', 'browser'] as const;
export type AccessTokenKind = (typeof accessTokenKinds)[number];

/**
 * Who created a token: `issued` = owner issued it explicitly (CLI token or device pairing);
 * `loopback` = auto-issued to a true-loopback browser on SPA bootstrap, pruned once idle and freely re-issued.
 */
export const accessTokenOrigins = ['issued', 'loopback'] as const;
export type AccessTokenOrigin = (typeof accessTokenOrigins)[number];

/** Loopback browser tokens idle longer than this are pruned; a returning local browser silently gets a new one. */
export const LOOPBACK_TOKEN_IDLE_DAYS = 7;

/** Label shown for loopback-issued browser tokens. */
export const LOOPBACK_TOKEN_LABEL = '本機瀏覽器';

/** Registered person using the KumaNode server. */
export type Member = {
  id: string;
  name: string;
  role: MemberRole;
  createdAt: string;
  disabledAt?: string;
};

/** Persisted access token record (plaintext is never stored). */
export type AccessToken = {
  id: string;
  memberId: string;
  kind: AccessTokenKind;
  origin: AccessTokenOrigin;
  label: string;
  hash: string;
  createdAt: string;
  lastUsedAt?: string;
};

/** Access token metadata safe to expose in settings UI (omits hash). */
export type PublicAccessToken = Omit<AccessToken, 'hash'>;

/** One-time pairing code issued by an owner for onboarding a browser device. */
export type PairingCodeResponse = {
  code: string;
  memberId: string;
  memberName: string;
  label: string;
  expiresAt: string;
  urls: string[];
};

/** Resolved identity attached to an authenticated request. */
export type AuthIdentity = {
  member: Member;
  via: 'loopback' | 'cookie' | 'bearer';
  isTrueLoopback: boolean;
  tokenId?: string;
};

/** Bootstrap authentication state returned to the web client. */
export type AuthSessionSnapshot = {
  authenticated: boolean;
  isTrueLoopback: boolean;
  hasBrowserCookie: boolean;
  remoteEnabled: boolean;
  member?: Member;
};
