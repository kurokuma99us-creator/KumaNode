/**
 * @file Unified versioned proposal engine (plan/review/delivery), long-polling `--wait` registry,
 * progress log with blocker auto-transitions and cross-project Inbox aggregation.
 */
import { randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { formatProposalDecisionFeedback } from '../../shared/copy-format.ts';
import type { AuthIdentity } from '../../shared/domain/auth.ts';
import type { ClientGitContext, KumaNode, NodeAttachment } from '../../shared/domain/node.ts';
import type {
  DecisionState,
  DeliveryArtifact,
  InboxItem,
  NodeProgress,
  NodeProposal,
  ProgressKind,
  ProposalChoice,
  ProposalDocument,
  ProposalKind,
  ProposalVersion,
} from '../../shared/domain/writeback.ts';
import { proposalKindNames, proposalStateNames } from '../../shared/domain/writeback.ts';
import { validateSelections } from '../../shared/proposal-choices.ts';
import { normalizeProposalDisplay, normalizeProposalSubmission } from '../../shared/proposal-format.ts';
import { nowIso } from '../../shared/time.ts';
import { AppError } from '../core/errors.ts';
import type { Repositories } from '../db/index.ts';
import type { AuditService } from './audit-service.ts';
import type { ProjectNodeService } from './project-node-service.ts';

type DecisionEvent = {
  proposalId: string;
  version: number;
};

/** Handles proposals, browser-only decisions, long-poll waiting, progress logs and Inbox queries. */
export class ProposalService {
  private readonly repos: Repositories;
  private readonly nodes: ProjectNodeService;
  private readonly audit: AuditService;
  private readonly decisionEvents = new EventEmitter().setMaxListeners(0);

  constructor(deps: { repos: Repositories; nodes: ProjectNodeService; audit: AuditService }) {
    this.repos = deps.repos;
    this.nodes = deps.nodes;
    this.audit = deps.audit;
  }

  /** Submits a new proposal or appends a numbered revision to an existing proposal. */
  submitProposal(
    projectId: string,
    nodeRef: string,
    input: {
      kind: ProposalKind;
      proposalId?: string;
      title?: string;
      summary?: string;
      content?: string;
      evidence?: string;
      commit?: string;
      dirty?: boolean;
      candidate?: string | null;
      choices?: ProposalChoice[];
      documents?: ProposalDocument[];
      attachments?: NodeAttachment[];
      artifacts?: DeliveryArtifact[];
      verification?: string;
      demoPublishId?: string;
      author?: string;
      byAgent?: boolean;
      git?: ClientGitContext;
    },
    identity: AuthIdentity,
  ): { proposal: NodeProposal; version: ProposalVersion } {
    return this.repos.db.transaction(() => {
      let node = this.repos.nodes.resolveNodeRef(projectId, nodeRef);
      const now = nowIso();
      let demoPublishId = input.demoPublishId;
      if (demoPublishId) {
        const publish = this.repos.writebacks.findDemo(demoPublishId);
        if (!publish || publish.projectId !== projectId) {
          throw new AppError(404, `找不到此專案的 Demo 發佈紀錄：${demoPublishId}`);
        }
      } else {
        // Agents often name the Demo only in the text; link it so the proposal gets the in-KN Demo buttons.
        const mentioned = this.repos.writebacks.findMentionedDemo(projectId, [
          input.summary,
          input.content,
          input.evidence,
          input.verification,
        ]);
        if (mentioned) demoPublishId = mentioned.id;
      }

      if (input.kind === 'delivery') this.assertDeliverable(node);

      let proposal: NodeProposal;
      let nextVersionNum = 1;

      if (input.proposalId) {
        const existing = this.repos.writebacks.getProposal(input.proposalId);
        if (existing.projectId !== projectId || existing.nodeId !== node.id) {
          throw new AppError(409, '指定的提案不屬於此節點');
        }
        if (existing.kind !== input.kind) {
          throw new AppError(409, `提案類型不符：原為 ${proposalKindNames[existing.kind]}`);
        }
        if (existing.versions[existing.versions.length - 1]?.state === 'withdrawn') {
          throw new AppError(409, '此提案已撤回，請不帶 --proposal 重新提交');
        }
        nextVersionNum = (existing.versions[existing.versions.length - 1]?.version ?? 0) + 1;
        proposal = existing;
      } else {
        const defaultTitle = input.title?.trim() || `${proposalKindNames[input.kind]}：${node.title}`;
        proposal = {
          id: randomUUID(),
          projectId,
          nodeId: node.id,
          kind: input.kind,
          title: defaultTitle,
          versions: [],
          revision: 0,
          createdAt: now,
          updatedAt: now,
        };
      }

      const normalized = normalizeProposalSubmission({
        title: input.title?.trim() || proposal.title,
        summary: input.summary,
        content: input.content,
      });
      if (!normalized.summary.trim()) {
        throw new AppError(422, '摘要或內文不可同時為空');
      }

      const version: ProposalVersion = {
        version: nextVersionNum,
        summary: normalized.summary.slice(0, 2000),
        content: normalized.content,
        evidence: input.evidence ?? '',
        commit: input.commit?.trim() || input.git?.head || '',
        dirty: input.dirty ?? false,
        candidate: input.candidate ?? null,
        ...(input.choices && input.choices.length > 0 ? { choices: input.choices } : {}),
        documents: input.documents ?? [],
        attachments: input.attachments ?? [],
        ...(input.artifacts ? { artifacts: input.artifacts } : {}),
        ...(input.verification ? { verification: input.verification } : {}),
        ...(demoPublishId ? { demoPublishId } : {}),
        state: 'pending',
        decision: '',
        decidedAt: null,
        memberId: identity.member.id,
        ...(input.author ? { author: input.author } : {}),
        byAgent: input.byAgent ?? identity.via !== 'cookie',
        createdAt: now,
      };

      const saved = this.repos.writebacks.saveProposal({
        ...proposal,
        title: input.title?.trim() || proposal.title,
        versions: [...proposal.versions, version],
        revision: proposal.revision + 1,
        updatedAt: now,
      });

      if (input.kind === 'delivery' && node.status !== 'review') {
        node = this.repos.nodes.saveNode({
          ...node,
          status: 'review',
          revision: node.revision + 1,
          updatedAt: now,
        });
      }

      if (input.git) {
        this.nodes.applyClientGitToNode(node, input.git, identity);
      }

      this.audit.record({
        identity,
        author: input.author,
        action: `proposal.${input.kind}.submit`,
        entityType: 'proposal',
        entityId: saved.id,
        projectId,
        summary: `於 ${node.shortCode} 提交${proposalKindNames[input.kind]}「${saved.title}」v${version.version}`,
      });

      return { proposal: saved, version };
    });
  }

  /**
   * Records a human approval decision (`approved` | `changes` | `rejected`).
   * Caller MUST enforce `AuthService.requireBrowserDecisionSession` beforehand.
   */
  decideProposal(
    proposalId: string,
    input: {
      version?: number;
      state: DecisionState;
      decision?: string;
      selections?: Record<string, string[]>;
      author?: string;
    },
    identity: AuthIdentity,
  ): { proposal: NodeProposal; version: ProposalVersion; feedback: string } {
    const result = this.repos.db.transaction(() => {
      const proposal = this.repos.writebacks.getProposal(proposalId);
      const targetIndex =
        input.version !== undefined
          ? proposal.versions.findIndex(v => v.version === input.version)
          : proposal.versions.length - 1;
      if (targetIndex < 0) throw new AppError(404, `找不到提案版本：v${input.version}`);

      const currentVersion = proposal.versions[targetIndex];
      if (!currentVersion) throw new AppError(404, '提案沒有可審批的版本');
      if (currentVersion.state === 'withdrawn') throw new AppError(409, '此版本已被提交者撤回，無法審批');

      const selections = Object.fromEntries(
        Object.entries(input.selections ?? {}).filter(([, picked]) => picked.length > 0),
      );
      const selectionError = validateSelections(currentVersion.choices, selections, input.state === 'approved');
      if (selectionError) throw new AppError(422, selectionError);

      const now = nowIso();
      const updatedVersion: ProposalVersion = {
        ...currentVersion,
        ...(currentVersion.choices?.length ? { selections } : {}),
        state: input.state,
        decision: input.decision?.trim() ?? '',
        decidedAt: now,
        decidedBy: identity.member.name,
      };
      const versions = proposal.versions.map((v, i) => (i === targetIndex ? updatedVersion : v));
      const saved = this.repos.writebacks.saveProposal({
        ...proposal,
        versions,
        revision: proposal.revision + 1,
        updatedAt: now,
      });

      const node = this.repos.nodes.getNode(proposal.nodeId);
      if (proposal.kind === 'delivery') {
        const nextStatus = input.state === 'approved' ? 'done' : input.state === 'changes' ? 'doing' : node.status;
        if (nextStatus !== node.status) {
          this.repos.nodes.saveNode({
            ...node,
            status: nextStatus,
            revision: node.revision + 1,
            updatedAt: now,
          });
        }
      }

      this.audit.record({
        identity,
        via: 'web',
        author: input.author ?? identity.member.name,
        action: `proposal.${proposal.kind}.decide`,
        entityType: 'proposal',
        entityId: saved.id,
        projectId: saved.projectId,
        summary: `${node.shortCode} ${proposalKindNames[proposal.kind]} v${updatedVersion.version} 決議：${proposalStateNames[input.state]}`,
      });

      const feedback = formatProposalDecisionFeedback(saved, updatedVersion, node.shortCode, identity.member.name);
      return { proposal: saved, version: updatedVersion, feedback };
    });

    this.decisionEvents.emit('decided', {
      proposalId: result.proposal.id,
      version: result.version.version,
    } satisfies DecisionEvent);
    return result;
  }

  /**
   * Delivery closes a node, so it is only allowed where closing makes sense: never on the project root, and on a
   * management (`group`) node only after every active child is done.
   */
  private assertDeliverable(node: KumaNode): void {
    if (node.kind === 'project') {
      throw new AppError(
        409,
        '專案根節點不會因交付結案；回報這一輪的盤點請改用 kn review submit，或用 kn progress add 記錄進展',
      );
    }
    if (node.kind === 'group') {
      const unfinished = this.repos.nodes
        .listChildren(node.id)
        .filter(child => child.lifecycle === 'active' && child.status !== 'done');
      if (unfinished.length > 0) {
        const names = unfinished
          .slice(0, 5)
          .map(child => `「${child.title}」（${child.shortCode}）`)
          .join('、');
        throw new AppError(
          409,
          `管理類節點要等子節點全部完成才能送交付；尚未完成：${names}${unfinished.length > 5 ? ` 等 ${unfinished.length} 個` : ''}。平時回報請用 kn review submit`,
        );
      }
    }
  }

  /** Lets the submitter withdraw the latest pending version (not a human decision, so CLI tokens may call it). */
  withdrawProposal(
    proposalId: string,
    input: { reason?: string; author?: string },
    identity: AuthIdentity,
  ): { proposal: NodeProposal; version: ProposalVersion; feedback: string } {
    const result = this.repos.db.transaction(() => {
      const proposal = this.repos.writebacks.getProposal(proposalId);
      const targetIndex = proposal.versions.length - 1;
      const current = proposal.versions[targetIndex];
      if (!current) throw new AppError(404, '提案沒有可撤回的版本');
      if (current.state !== 'pending') {
        throw new AppError(
          409,
          `只能撤回待審批的版本；目前 v${current.version} 為「${proposalStateNames[current.state]}」`,
        );
      }
      const now = nowIso();
      const who = input.author ?? identity.member.name;
      const updatedVersion: ProposalVersion = {
        ...current,
        state: 'withdrawn',
        decision: input.reason?.trim() ?? '',
        decidedAt: now,
        decidedBy: who,
      };
      const saved = this.repos.writebacks.saveProposal({
        ...proposal,
        versions: proposal.versions.map((v, i) => (i === targetIndex ? updatedVersion : v)),
        revision: proposal.revision + 1,
        updatedAt: now,
      });
      const node = this.repos.nodes.getNode(proposal.nodeId);
      if (proposal.kind === 'delivery' && node.status === 'review') {
        this.repos.nodes.saveNode({ ...node, status: 'doing', revision: node.revision + 1, updatedAt: now });
      }
      this.audit.record({
        identity,
        author: who,
        action: `proposal.${proposal.kind}.withdraw`,
        entityType: 'proposal',
        entityId: saved.id,
        projectId: saved.projectId,
        summary: `撤回 ${node.shortCode} ${proposalKindNames[proposal.kind]}「${saved.title}」v${updatedVersion.version}`,
      });
      const feedback = formatProposalDecisionFeedback(saved, updatedVersion, node.shortCode, who);
      return { proposal: saved, version: updatedVersion, feedback };
    });
    this.decisionEvents.emit('decided', {
      proposalId: result.proposal.id,
      version: result.version.version,
    } satisfies DecisionEvent);
    return result;
  }

  /** Marks any progress entry obsolete with a reason; superseding the last open blocker unblocks the node. */
  supersedeProgress(
    progressId: string,
    input: { reason: string; author?: string },
    identity: AuthIdentity,
  ): NodeProgress {
    return this.repos.db.transaction(() => {
      const existing = this.repos.writebacks.getProgress(progressId);
      if (existing.supersededAt) return existing;
      const now = nowIso();
      const who = input.author ?? identity.member.name;
      const updated = this.repos.writebacks.saveProgress({
        ...existing,
        supersededAt: now,
        supersededBy: who,
        supersedeReason: input.reason.trim(),
      });
      const node = this.repos.nodes.getNode(existing.nodeId);
      if (existing.kind === 'blocker' && !existing.resolvedAt && node.status === 'blocked') {
        const remaining = this.repos.writebacks
          .listNodeProgress(existing.nodeId)
          .filter(item => item.kind === 'blocker' && !item.resolvedAt && !item.supersededAt);
        if (remaining.length === 0) {
          this.repos.nodes.saveNode({ ...node, status: 'doing', revision: node.revision + 1, updatedAt: now });
        }
      }
      this.audit.record({
        identity,
        author: who,
        action: 'progress.supersede',
        entityType: 'progress',
        entityId: updated.id,
        projectId: existing.projectId,
        summary: `將 ${node.shortCode} 的一筆${existing.kind}紀錄標為作廢：${input.reason.trim().slice(0, 80)}`,
      });
      return updated;
    });
  }

  /**
   * Long-polls until the proposal's target (or latest) version leaves `pending` state, or until `timeoutSec` elapses.
   */
  waitForDecision(
    proposalId: string,
    options: { version?: number; timeoutSec?: number; signal?: AbortSignal },
  ): Promise<{ decided: boolean; proposal: NodeProposal; version: ProposalVersion; feedback: string }> {
    const check = () => {
      const proposal = this.repos.writebacks.getProposal(proposalId);
      const target =
        options.version !== undefined
          ? proposal.versions.find(v => v.version === options.version)
          : proposal.versions[proposal.versions.length - 1];
      if (!target) throw new AppError(404, '找不到等待的提案版本');
      const node = this.repos.nodes.getNode(proposal.nodeId);
      const feedback = formatProposalDecisionFeedback(proposal, target, node.shortCode, target.decidedBy);
      return { decided: target.state !== 'pending', proposal, version: target, feedback };
    };

    const initial = check();
    if (initial.decided) return Promise.resolve(initial);

    const timeoutMs = Math.min(Math.max((options.timeoutSec ?? 90) * 1000, 100), 600_000);
    return new Promise((resolve, reject) => {
      const cleanup = () => {
        clearTimeout(timer);
        this.decisionEvents.off('decided', onDecided);
        options.signal?.removeEventListener('abort', onAbort);
      };
      const onDecided = (event: DecisionEvent) => {
        if (event.proposalId !== proposalId) return;
        if (options.version !== undefined && event.version !== options.version) return;
        try {
          const latest = check();
          if (latest.decided) {
            cleanup();
            resolve(latest);
          }
        } catch (err) {
          cleanup();
          reject(err);
        }
      };
      const onAbort = () => {
        cleanup();
        try {
          resolve(check());
        } catch (err) {
          reject(err);
        }
      };
      const timer = setTimeout(() => {
        cleanup();
        try {
          resolve(check());
        } catch (err) {
          reject(err);
        }
      }, timeoutMs);
      timer.unref();
      this.decisionEvents.on('decided', onDecided);
      options.signal?.addEventListener('abort', onAbort, { once: true });
    });
  }

  /** Appends a progress log entry; adding a `blocker` automatically moves the node to `blocked`. */
  addProgress(
    projectId: string,
    nodeRef: string,
    input: {
      kind: ProgressKind;
      text: string;
      commit?: string;
      author?: string;
      byAgent?: boolean;
      git?: ClientGitContext;
    },
    identity: AuthIdentity,
  ): NodeProgress {
    return this.repos.db.transaction(() => {
      let node = this.repos.nodes.resolveNodeRef(projectId, nodeRef);
      const now = nowIso();
      const entry: NodeProgress = {
        id: randomUUID(),
        projectId,
        nodeId: node.id,
        memberId: identity.member.id,
        kind: input.kind,
        text: input.text.trim(),
        ...(input.commit ? { commit: input.commit.trim() } : input.git?.head ? { commit: input.git.head } : {}),
        ...(input.author ? { author: input.author } : {}),
        byAgent: input.byAgent ?? identity.via !== 'cookie',
        createdAt: now,
      };
      this.repos.writebacks.saveProgress(entry);

      if (input.kind === 'blocker' && node.status !== 'blocked') {
        node = this.repos.nodes.saveNode({
          ...node,
          status: 'blocked',
          revision: node.revision + 1,
          updatedAt: now,
        });
      }
      if (input.git) {
        this.nodes.applyClientGitToNode(node, input.git, identity);
      }

      this.audit.record({
        identity,
        author: input.author,
        action: `progress.${input.kind}`,
        entityType: 'progress',
        entityId: entry.id,
        projectId,
        summary: `於 ${node.shortCode} 新增 ${input.kind}：${entry.text.slice(0, 80)}`,
      });
      return entry;
    });
  }

  /** Resolves an unresolved blocker; if it was the last unresolved blocker on the node, moves `blocked` -> `doing`. */
  resolveBlocker(progressId: string, identity: AuthIdentity, author?: string): NodeProgress {
    return this.repos.db.transaction(() => {
      const existing = this.repos.writebacks.getProgress(progressId);
      if (existing.kind !== 'blocker') {
        throw new AppError(409, '只有 blocker 類型的進展紀錄可以解除');
      }
      if (existing.resolvedAt) return existing;
      const now = nowIso();
      const updated = this.repos.writebacks.saveProgress({
        ...existing,
        resolvedAt: now,
        resolvedBy: author ?? identity.member.name,
      });

      const remaining = this.repos.writebacks
        .listNodeProgress(existing.nodeId)
        .filter(item => item.kind === 'blocker' && !item.resolvedAt && !item.supersededAt);
      const node = this.repos.nodes.getNode(existing.nodeId);
      if (remaining.length === 0 && node.status === 'blocked') {
        this.repos.nodes.saveNode({
          ...node,
          status: 'doing',
          revision: node.revision + 1,
          updatedAt: now,
        });
      }

      this.audit.record({
        identity,
        author: author ?? identity.member.name,
        action: 'progress.resolve',
        entityType: 'progress',
        entityId: updated.id,
        projectId: existing.projectId,
        summary: `解除 ${node.shortCode} 的阻塞項目`,
      });
      return updated;
    });
  }

  /** Aggregates all pending proposals and unresolved blockers across active projects and nodes. */
  listInbox(projectId?: string): InboxItem[] {
    const projects = this.repos.nodes
      .listProjects()
      .filter(p => p.lifecycle === 'active' && (!projectId || p.id === projectId));
    const projectIds = new Set(projects.map(p => p.id));
    const allNodes = this.repos.nodes.listAllNodes().filter(n => projectIds.has(n.projectId));
    const nodeById = new Map(allNodes.map(n => [n.id, n]));
    const projectTitleById = new Map<string, string>();
    for (const node of allNodes) {
      if (node.parentId === null) projectTitleById.set(node.projectId, node.title);
    }

    const items: InboxItem[] = [];
    for (const proposal of this.repos.writebacks.listAllProposals()) {
      if (!projectIds.has(proposal.projectId)) continue;
      const node = nodeById.get(proposal.nodeId);
      if (node?.lifecycle !== 'active') continue;
      const latest = proposal.versions[proposal.versions.length - 1];
      if (latest?.state !== 'pending') continue;
      items.push({
        type: 'proposal',
        id: proposal.id,
        projectId: proposal.projectId,
        projectTitle: projectTitleById.get(proposal.projectId) ?? '',
        nodeId: node.id,
        nodeShortCode: node.shortCode,
        nodeTitle: node.title,
        proposalKind: proposal.kind,
        title: proposal.title,
        version: latest.version,
        summary: normalizeProposalDisplay(latest, proposal.title).singleLineSummary,
        author: latest.author,
        createdAt: latest.createdAt,
      });
    }

    for (const logItem of this.repos.writebacks.listAllProgress()) {
      if (
        !projectIds.has(logItem.projectId) ||
        logItem.kind !== 'blocker' ||
        logItem.resolvedAt ||
        logItem.supersededAt
      )
        continue;
      const node = nodeById.get(logItem.nodeId);
      if (node?.lifecycle !== 'active') continue;
      items.push({
        type: 'blocker',
        id: logItem.id,
        projectId: logItem.projectId,
        projectTitle: projectTitleById.get(logItem.projectId) ?? '',
        nodeId: node.id,
        nodeShortCode: node.shortCode,
        nodeTitle: node.title,
        text: logItem.text,
        author: logItem.author,
        createdAt: logItem.createdAt,
      });
    }

    return items.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }
}
