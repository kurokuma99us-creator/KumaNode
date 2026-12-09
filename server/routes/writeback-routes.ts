/**
 * @file Agent write-back routes: versioned proposals (plan/review/delivery), browser-only approval decisions,
 * `--wait` long polling, progress logs with blocker resolution, Inbox and audit logs.
 */
import { Router } from 'express';
import type { NodeAttachment } from '../../shared/domain/node.ts';
import {
  addProgressSchema,
  decideProposalSchema,
  submitProposalSchema,
  supersedeProgressSchema,
  withdrawProposalSchema,
} from '../../shared/schemas/index.ts';
import type { Services } from '../bootstrap/services.ts';
import { authenticate, requireParam } from './route-utils.ts';

/** Creates Express router for proposals, long-poll wait, progress logs, Inbox and audit history. */
export function createWritebackRouter(services: Services): Router {
  const router = Router();

  router.post('/api/projects/:id/nodes/:ref/proposals', (req, res) => {
    const identity = authenticate(req, services);
    const body = submitProposalSchema.parse(req.body);
    const rawAttachments = Array.isArray(req.body?.attachments) ? (req.body.attachments as NodeAttachment[]) : [];
    const result = services.proposals.submitProposal(
      requireParam(req, 'id'),
      requireParam(req, 'ref'),
      {
        ...body,
        attachments: rawAttachments,
      },
      identity,
    );
    res.status(201).json(result);
  });

  /** Browser-only decision endpoint (Principle 5: rejects Bearer tokens and cookie-less calls with 403). */
  router.post('/api/proposals/:proposalId/decide', (req, res) => {
    const identity = authenticate(req, services);
    services.auth.requireBrowserDecisionSession(identity);
    const body = decideProposalSchema.parse(req.body);
    const state = body.state as 'approved' | 'changes' | 'rejected';
    const result = services.proposals.decideProposal(
      requireParam(req, 'proposalId'),
      {
        version: body.version,
        state,
        decision: body.decision,
        selections: body.selections,
        author: body.author,
      },
      identity,
    );
    res.json(result);
  });

  /** Submitter withdrawal of the latest pending version (allowed from CLI; it is not an approval decision). */
  router.post('/api/proposals/:proposalId/withdraw', (req, res) => {
    const identity = authenticate(req, services);
    const body = withdrawProposalSchema.parse(req.body ?? {});
    res.json(services.proposals.withdrawProposal(requireParam(req, 'proposalId'), body, identity));
  });

  /** Long-polling wait endpoint for `kn plan/review/deliver --wait` and `kn wait <id>`. */
  router.get('/api/proposals/:proposalId/wait', async (req, res) => {
    authenticate(req, services);
    const timeoutRaw = typeof req.query.timeout === 'string' ? Number(req.query.timeout) : 90;
    const timeoutSec = Number.isFinite(timeoutRaw) ? timeoutRaw : 90;
    const versionRaw = typeof req.query.version === 'string' ? Number(req.query.version) : undefined;
    const version = versionRaw !== undefined && Number.isInteger(versionRaw) ? versionRaw : undefined;
    const controller = new AbortController();
    req.on('close', () => controller.abort());
    const outcome = await services.proposals.waitForDecision(requireParam(req, 'proposalId'), {
      version,
      timeoutSec,
      signal: controller.signal,
    });
    if (res.writableEnded) return;
    res.json(outcome);
  });

  router.post('/api/projects/:id/nodes/:ref/progress', (req, res) => {
    const identity = authenticate(req, services);
    const body = addProgressSchema.parse(req.body);
    const entry = services.proposals.addProgress(requireParam(req, 'id'), requireParam(req, 'ref'), body, identity);
    res.status(201).json({ progress: entry });
  });

  router.post('/api/progress/:progressId/resolve', (req, res) => {
    const identity = authenticate(req, services);
    const author = typeof req.body?.author === 'string' ? req.body.author : undefined;
    const entry = services.proposals.resolveBlocker(requireParam(req, 'progressId'), identity, author);
    res.json({ progress: entry });
  });

  router.post('/api/progress/:progressId/supersede', (req, res) => {
    const identity = authenticate(req, services);
    const body = supersedeProgressSchema.parse(req.body);
    const entry = services.proposals.supersedeProgress(requireParam(req, 'progressId'), body, identity);
    res.json({ progress: entry });
  });

  router.get('/api/inbox', (req, res) => {
    authenticate(req, services);
    const projectId = typeof req.query.projectId === 'string' && req.query.projectId ? req.query.projectId : undefined;
    res.json({ items: services.proposals.listInbox(projectId) });
  });

  router.get('/api/audit', (req, res) => {
    authenticate(req, services);
    const projectId = typeof req.query.projectId === 'string' && req.query.projectId ? req.query.projectId : undefined;
    const limitRaw = typeof req.query.limit === 'string' ? Number(req.query.limit) : 100;
    const limit = Number.isFinite(limitRaw) ? limitRaw : 100;
    res.json({ entries: services.audit.list({ projectId, limit }) });
  });

  return router;
}
