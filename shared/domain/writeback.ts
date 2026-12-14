/**
 * @file Agent write-back domain types: versioned proposals (plan/review/delivery), progress logs, inbox and audit.
 */
import type { NodeAttachment } from './node.ts';

/** Unified approval proposal kinds. */
export const proposalKinds = ['plan', 'review', 'delivery'] as const;
export type ProposalKind = (typeof proposalKinds)[number];

/** Chinese UI labels for proposal kinds. */
export const proposalKindNames: Record<ProposalKind, string> = {
  plan: '計畫',
  review: '審閱',
  delivery: '交付',
};

/** Decision states of one proposal version. */
export const proposalStates = ['pending', 'approved', 'changes', 'rejected', 'withdrawn'] as const;
export type ProposalState = (typeof proposalStates)[number];

/** States a human may record in the browser (withdrawal is done by the submitter instead). */
export const decisionStates = ['approved', 'changes', 'rejected'] as const;
export type DecisionState = (typeof decisionStates)[number];

/** Chinese UI labels for proposal decision states. */
export const proposalStateNames: Record<ProposalState, string> = {
  pending: '待審批',
  approved: '已通過',
  changes: '需修改',
  rejected: '已退回',
  withdrawn: '已撤回',
};

/** Deliverable artifact entry attached to a `delivery` proposal version. */
export const artifactKinds = ['file', 'doc', 'demo', 'other'] as const;
export type DeliveryArtifactKind = (typeof artifactKinds)[number];

export type DeliveryArtifact = {
  label: string;
  path: string;
  kind: DeliveryArtifactKind;
};

/** Markdown document snapshot uploaded by `kn` at submission time (server never reads project repos for docs). */
export type ProposalDocument = {
  path: string;
  commit?: string;
  blob?: string;
  content: string;
};

/** One pickable option inside a proposal choice question (`id` is a short code such as `A`). */
export type ProposalChoiceOption = {
  id: string;
  label: string;
};

/** A question the reviewer answers by clicking options in the browser; `multi` allows several picks. */
export type ProposalChoice = {
  id: string;
  title: string;
  multi: boolean;
  options: ProposalChoiceOption[];
};

/** One numbered submission inside a `NodeProposal`. */
export type ProposalVersion = {
  version: number;
  summary: string;
  content: string;
  evidence: string;
  commit: string;
  dirty: boolean;
  candidate: string | null;
  /** Questions answered by clicking in the browser; attachments whose `candidate` equals an option id show under it. */
  choices?: ProposalChoice[];
  /** Picked option ids per choice id, recorded with the decision. */
  selections?: Record<string, string[]>;
  documents: ProposalDocument[];
  attachments: NodeAttachment[];
  artifacts?: DeliveryArtifact[];
  verification?: string;
  demoPublishId?: string;
  state: ProposalState;
  decision: string;
  decidedAt: string | null;
  decidedBy?: string;
  memberId: string;
  author?: string;
  byAgent: boolean;
  createdAt: string;
};

/** Multi-version approval thread (plan, review or delivery) attached to any node. */
export type NodeProposal = {
  id: string;
  projectId: string;
  nodeId: string;
  kind: ProposalKind;
  title: string;
  versions: ProposalVersion[];
  revision: number;
  createdAt: string;
  updatedAt: string;
};

/**
 * Progress log categories; `blocker` items stay in Inbox until explicitly resolved.
 * `status` is the node's current situation: only the newest non-superseded one is shown at node start.
 */
export const progressKinds = ['progress', 'blocker', 'decision', 'handoff', 'status'] as const;
export type ProgressKind = (typeof progressKinds)[number];

/** Chinese UI labels for progress categories. */
export const progressKindNames: Record<ProgressKind, string> = {
  progress: '進展',
  blocker: '阻塞',
  decision: '決定',
  handoff: '交接',
  status: '目前狀態',
};

/** Append-only key progress entry on any node. */
export type NodeProgress = {
  id: string;
  projectId: string;
  nodeId: string;
  memberId: string;
  kind: ProgressKind;
  text: string;
  commit?: string;
  author?: string;
  byAgent: boolean;
  createdAt: string;
  resolvedAt?: string;
  resolvedBy?: string;
  /** Set when the entry is obsolete (e.g. legacy platform instructions); superseded entries are hidden at node start. */
  supersededAt?: string;
  supersededBy?: string;
  supersedeReason?: string;
};

/** Unified inbox item representing either a pending proposal or an unresolved blocker. */
export type InboxItem =
  | {
      type: 'proposal';
      id: string;
      projectId: string;
      projectTitle: string;
      nodeId: string;
      nodeShortCode: string;
      nodeTitle: string;
      proposalKind: ProposalKind;
      title: string;
      version: number;
      summary: string;
      author?: string;
      createdAt: string;
    }
  | {
      type: 'blocker';
      id: string;
      projectId: string;
      projectTitle: string;
      nodeId: string;
      nodeShortCode: string;
      nodeTitle: string;
      text: string;
      author?: string;
      createdAt: string;
    };

/** Append-only audit trail entry recording every write across web, CLI and automatic server jobs. */
export type AuditLogEntry = {
  id: string;
  at: string;
  memberId: string;
  via: 'cli' | 'web' | 'auto';
  author?: string;
  action: string;
  entityType: string;
  entityId: string;
  projectId?: string;
  summary: string;
};
