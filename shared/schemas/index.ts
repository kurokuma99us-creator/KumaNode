/**
 * @file Single source of truth for Zod 4 request validation schemas across all KumaNode API routes.
 */
import { z } from 'zod';
import { accessTokenKinds, memberRoles } from '../domain/auth.ts';
import { nodeKinds, nodeLifecycles, nodeStatuses, projectKinds, projectLifecycles } from '../domain/node.ts';
import { artifactKinds, decisionStates, progressKinds, proposalKinds } from '../domain/writeback.ts';

const trimmedNonEmpty = (max = 200) => z.string().trim().min(1, '不可為空').max(max);

export const clientGitContextSchema = z
  .object({
    cwd: z.string().max(1000),
    toplevel: z.string().max(1000).optional(),
    branch: z.string().max(200).optional(),
    head: z.string().max(100).optional(),
    isMainWorktree: z.boolean().optional(),
  })
  .optional();

export const createProjectSchema = z.object({
  title: trimmedNonEmpty(160),
  kind: z.enum(projectKinds).optional().default('general'),
  details: z.string().max(100_000).optional().default(''),
  localPath: z.string().trim().max(1000).optional().default(''),
  remoteUrl: z.string().trim().max(500).optional().default(''),
  integrationBranch: z.string().trim().max(120).optional().default('main'),
  commitUrlTemplate: z.string().trim().max(500).optional().default(''),
  demoPort: z.number().int().min(1024).max(65535).optional(),
});

export const updateProjectSchema = z.object({
  revision: z.number().int().min(0),
  kind: z.enum(projectKinds).optional(),
  localPath: z.string().trim().max(1000).optional(),
  remoteUrl: z.string().trim().max(500).optional(),
  integrationBranch: z.string().trim().max(120).optional(),
  commitUrlTemplate: z.string().trim().max(500).optional(),
  demoPort: z.number().int().min(1024).max(65535).optional(),
  lifecycle: z.enum(projectLifecycles).optional(),
});

export const createNodeSchema = z.object({
  parentId: z.string().trim().min(1).optional(),
  parentRef: z.string().trim().min(1).optional(),
  title: trimmedNonEmpty(200),
  kind: z.enum(nodeKinds).optional(),
  labels: z.array(z.string().trim().min(1).max(40)).max(20).optional().default([]),
  executor: z.string().trim().max(80).optional().default(''),
  details: z.string().max(200_000).optional().default(''),
  status: z.enum(nodeStatuses).optional().default('todo'),
  references: z.array(z.string().trim().min(1).max(1000)).max(100).optional().default([]),
  dependencies: z.array(z.string().trim().min(1)).max(100).optional().default([]),
  /** When true (sent by `kn`), the brief must contain the kind's required sections unless `force` is set. */
  checkDetails: z.boolean().optional().default(false),
  force: z.boolean().optional().default(false),
  author: z.string().trim().max(100).optional(),
  git: clientGitContextSchema,
});

export const updateNodeSchema = z.object({
  revision: z.number().int().min(0).optional(),
  title: trimmedNonEmpty(200).optional(),
  kind: z.enum(nodeKinds).optional(),
  labels: z.array(z.string().trim().min(1).max(40)).max(20).optional(),
  executor: z.string().trim().max(80).optional(),
  status: z.enum(nodeStatuses).optional(),
  details: z.string().max(200_000).optional(),
  references: z.array(z.string().trim().min(1).max(1000)).max(100).optional(),
  dependencies: z.array(z.string().trim().min(1)).max(100).optional(),
  lifecycle: z.enum(nodeLifecycles).optional(),
  checkDetails: z.boolean().optional().default(false),
  force: z.boolean().optional().default(false),
  author: z.string().trim().max(100).optional(),
  git: clientGitContextSchema,
});

export const moveNodeSchema = z.object({
  parentRef: z.string().trim().min(1),
  position: z.number().int().min(0).optional(),
  author: z.string().trim().max(100).optional(),
  git: clientGitContextSchema,
});

export const startNodeSchema = z.object({
  client: z.string().trim().max(80).optional().default('unknown'),
  sessionRef: z.string().trim().max(200).optional(),
  resumeHint: z.string().trim().max(500).optional(),
  author: z.string().trim().max(100).optional(),
  git: clientGitContextSchema,
});

export const linkGitSchema = z.object({
  kind: z.enum(['branch', 'worktree', 'commit']),
  value: trimmedNonEmpty(500),
  note: z.string().trim().max(300).optional(),
  author: z.string().trim().max(100).optional(),
  git: clientGitContextSchema,
});

export const proposalDocumentSchema = z.object({
  path: trimmedNonEmpty(500),
  commit: z.string().trim().max(100).optional(),
  blob: z.string().trim().max(100).optional(),
  content: z.string().max(500_000),
});

export const deliveryArtifactSchema = z.object({
  label: trimmedNonEmpty(160),
  path: trimmedNonEmpty(600),
  kind: z.enum(artifactKinds).optional().default('file'),
});

export const proposalChoiceSchema = z.object({
  id: trimmedNonEmpty(40),
  title: trimmedNonEmpty(300),
  multi: z.boolean().optional().default(false),
  options: z
    .array(z.object({ id: trimmedNonEmpty(40), label: trimmedNonEmpty(500) }))
    .min(2)
    .max(20),
});

export const submitProposalSchema = z
  .object({
    kind: z.enum(proposalKinds),
    proposalId: z.string().trim().min(1).optional(),
    title: trimmedNonEmpty(200).optional(),
    summary: z.string().trim().max(300_000).optional().default(''),
    content: z.string().max(300_000).optional().default(''),
    evidence: z.string().max(100_000).optional().default(''),
    commit: z.string().trim().max(100).optional().default(''),
    dirty: z.boolean().optional().default(false),
    candidate: z.string().trim().max(100).nullable().optional().default(null),
    choices: z.array(proposalChoiceSchema).max(10).optional(),
    documents: z.array(proposalDocumentSchema).max(30).optional().default([]),
    attachmentIds: z.array(z.string().trim().min(1)).max(30).optional().default([]),
    artifacts: z.array(deliveryArtifactSchema).max(50).optional(),
    verification: z.string().max(50_000).optional(),
    demoPublishId: z.string().trim().min(1).optional(),
    author: z.string().trim().max(100).optional(),
    byAgent: z.boolean().optional().default(true),
    git: clientGitContextSchema,
  })
  .superRefine((val, ctx) => {
    if (!val.summary && !val.content.trim()) {
      ctx.addIssue({ code: 'custom', path: ['summary'], message: '摘要或內文不可同時為空' });
    }
    if (val.content.trim() && val.summary.length > 2000) {
      ctx.addIssue({ code: 'custom', path: ['summary'], message: '摘要長度不可超過 2000 字元' });
    }
  });

export const decideProposalSchema = z.object({
  version: z.number().int().min(1).optional(),
  state: z.enum(decisionStates),
  decision: z.string().trim().max(10_000).optional().default(''),
  selections: z.record(z.string(), z.array(z.string().trim().min(1)).max(20)).optional(),
  author: z.string().trim().max(100).optional(),
});

export const addProgressSchema = z.object({
  kind: z.enum(progressKinds).optional().default('progress'),
  text: trimmedNonEmpty(8000),
  commit: z.string().trim().max(100).optional(),
  author: z.string().trim().max(100).optional(),
  byAgent: z.boolean().optional().default(true),
  git: clientGitContextSchema,
});

export const supersedeProgressSchema = z.object({
  reason: trimmedNonEmpty(500),
  author: z.string().trim().max(100).optional(),
});

export const withdrawProposalSchema = z.object({
  reason: z.string().trim().max(1000).optional().default(''),
  author: z.string().trim().max(100).optional(),
});

export const demoPrepareSchema = z.object({
  nodeRef: z.string().trim().min(1).optional(),
  label: z.string().trim().max(160).optional(),
  commit: z.string().trim().max(100).optional().default(''),
  branch: z.string().trim().max(200).optional().default(''),
  dirty: z.boolean().optional().default(false),
  entry: z.string().trim().min(1).max(300).optional().default('index.html'),
  files: z
    .array(
      z.object({
        path: trimmedNonEmpty(500),
        sha256: z.string().regex(/^[0-9a-f]{64}$/),
        size: z.number().int().min(0),
      }),
    )
    .min(1, 'Demo 清單不可為空')
    .max(20_000),
  author: z.string().trim().max(100).optional(),
  git: clientGitContextSchema,
});

export const demoFinalizeSchema = z.object({
  prepareId: trimmedNonEmpty(100),
});

export const ruleFileEditSchema = z.object({
  revision: z.string().regex(/^[a-f0-9]{64}$/, '無效的規範修訂版本號'),
  path: z.string().min(1).max(200),
  file: z
    .object({
      path: z.string().min(1).max(200),
      content: z.string().max(120_000),
    })
    .nullable(),
});

export const commonRuleFileEditSchema = ruleFileEditSchema.extend({
  kind: z.enum(projectKinds).optional(),
});

export const resetCommonRulesSchema = z.object({
  kind: z.enum(projectKinds),
  path: z.string().min(1).max(200).optional(),
});

export const syncMissingCommonRulesSchema = z.object({
  kind: z.enum(projectKinds),
});

export const resetProjectRulesSchema = z.object({
  path: z.string().min(1).max(200).optional(),
});

export const updateBackupConfigSchema = z.object({
  directory: z.string().trim().max(1000),
  intervalHours: z.number().int().min(1).max(720).default(24),
  retentionCount: z.number().int().min(1).max(365).default(14),
  includeDemos: z.boolean().default(false),
});

export const updateNetworkConfigSchema = z.object({
  remoteEnabled: z.boolean(),
  allowedHosts: z.array(z.string().trim().min(1).max(255)).max(50).default([]),
  demoPortStart: z.number().int().min(1024).max(60000).optional(),
});

export const createMemberSchema = z.object({
  name: trimmedNonEmpty(80),
  role: z.enum(memberRoles).optional().default('member'),
});

export const createTokenSchema = z.object({
  memberId: trimmedNonEmpty(100),
  kind: z.enum(accessTokenKinds),
  label: trimmedNonEmpty(120),
});

export const createPairingSchema = z.object({
  memberId: trimmedNonEmpty(100),
  label: trimmedNonEmpty(120),
});

export const redeemPairingSchema = z.object({
  code: trimmedNonEmpty(200),
});
