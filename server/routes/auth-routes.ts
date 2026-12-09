/**
 * @file Authentication, local browser session bootstrap, 5-minute QR pairing, member and token management routes.
 */
import { Router } from 'express';
import type { AuthSessionSnapshot } from '../../shared/domain/auth.ts';
import {
  createMemberSchema,
  createPairingSchema,
  createTokenSchema,
  redeemPairingSchema,
} from '../../shared/schemas/index.ts';
import type { Services } from '../bootstrap/services.ts';
import { isTrueLoopbackRequest } from '../infra/network.ts';
import { readCookie, SESSION_COOKIE_NAME } from '../domain/auth-service.ts';
import { authenticate, requireParam } from './route-utils.ts';

/** Creates Express router for auth, members, tokens and device pairing. */
export function createAuthRouter(services: Services): Router {
  const router = Router();

  /** Side-effect-free session inspection used by the web client on startup. */
  router.get('/api/auth/session', (req, res) => {
    const port = services.getPort();
    const isLoopback = isTrueLoopbackRequest(req, port);
    const cookieVal = readCookie(req.headers.cookie, SESSION_COOKIE_NAME);
    const cookieAuth = cookieVal ? services.auth.resolveBrowserCookie(cookieVal) : null;
    const remoteEnabled = services.network.getConfig().remoteEnabled;
    if (cookieAuth) {
      const snap: AuthSessionSnapshot = {
        authenticated: true,
        isTrueLoopback: isLoopback,
        hasBrowserCookie: true,
        remoteEnabled,
        member: cookieAuth.member,
      };
      res.json(snap);
      return;
    }
    if (isLoopback) {
      const snap: AuthSessionSnapshot = {
        authenticated: true,
        isTrueLoopback: true,
        hasBrowserCookie: false,
        remoteEnabled,
        member: services.auth.getDefaultOwner(),
      };
      res.json(snap);
      return;
    }
    const snap: AuthSessionSnapshot = {
      authenticated: false,
      isTrueLoopback: false,
      hasBrowserCookie: false,
      remoteEnabled,
    };
    res.json(snap);
  });

  /** Issues an owner HttpOnly browser cookie for true-loopback SPA sessions so GET stays side-effect-free. */
  router.post('/api/auth/local-session', (req, res) => {
    const member = services.auth.issueLocalBrowserCookie(req, res, services.getPort());
    res.json({ authenticated: true, hasBrowserCookie: true, member });
  });

  /** Redeems a 5-minute single-use pairing code (sent from URL `#pair=...` fragment) into a browser cookie. */
  router.post('/api/auth/pair', (req, res) => {
    const body = redeemPairingSchema.parse(req.body);
    const result = services.auth.redeemPairingCode(body.code, res);
    res.json({ authenticated: true, member: result.member, token: result.token });
  });

  /** Verifies current token/loopback identity (used by `kn login` verification). */
  router.get('/api/auth/whoami', (req, res) => {
    const identity = authenticate(req, services);
    res.json({ member: identity.member, via: identity.via, isTrueLoopback: identity.isTrueLoopback });
  });

  router.get('/api/members', (req, res) => {
    const identity = authenticate(req, services);
    services.auth.requireOwner(identity);
    res.json({ members: services.auth.listMembers() });
  });

  router.post('/api/members', (req, res) => {
    const identity = authenticate(req, services);
    services.auth.requireOwner(identity);
    const body = createMemberSchema.parse(req.body);
    const member = services.auth.createMember(body.name, body.role);
    services.audit.record({
      identity,
      action: 'member.create',
      entityType: 'member',
      entityId: member.id,
      summary: `新增成員「${member.name}」(${member.role})`,
    });
    res.status(201).json({ member });
  });

  router.delete('/api/members/:id', (req, res) => {
    const identity = authenticate(req, services);
    services.auth.requireOwner(identity);
    const member = services.auth.disableMember(requireParam(req, 'id'));
    services.audit.record({
      identity,
      action: 'member.disable',
      entityType: 'member',
      entityId: member.id,
      summary: `停用成員「${member.name}」`,
    });
    res.json({ member });
  });

  router.get('/api/tokens', (req, res) => {
    const identity = authenticate(req, services);
    services.auth.requireOwner(identity);
    res.json({ tokens: services.auth.listTokens() });
  });

  router.post('/api/tokens', (req, res) => {
    const identity = authenticate(req, services);
    services.auth.requireOwner(identity);
    const body = createTokenSchema.parse(req.body);
    const issued = services.auth.issueToken(body);
    services.audit.record({
      identity,
      action: 'token.create',
      entityType: 'token',
      entityId: issued.token.id,
      summary: `發放 ${body.kind} 憑證「${body.label}」`,
    });
    res.status(201).json(issued);
  });

  /** Revokes all auto-issued local browser tokens; registered before `/:id` so the literal path wins. */
  router.delete('/api/tokens/loopback', (req, res) => {
    const identity = authenticate(req, services);
    services.auth.requireOwner(identity);
    const count = services.auth.revokeAllLoopbackTokens();
    services.audit.record({
      identity,
      action: 'token.revoke',
      entityType: 'token',
      entityId: 'loopback',
      summary: `撤銷全部本機瀏覽器憑證（${count} 個）`,
    });
    res.json({ revoked: count });
  });

  router.delete('/api/tokens/:id', (req, res) => {
    const identity = authenticate(req, services);
    services.auth.requireOwner(identity);
    const token = services.auth.revokeToken(requireParam(req, 'id'));
    services.audit.record({
      identity,
      action: 'token.revoke',
      entityType: 'token',
      entityId: token.id,
      summary: `撤銷憑證「${token.label}」`,
    });
    res.json({ token });
  });

  router.post('/api/pairings', (req, res) => {
    const identity = authenticate(req, services);
    services.auth.requireOwner(identity);
    const body = createPairingSchema.parse(req.body);
    const pairing = services.auth.createPairingCode({
      memberId: body.memberId,
      label: body.label,
      port: services.getPort(),
      network: services.network.getConfig(),
    });
    res.status(201).json(pairing);
  });

  return router;
}
