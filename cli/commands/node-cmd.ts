/**
 * @file Node tree, project orientation, login/link/backup and Inbox commands for `kn` CLI.
 */
import { resolve } from 'node:path';
import type { KumaNode, NodeKind, NodeSession, Project } from '../../shared/domain/node.ts';
import { byPosition, nodeKindNames, nodeStatusNames, projectKindNames } from '../../shared/domain/node.ts';
import { formatNodeBrief, type NodeBrief } from '../../shared/node-brief.ts';
import { formatNodeTemplate, lintNodeDetails } from '../../shared/node-template.ts';
import type { BackupStatus } from '../../shared/domain/platform.ts';
import type { MergedRulesPayload } from '../../shared/domain/rules.ts';
import { localRulesStateNames } from '../../shared/domain/rules.ts';
import type { InboxItem, NodeProgress, NodeProposal } from '../../shared/domain/writeback.ts';
import { progressKindNames, proposalKindNames, proposalStateNames } from '../../shared/domain/writeback.ts';
import { normalizeProposalDisplay } from '../../shared/proposal-format.ts';
import { getFlag, getFlags, hasFlag, type ParsedArgs, readTextInput } from '../args.ts';
import { KnClient } from '../client.ts';
import { clearConfig, CliError, EXIT_ERROR, saveConfig } from '../config.ts';
import { type LocalGitInspection, setLocalConfigProjectId, toClientGitContext } from '../git-env.ts';
import {
  checkProjectReadme,
  formatProjectReadmeGaps,
  formatProjectReadmeSize,
  measureProjectReadme,
} from '../../shared/project-readme-check.ts';
import { inspectLocalRules } from './rules-cmd.ts';

type NodeContextResponse = {
  project: Project;
  node: KumaNode;
  ancestors: KumaNode[];
  children: KumaNode[];
  dependencies: KumaNode[];
  proposals: NodeProposal[];
  progress: NodeProgress[];
  sessions: NodeSession[];
  brief: NodeBrief;
  isTrueLoopback: boolean;
  dataDirectory: string;
};

/** Parses `--kind` (English or Chinese labels). */
function parseKindFlag(raw: string | undefined): NodeKind | undefined {
  if (raw === undefined) return undefined;
  const value = raw.trim().toLowerCase();
  const aliases: Record<string, NodeKind> = {
    project: 'project',
    專案: 'project',
    group: 'group',
    管理類: 'group',
    管理: 'group',
    task: 'task',
    任務: 'task',
  };
  const kind = aliases[value];
  if (!kind) throw new CliError(EXIT_ERROR, `無效的 --kind：${raw}（可用 project、group、task）`);
  return kind;
}

async function printNodeContext(
  ctx: NodeContextResponse,
  client: KnClient,
  jsonMode: boolean,
  options?: { includeWorkflowHint?: boolean; history?: boolean },
): Promise<void> {
  const allMedia = [...ctx.node.images, ...ctx.node.attachments];
  const resolvedMedia = await Promise.all(
    allMedia.map(async media => ({
      ...media,
      localPath: await client.resolveAttachmentLocalPath(media, ctx.isTrueLoopback, ctx.dataDirectory),
    })),
  );

  if (jsonMode) {
    process.stdout.write(`${JSON.stringify({ ...ctx, resolvedAttachments: resolvedMedia }, null, 2)}\n`);
    return;
  }

  if (!options?.history) {
    const projectRoot = ctx.ancestors[0] ?? ctx.node;
    process.stdout.write(
      `${formatNodeBrief(
        {
          projectTitle: projectRoot.title,
          node: ctx.node,
          ancestors: ctx.ancestors,
          brief: ctx.brief,
          attachments: resolvedMedia.map(m => ({ name: m.name, mime: m.mime, localPath: m.localPath })),
        },
        { workflowHint: options?.includeWorkflowHint },
      )}\n`,
    );
    return;
  }

  const breadcrumb = [...ctx.ancestors, ctx.node].map(n => `${n.shortCode} ${n.title}`).join(' / ');
  const lines = [
    `# ${ctx.node.title}（${ctx.node.shortCode}）完整紀錄`,
    `- 路徑：${breadcrumb}`,
    `- 類型：${nodeKindNames[ctx.node.kind]}${ctx.node.labels.length ? `（${ctx.node.labels.join('、')}）` : ''} · 狀態：${nodeStatusNames[ctx.node.status]} (${ctx.node.status}) · rev ${ctx.node.revision}`,
  ];
  if (ctx.node.details.trim()) {
    lines.push('', '## 說明', ctx.node.details.trim());
  }
  if (ctx.node.references.length > 0) {
    lines.push('', '## 參考資料', ...ctx.node.references.map(r => `- ${r}`));
  }
  if (ctx.dependencies.length > 0) {
    lines.push(
      '',
      '## 前置依賴',
      ...ctx.dependencies.map(d => `- ${d.shortCode} [${nodeStatusNames[d.status]}] ${d.title}`),
    );
  }
  if (resolvedMedia.length > 0) {
    lines.push(
      '',
      '## 附件與圖片（本機可直接讀取路徑）',
      ...resolvedMedia.map(m => `- ${m.name} (${m.mime}) → ${m.localPath}`),
    );
  }
  if (ctx.children.length > 0) {
    lines.push(
      '',
      '## 子節點',
      ...ctx.children
        .filter(c => c.lifecycle === 'active')
        .map(c => `- ${c.shortCode} [${nodeStatusNames[c.status]}] ${c.title}`),
    );
  }
  if (ctx.proposals.length > 0) {
    lines.push('', '## 提案紀錄（計畫 / 審閱 / 交付）');
    for (const p of ctx.proposals) {
      const latest = p.versions[p.versions.length - 1];
      if (!latest) continue;
      const summary = normalizeProposalDisplay(latest, p.title).singleLineSummary;
      lines.push(
        `- \`${p.id}\` [${proposalKindNames[p.kind]}] ${p.title} (v${latest.version} · ${proposalStateNames[latest.state]}) — ${summary}`,
      );
      if (latest.decision) lines.push(`  決議說明：${latest.decision}`);
    }
  }
  if (ctx.progress.length > 0) {
    lines.push('', '## 全部進展紀錄');
    for (const item of ctx.progress) {
      const resolved = item.kind === 'blocker' && item.resolvedAt ? ' [已解除]' : '';
      const superseded = item.supersededAt ? ` [已作廢：${item.supersedeReason ?? ''}]` : '';
      lines.push(
        `- \`${item.id}\` ${item.createdAt.slice(0, 10)} [${progressKindNames[item.kind]}${resolved}${superseded}] ${item.text}`,
      );
    }
  }
  const approvedPlans = ctx.proposals.filter(p => p.kind === 'plan' && p.versions.some(v => v.state === 'approved'));
  for (const plan of approvedPlans) {
    const v = [...plan.versions].reverse().find(item => item.state === 'approved');
    if (v?.content.trim()) lines.push('', `## 已核准計畫全文：${plan.title}（v${v.version}）`, v.content.trim());
  }
  process.stdout.write(`${lines.join('\n')}\n`);
}

/** Prints advisory lint warnings (long brief, swallowed backticks) to stderr; errors are enforced by the server. */
function printLintWarnings(kind: NodeKind | undefined, details: string, jsonMode: boolean): void {
  if (jsonMode || !kind) return;
  for (const warning of lintNodeDetails(kind, details).warnings) process.stderr.write(`提醒：${warning}\n`);
}

/** Handles `kn projects`, `login`, `logout`, `link`, `status`, `tree`, `inbox`, `backup` and `node *`. */
export async function runCoreCommand(
  cmd: string,
  parsed: ParsedArgs,
  client: KnClient,
  gitInfo: LocalGitInspection,
): Promise<boolean> {
  const jsonMode = hasFlag(parsed, 'json');

  if (cmd === 'login') {
    const url = parsed.positionals[1];
    const token = getFlag(parsed, 'token');
    if (!url || !token) throw new CliError(EXIT_ERROR, '用法：kn login <url> --token <token>');
    const probe = new KnClient({ url, token });
    const who = await probe.requestJson<{ member: { id: string; name: string; role: string } }>(
      'GET',
      '/api/auth/whoami',
    );
    saveConfig({ url, token });
    if (jsonMode) {
      process.stdout.write(`${JSON.stringify({ ok: true, url, member: who.member }, null, 2)}\n`);
    } else {
      process.stdout.write(`已登入 ${url}，成員：${who.member.name} (${who.member.role})\n`);
    }
    return true;
  }

  if (cmd === 'logout') {
    clearConfig();
    process.stdout.write(jsonMode ? '{"ok":true}\n' : '已清除本機登入設定。\n');
    return true;
  }

  if (cmd === 'projects') {
    const res = await client.requestJson<{ projects: { project: Project; rootNode: KumaNode }[] }>(
      'GET',
      '/api/projects',
    );
    if (jsonMode) {
      process.stdout.write(`${JSON.stringify(res, null, 2)}\n`);
      return true;
    }
    const lines = [`# KumaNode 專案清單（共 ${res.projects.length} 個）`];
    for (const { project, rootNode } of res.projects) {
      lines.push(
        `- \`${project.id}\` **${rootNode.title}** (${projectKindNames[project.kind]}) [${nodeStatusNames[rootNode.status]}] | Demo 埠 ${project.demoPort}${project.localPath ? ` | ${project.localPath}` : ''}`,
      );
    }
    process.stdout.write(`${lines.join('\n')}\n`);
    return true;
  }

  if (cmd === 'link') {
    if (!gitInfo.inRepo) throw new CliError(EXIT_ERROR, '目前目錄不在 Git 倉庫內，無法寫入 git config');
    const targetArg = parsed.positionals[1] ?? getFlag(parsed, 'project');
    const resolved = targetArg
      ? await client.resolveProject(targetArg, gitInfo)
      : await client.resolveProject(undefined, gitInfo);
    setLocalConfigProjectId(gitInfo.cwd, resolved.project.id);
    if (jsonMode) {
      process.stdout.write(
        `${JSON.stringify({ linked: true, projectId: resolved.project.id, title: resolved.rootNode.title }, null, 2)}\n`,
      );
    } else {
      process.stdout.write(`已將本倉庫綁定至專案「${resolved.rootNode.title}」(${resolved.project.id})。\n`);
    }
    return true;
  }

  if (cmd === 'backup') {
    const sub = parsed.positionals[1];
    if (sub !== 'now') throw new CliError(EXIT_ERROR, '用法：kn backup now [--dir <path>]');
    const res = await client.requestJson<{ backup: BackupStatus }>('POST', '/api/backup/now', {
      directory: getFlag(parsed, 'dir'),
    });
    if (jsonMode) {
      process.stdout.write(`${JSON.stringify(res, null, 2)}\n`);
    } else {
      process.stdout.write(`備份完成：${res.backup.lastBackupPath ?? ''}\n`);
    }
    return true;
  }

  if (cmd === 'status') {
    const { project, rootNode } = await client.resolveProject(getFlag(parsed, 'project'), gitInfo);
    const [{ nodes }, { items: inbox }, merged] = await Promise.all([
      client.requestJson<{ nodes: KumaNode[] }>('GET', `/api/projects/${project.id}/nodes`),
      client.requestJson<{ items: InboxItem[] }>('GET', `/api/inbox?projectId=${project.id}`),
      client.requestJson<MergedRulesPayload>('GET', `/api/projects/${project.id}/rules/merged`),
    ]);
    const rulesCheck = inspectLocalRules(resolve(gitInfo.toplevel ?? gitInfo.cwd), merged);
    const counts = { todo: 0, doing: 0, blocked: 0, review: 0, done: 0 };
    for (const n of nodes) counts[n.status]++;
    const readmeContent = merged.files.find(f => f.path === 'rules/project/README.md')?.content;
    const readmeGaps = checkProjectReadme(readmeContent);
    const gapsText = formatProjectReadmeGaps(readmeGaps);
    const readmeSize = measureProjectReadme(readmeContent);
    const sizeText = formatProjectReadmeSize(readmeSize);
    if (jsonMode) {
      process.stdout.write(
        `${JSON.stringify({ project, rootNode, counts, inboxCount: inbox.length, rules: { serverVersion: merged.version, ...rulesCheck, readmeGaps, readmeSize }, git: toClientGitContext(gitInfo) }, null, 2)}\n`,
      );
      return true;
    }
    const lines = [
      `# ${rootNode.title} (${project.id})`,
      `- 規範範本：${projectKindNames[project.kind]}`,
      `- 節點統計：共 ${nodes.length} 個（待辦 ${counts.todo} · 進行中 ${counts.doing} · 阻塞 ${counts.blocked} · 待確認 ${counts.review} · 已完成 ${counts.done}）`,
      `- 待處理互動（Inbox）：${inbox.length} 項`,
      `- 規範狀態：${
        rulesCheck.upToDate
          ? rulesCheck.localAheadCount > 0
            ? `已同步 (${merged.version}；另有 ${rulesCheck.localAheadCount} 個本機較新的專案規範檔待提交至整合分支後自動匯入)`
            : `已同步 (${merged.version})`
          : `${localRulesStateNames[rulesCheck.state]}（伺服器 ${merged.version}，待變更 ${rulesCheck.pendingCount} 檔），建議執行 kn rules ${rulesCheck.conflictCount > 0 ? 'diff' : 'apply'}`
      }`,
    ];
    if (gapsText) {
      lines.push(`- 專案規範完整度：${gapsText}（見通用規範 rules/common/project-memory.md；只提醒，不擋作業）`);
    }
    if (sizeText) {
      lines.push(`- 專案規範篇幅：${sizeText}（見通用規範 rules/common/project-memory.md；只提醒，不擋作業）`);
    }
    if (gitInfo.inRepo) {
      lines.push(`- 當前工作區：${gitInfo.branch ?? 'HEAD'} @ ${gitInfo.head?.slice(0, 7) ?? '-'} (${gitInfo.cwd})`);
    }
    process.stdout.write(`${lines.join('\n')}\n`);
    return true;
  }

  if (cmd === 'tree') {
    const { project, rootNode } = await client.resolveProject(getFlag(parsed, 'project'), gitInfo);
    const showAll = hasFlag(parsed, 'all');
    const res = await client.requestJson<{ nodes: KumaNode[] }>(
      'GET',
      `/api/projects/${project.id}/nodes${showAll ? '?all=1' : ''}`,
    );
    if (jsonMode) {
      process.stdout.write(`${JSON.stringify(res, null, 2)}\n`);
      return true;
    }
    const rootRef = getFlag(parsed, 'root');
    const startNode = rootRef
      ? res.nodes.find(n => n.id === rootRef || n.shortCode.toUpperCase() === rootRef.toUpperCase())
      : rootNode;
    if (!startNode) throw new CliError(EXIT_ERROR, `找不到起始節點：${rootRef}`);

    const childrenByParent = new Map<string | null, KumaNode[]>();
    for (const node of res.nodes) {
      const list = childrenByParent.get(node.parentId) ?? [];
      list.push(node);
      childrenByParent.set(node.parentId, list);
    }
    for (const list of childrenByParent.values()) list.sort(byPosition);

    const lines: string[] = [];
    const render = (node: KumaNode, depth: number) => {
      const indent = '  '.repeat(depth);
      const branches = node.gitRefs.filter(g => g.kind === 'branch').map(g => g.value);
      const branchTag = branches.length > 0 ? ` (${branches.slice(-2).join(', ')})` : '';
      const lifeTag = node.lifecycle !== 'active' ? ` [${node.lifecycle}]` : '';
      const kindTag = node.labels.length ? node.labels.join('、') : nodeKindNames[node.kind];
      lines.push(
        `${indent}- **${node.shortCode}** [${nodeStatusNames[node.status]}] ${node.title} 〔${kindTag}〕${branchTag}${lifeTag}`,
      );
      for (const child of childrenByParent.get(node.id) ?? []) render(child, depth + 1);
    };
    render(startNode, 0);
    process.stdout.write(`${lines.join('\n')}\n`);
    return true;
  }

  if (cmd === 'inbox') {
    const allProjects = hasFlag(parsed, 'all-projects');
    let query = '';
    if (!allProjects) {
      const { project } = await client.resolveProject(getFlag(parsed, 'project'), gitInfo);
      query = `?projectId=${project.id}`;
    }
    const res = await client.requestJson<{ items: InboxItem[] }>('GET', `/api/inbox${query}`);
    if (jsonMode) {
      process.stdout.write(`${JSON.stringify(res, null, 2)}\n`);
      return true;
    }
    if (res.items.length === 0) {
      process.stdout.write('目前沒有待處理互動項目。\n');
      return true;
    }
    const lines = [`# 待處理互動（共 ${res.items.length} 項）`];
    for (const item of res.items) {
      if (item.type === 'proposal') {
        lines.push(
          `- \`${item.id}\` [${proposalKindNames[item.proposalKind]} v${item.version}] ${item.projectTitle} / ${item.nodeShortCode} ${item.nodeTitle} — ${item.summary}`,
        );
      } else {
        lines.push(
          `- \`${item.id}\` [阻塞] ${item.projectTitle} / ${item.nodeShortCode} ${item.nodeTitle} — ${item.text}`,
        );
      }
    }
    process.stdout.write(`${lines.join('\n')}\n`);
    return true;
  }

  if (cmd === 'node') {
    const sub = parsed.positionals[1];

    if (sub === 'template') {
      const kind = parseKindFlag(getFlag(parsed, 'kind') ?? parsed.positionals[2]);
      if (!kind) throw new CliError(EXIT_ERROR, '用法：kn node template --kind project|group|task');
      process.stdout.write(formatNodeTemplate(kind));
      return true;
    }

    const { project } = await client.resolveProject(getFlag(parsed, 'project'), gitInfo);
    const git = toClientGitContext(gitInfo);

    if (sub === 'show') {
      const ref = parsed.positionals[2];
      if (!ref) throw new CliError(EXIT_ERROR, '用法：kn node show <ref> [--history]');
      const ctx = await client.requestJson<NodeContextResponse>(
        'GET',
        `/api/projects/${project.id}/nodes/${encodeURIComponent(ref)}`,
      );
      await printNodeContext(ctx, client, jsonMode, { history: hasFlag(parsed, 'history') });
      return true;
    }

    if (sub === 'start') {
      const ref = parsed.positionals[2];
      if (!ref)
        throw new CliError(EXIT_ERROR, '用法：kn node start <ref> [--client <name>] [--session <id>] [--resume <cmd>]');
      const ctx = await client.requestJson<NodeContextResponse>(
        'POST',
        `/api/projects/${project.id}/nodes/${encodeURIComponent(ref)}/start`,
        {
          client: getFlag(parsed, 'client') ?? 'cli',
          sessionRef: getFlag(parsed, 'session'),
          resumeHint: getFlag(parsed, 'resume'),
          author: getFlag(parsed, 'author'),
          git,
        },
      );
      await printNodeContext(ctx, client, jsonMode, { includeWorkflowHint: true });
      return true;
    }

    if (sub === 'create') {
      const title = getFlag(parsed, 'title');
      if (!title)
        throw new CliError(
          EXIT_ERROR,
          '用法：kn node create --title <標題> --kind group|task [--parent <ref>] --details-file <f> [--label <l>] [--executor <名稱>] [--dep <ref>] [--force]',
        );
      const details = readTextInput(getFlag(parsed, 'details'), getFlag(parsed, 'details-file')) ?? '';
      const kind = parseKindFlag(getFlag(parsed, 'kind')) ?? 'task';
      printLintWarnings(kind, details, jsonMode);
      const res = await client.requestJson<{ node: KumaNode }>('POST', `/api/projects/${project.id}/nodes`, {
        parentRef: getFlag(parsed, 'parent'),
        title,
        kind,
        labels: getFlags(parsed, 'label'),
        executor: getFlag(parsed, 'executor') ?? '',
        checkDetails: true,
        force: hasFlag(parsed, 'force'),
        details,
        status: getFlag(parsed, 'status'),
        references: getFlags(parsed, 'ref'),
        dependencies: getFlags(parsed, 'dep'),
        author: getFlag(parsed, 'author'),
        git,
      });
      if (jsonMode) {
        process.stdout.write(`${JSON.stringify(res, null, 2)}\n`);
      } else {
        process.stdout.write(
          `已建立${nodeKindNames[res.node.kind]}「${res.node.title}」（${res.node.shortCode}）。請執行 kn node show ${res.node.shortCode} 對照原文。\n`,
        );
      }
      return true;
    }

    if (sub === 'update') {
      const ref = parsed.positionals[2];
      if (!ref)
        throw new CliError(
          EXIT_ERROR,
          '用法：kn node update <ref> [--title] [--status] [--details-file <f>] [--dep <ref>]...（--dep - 清空前置依賴）',
        );
      const deps = getFlags(parsed, 'dep');
      // `--dep -` clears the prerequisite list, mirroring `--label -` / `--executor -`.
      const clearDeps = deps.includes('-');
      if (clearDeps && deps.some(d => d !== '-')) {
        throw new CliError(EXIT_ERROR, '--dep - 會清空前置依賴，不能和其他 --dep <ref> 一起使用');
      }
      const details = readTextInput(getFlag(parsed, 'details'), getFlag(parsed, 'details-file'));
      const refs = getFlags(parsed, 'ref');
      const labels = getFlags(parsed, 'label');
      const kind = parseKindFlag(getFlag(parsed, 'kind'));
      if (details !== undefined) printLintWarnings(kind, details, jsonMode);
      const res = await client.requestJson<{ node: KumaNode }>(
        'PATCH',
        `/api/projects/${project.id}/nodes/${encodeURIComponent(ref)}`,
        {
          ...(getFlag(parsed, 'title') !== undefined ? { title: getFlag(parsed, 'title') } : {}),
          ...(kind !== undefined ? { kind } : {}),
          ...(labels.length > 0 ? { labels: labels.filter(l => l !== '-') } : {}),
          // `--executor -` clears the field, mirroring `--label -`.
          ...(getFlag(parsed, 'executor') !== undefined
            ? { executor: getFlag(parsed, 'executor') === '-' ? '' : getFlag(parsed, 'executor') }
            : {}),
          checkDetails: true,
          force: hasFlag(parsed, 'force'),
          ...(getFlag(parsed, 'status') !== undefined ? { status: getFlag(parsed, 'status') } : {}),
          ...(details !== undefined ? { details } : {}),
          ...(refs.length > 0 ? { references: refs } : {}),
          ...(deps.length > 0 ? { dependencies: clearDeps ? [] : deps } : {}),
          author: getFlag(parsed, 'author'),
          git,
        },
      );
      if (jsonMode) {
        process.stdout.write(`${JSON.stringify(res, null, 2)}\n`);
      } else {
        process.stdout.write(
          `已更新節點 **${res.node.shortCode}** [${nodeStatusNames[res.node.status]}]「${res.node.title}」\n`,
        );
      }
      return true;
    }

    if (sub === 'move') {
      const ref = parsed.positionals[2];
      const parentRef = getFlag(parsed, 'parent');
      if (!ref || !parentRef)
        throw new CliError(EXIT_ERROR, '用法：kn node move <ref> --parent <ref> [--position <n>]');
      const posRaw = getFlag(parsed, 'position');
      const res = await client.requestJson<{ node: KumaNode }>(
        'POST',
        `/api/projects/${project.id}/nodes/${encodeURIComponent(ref)}/move`,
        {
          parentRef,
          ...(posRaw !== undefined ? { position: Number(posRaw) } : {}),
          author: getFlag(parsed, 'author'),
          git,
        },
      );
      process.stdout.write(
        jsonMode ? `${JSON.stringify(res, null, 2)}\n` : `已移動節點 ${res.node.shortCode} 至 ${parentRef} 底下。\n`,
      );
      return true;
    }

    if (sub === 'archive' || sub === 'restore') {
      const ref = parsed.positionals[2];
      if (!ref) throw new CliError(EXIT_ERROR, `用法：kn node ${sub} <ref>`);
      const res = await client.requestJson<{ node: KumaNode }>(
        'PATCH',
        `/api/projects/${project.id}/nodes/${encodeURIComponent(ref)}`,
        {
          lifecycle: sub === 'archive' ? 'archived' : 'active',
          author: getFlag(parsed, 'author'),
          git,
        },
      );
      process.stdout.write(
        jsonMode
          ? `${JSON.stringify(res, null, 2)}\n`
          : `節點 ${res.node.shortCode} 已${sub === 'archive' ? '封存' : '還原'}。\n`,
      );
      return true;
    }

    if (sub === 'link-git') {
      const ref = parsed.positionals[2];
      if (!ref)
        throw new CliError(
          EXIT_ERROR,
          '用法：kn node link-git <ref> --branch <b> | --commit <sha> | --worktree <path>',
        );
      const branch = getFlag(parsed, 'branch');
      const commit = getFlag(parsed, 'commit');
      const worktree = getFlag(parsed, 'worktree');
      const kind = branch ? 'branch' : commit ? 'commit' : worktree ? 'worktree' : null;
      const value = branch ?? commit ?? worktree;
      if (!kind || !value) throw new CliError(EXIT_ERROR, '請指定 --branch、--commit 或 --worktree');
      const res = await client.requestJson<{ node: KumaNode }>(
        'POST',
        `/api/projects/${project.id}/nodes/${encodeURIComponent(ref)}/link-git`,
        { kind, value, note: getFlag(parsed, 'note'), author: getFlag(parsed, 'author'), git },
      );
      process.stdout.write(
        jsonMode ? `${JSON.stringify(res, null, 2)}\n` : `已關聯 ${kind}「${value}」至 ${res.node.shortCode}。\n`,
      );
      return true;
    }

    throw new CliError(EXIT_ERROR, `未知的 node 子指令：${sub ?? ''}`);
  }

  return false;
}
