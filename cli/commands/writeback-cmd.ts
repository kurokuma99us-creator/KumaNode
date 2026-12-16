/**
 * @file Agent write-back CLI commands: `plan submit`, `review submit`, `deliver`, `wait`, `progress add` and `progress resolve`.
 */
import { existsSync, readFileSync } from 'node:fs';
import { relative, resolve } from 'node:path';
import type { KumaNode, NodeAttachment } from '../../shared/domain/node.ts';
import type {
  DeliveryArtifact,
  NodeProgress,
  NodeProposal,
  ProposalDocument,
  ProposalKind,
  ProposalVersion,
} from '../../shared/domain/writeback.ts';
import { proposalKindNames } from '../../shared/domain/writeback.ts';
import { buildChoiceFromOptions, parseChoicesMarkdown } from '../../shared/proposal-choices.ts';
import {
  buildDeliveryTemplate,
  extractAcceptanceItems,
  normalizeProposalSubmission,
  PROPOSAL_TEMPLATES,
} from '../../shared/proposal-format.ts';
import { getFlag, getFlags, hasFlag, type ParsedArgs, readTextInput } from '../args.ts';
import type { KnClient } from '../client.ts';
import { CliError, EXIT_ERROR, EXIT_UNREACHABLE, EXIT_WAIT_TIMEOUT } from '../config.ts';
import { hashObjectReadOnly, isWorkingTreeDirty, type LocalGitInspection, toClientGitContext } from '../git-env.ts';

function parseArtifactArg(raw: string): DeliveryArtifact {
  const colon = raw.indexOf(':');
  if (colon <= 0) {
    return { label: raw.trim(), path: raw.trim(), kind: 'file' };
  }
  const label = raw.slice(0, colon).trim();
  const path = raw.slice(colon + 1).trim();
  return { label: label || path, path: path || label, kind: 'file' };
}

function loadDocSnapshots(docPaths: string[], gitInfo: LocalGitInspection): ProposalDocument[] {
  const root = gitInfo.toplevel ?? gitInfo.cwd;
  return docPaths.map(raw => {
    const abs = resolve(gitInfo.cwd, raw);
    if (!existsSync(abs)) {
      throw new CliError(EXIT_ERROR, `找不到關聯文件：${raw}`);
    }
    const content = readFileSync(abs, 'utf8');
    const relPath = relative(root, abs).replace(/\\/g, '/');
    const blob = gitInfo.inRepo ? hashObjectReadOnly(gitInfo.cwd, abs) : undefined;
    return {
      path: relPath || raw,
      ...(gitInfo.head ? { commit: gitInfo.head } : {}),
      ...(blob ? { blob } : {}),
      content,
    };
  });
}

type WaitOutcome = { decided: boolean; proposal: NodeProposal; version: ProposalVersion; feedback: string };

/**
 * Seconds per server long-poll round. Node's built-in fetch drops a response that sends no headers within 300 s,
 * so a long `--timeout` is split into shorter rounds. Overridable for tests via `KN_WAIT_ROUND_SEC`.
 */
function waitRoundSec(): number {
  const raw = Number(process.env.KN_WAIT_ROUND_SEC);
  return Number.isFinite(raw) && raw > 0 ? raw : 240;
}

/** Consecutive network failures tolerated (e.g. a server restart) before `kn wait` gives up. */
const WAIT_MAX_NETWORK_RETRIES = 5;

async function waitForProposal(
  client: KnClient,
  proposalId: string,
  timeoutSec: number,
  version: number | undefined,
  jsonMode: boolean,
): Promise<void> {
  const deadline = Date.now() + Math.max(0, timeoutSec) * 1000;
  const round = waitRoundSec();
  let failures = 0;
  let res: WaitOutcome | undefined;
  for (;;) {
    const remaining = Math.max(0, (deadline - Date.now()) / 1000);
    const params = new URLSearchParams({ timeout: String(Math.min(remaining, round)) });
    if (version !== undefined) params.set('version', String(version));
    try {
      res = await client.requestJson<WaitOutcome>(
        'GET',
        `/api/proposals/${proposalId}/wait?${params.toString()}`,
        undefined,
        {
          timeoutMs: (Math.min(remaining, round) + 15) * 1000,
        },
      );
      failures = 0;
    } catch (err) {
      if (!(err instanceof CliError) || err.exitCode !== EXIT_UNREACHABLE) throw err;
      failures++;
      if (failures > WAIT_MAX_NETWORK_RETRIES || Date.now() >= deadline) throw err;
      await new Promise(r => setTimeout(r, Math.min(5000, 1000 * failures)));
      continue;
    }
    if (res.decided || Date.now() >= deadline) break;
  }

  if (jsonMode) {
    process.stdout.write(`${JSON.stringify(res, null, 2)}
`);
  } else if (res.decided) {
    process.stdout.write(`${res.feedback}
`);
  } else {
    process.stdout.write(`仍在等待決議，請再次執行：kn wait ${proposalId}
`);
  }
  if (!res.decided) {
    throw new CliError(EXIT_WAIT_TIMEOUT, `仍在等待決議，請再次執行：kn wait ${proposalId}`);
  }
}

/** Handles `plan submit`, `review submit`, `deliver`, `wait` and `progress add|resolve`. */
export async function runWritebackCommand(
  cmd: string,
  parsed: ParsedArgs,
  client: KnClient,
  gitInfo: LocalGitInspection,
): Promise<boolean> {
  const jsonMode = hasFlag(parsed, 'json');

  if (cmd === 'wait') {
    const proposalId = parsed.positionals[1];
    if (!proposalId) throw new CliError(EXIT_ERROR, '用法：kn wait <proposalId> [--timeout <秒>]');
    const timeoutRaw = Number(getFlag(parsed, 'timeout') ?? '90');
    const timeoutSec = Number.isFinite(timeoutRaw) && timeoutRaw > 0 ? timeoutRaw : 90;
    const versionRaw = getFlag(parsed, 'version');
    await waitForProposal(client, proposalId, timeoutSec, versionRaw ? Number(versionRaw) : undefined, jsonMode);
    return true;
  }

  if (cmd === 'proposal') {
    const sub = parsed.positionals[1];
    const proposalId = parsed.positionals[2];
    if (sub !== 'withdraw' || !proposalId) {
      throw new CliError(EXIT_ERROR, '用法：kn proposal withdraw <proposalId> [--reason "<原因>"]');
    }
    const res = await client.requestJson<{ proposal: NodeProposal; version: ProposalVersion; feedback: string }>(
      'POST',
      `/api/proposals/${encodeURIComponent(proposalId)}/withdraw`,
      { reason: getFlag(parsed, 'reason') ?? '', author: getFlag(parsed, 'author') },
    );
    process.stdout.write(
      jsonMode
        ? `${JSON.stringify(res, null, 2)}\n`
        : `已撤回${proposalKindNames[res.proposal.kind]}「${res.proposal.title}」v${res.version.version}。\n`,
    );
    return true;
  }

  if (cmd === 'progress') {
    const sub = parsed.positionals[1];
    if (sub === 'supersede') {
      const progressId = parsed.positionals[2];
      const reason = getFlag(parsed, 'reason');
      if (!progressId || !reason?.trim()) {
        throw new CliError(EXIT_ERROR, '用法：kn progress supersede <progressId> --reason "<作廢原因>"');
      }
      const res = await client.requestJson<{ progress: NodeProgress }>(
        'POST',
        `/api/progress/${encodeURIComponent(progressId)}/supersede`,
        { reason, author: getFlag(parsed, 'author') },
      );
      process.stdout.write(
        jsonMode ? `${JSON.stringify(res, null, 2)}\n` : `已將紀錄 \`${res.progress.id}\` 標為作廢。\n`,
      );
      return true;
    }
    if (sub === 'resolve') {
      const progressId = parsed.positionals[2];
      if (!progressId) throw new CliError(EXIT_ERROR, '用法：kn progress resolve <progressId>');
      const res = await client.requestJson<{ progress: NodeProgress }>(
        'POST',
        `/api/progress/${encodeURIComponent(progressId)}/resolve`,
        { author: getFlag(parsed, 'author') },
      );
      process.stdout.write(
        jsonMode ? `${JSON.stringify(res, null, 2)}\n` : `已解除阻塞項目 \`${res.progress.id}\`。\n`,
      );
      return true;
    }

    if (sub === 'add') {
      const ref = parsed.positionals[2];
      if (!ref)
        throw new CliError(
          EXIT_ERROR,
          '用法：kn progress add <ref> [<文字> | --file <path|->] [--kind progress|status|blocker|decision|handoff]',
        );
      const inlineText = parsed.positionals.slice(3).join(' ').trim() || getFlag(parsed, 'text');
      const text = readTextInput(inlineText || undefined, getFlag(parsed, 'file'));
      if (!text?.trim()) throw new CliError(EXIT_ERROR, '進展內容不可為空，請提供文字或 --file <path|->');
      const { project } = await client.resolveProject(getFlag(parsed, 'project'), gitInfo);
      const res = await client.requestJson<{ progress: NodeProgress }>(
        'POST',
        `/api/projects/${project.id}/nodes/${encodeURIComponent(ref)}/progress`,
        {
          kind: getFlag(parsed, 'kind') ?? 'progress',
          text,
          commit: getFlag(parsed, 'commit') ?? gitInfo.head,
          author: getFlag(parsed, 'author'),
          byAgent: true,
          git: toClientGitContext(gitInfo),
        },
      );
      process.stdout.write(
        jsonMode ? `${JSON.stringify(res, null, 2)}\n` : `已新增 ${res.progress.kind} 紀錄 \`${res.progress.id}\`。\n`,
      );
      return true;
    }
    throw new CliError(EXIT_ERROR, '請指定子指令：kn progress add、kn progress resolve 或 kn progress supersede');
  }

  let proposalKind: ProposalKind | null = null;
  let ref: string | undefined;
  if (cmd === 'plan' || cmd === 'review') {
    const sub = parsed.positionals[1];
    if (sub === 'template') {
      process.stdout.write(PROPOSAL_TEMPLATES[cmd]);
      return true;
    }
    if (sub !== 'submit') {
      throw new CliError(
        EXIT_ERROR,
        `用法：kn ${cmd} submit <ref> --summary "<一句話摘要>" --file <${cmd}.md> [--wait]\n提示：執行 kn ${cmd} template 取得範本，或 kn ${cmd} --help 檢視完整欄位分工。`,
      );
    }
    proposalKind = cmd;
    ref = parsed.positionals[2];
  } else if (cmd === 'deliver') {
    if (parsed.positionals[1] === 'template') {
      const templateRef = parsed.positionals[2];
      if (!templateRef) {
        process.stdout.write(PROPOSAL_TEMPLATES.delivery);
        return true;
      }
      // With a node ref, expand that node's 「驗收」 items under 「驗收對照」 (needs the server; plain form stays offline).
      const { project } = await client.resolveProject(getFlag(parsed, 'project'), gitInfo);
      const ctx = await client.requestJson<{ node: KumaNode }>(
        'GET',
        `/api/projects/${project.id}/nodes/${encodeURIComponent(templateRef)}`,
      );
      const items = extractAcceptanceItems(ctx.node.details);
      if (items.length === 0) {
        process.stderr.write(
          `「${ctx.node.title}」的任務書沒有「驗收」清單項目，已輸出不含驗收項目的靜態範本；請自行逐條填寫「驗收對照」。\n`,
        );
      }
      process.stdout.write(buildDeliveryTemplate(items));
      return true;
    }
    proposalKind = 'delivery';
    ref = parsed.positionals[1];
  }

  if (proposalKind) {
    const cmdLabel = cmd === 'deliver' ? 'deliver' : `${cmd} submit`;
    const helpCmd = cmd === 'deliver' ? 'deliver' : cmd;
    if (!ref) {
      throw new CliError(
        EXIT_ERROR,
        `缺少節點編號：kn ${cmdLabel} <ref> --summary "<一句話摘要>" --file <md>（可執行 kn ${helpCmd} --help）`,
      );
    }
    const rawSummary = readTextInput(getFlag(parsed, 'summary'), getFlag(parsed, 'summary-file')) ?? '';
    const rawContent = readTextInput(getFlag(parsed, 'content'), getFlag(parsed, 'file')) ?? '';
    if (!rawSummary.trim() && !rawContent.trim()) {
      throw new CliError(
        EXIT_ERROR,
        `請提供 --summary "<一句話摘要>" 與 --file <md>（至少擇一；建議執行 kn ${helpCmd} template 取得標準結構範本）。`,
      );
    }

    const normalized = normalizeProposalSubmission({
      title: getFlag(parsed, 'title'),
      summary: rawSummary,
      content: rawContent,
    });
    if (normalized.promotedFromSummary && !jsonMode) {
      process.stderr.write(
        `提示：偵測到摘要包含多行 Markdown，已自動整理至內文並擷取精簡摘要；下次請改用 --summary "<一句話摘要>" --file <md>（可用 kn ${helpCmd} template 取得格式範本）。\n`,
      );
    }

    const summary = normalized.summary;
    const content = normalized.content;
    const evidence = readTextInput(getFlag(parsed, 'evidence'), getFlag(parsed, 'evidence-file')) ?? '';
    const verification = readTextInput(getFlag(parsed, 'verification'), getFlag(parsed, 'verification-file'));

    const { project } = await client.resolveProject(getFlag(parsed, 'project'), gitInfo);
    const documents = loadDocSnapshots(getFlags(parsed, 'doc'), gitInfo);
    const candidate = getFlag(parsed, 'candidate') ?? null;

    const choicesText = readTextInput(undefined, getFlag(parsed, 'choices-file'));
    const choices = choicesText
      ? parseChoicesMarkdown(choicesText)
      : buildChoiceFromOptions(getFlags(parsed, 'option'), getFlag(parsed, 'choice-title'), hasFlag(parsed, 'multi'));
    if (choicesText !== undefined && choices.length === 0) {
      throw new CliError(
        EXIT_ERROR,
        '--choices-file 裡沒有選擇題：每題用「## 題目」開頭，選項用「- A：說明」列在下面。',
      );
    }
    for (const choice of choices) {
      if (choice.options.length < 2) {
        throw new CliError(EXIT_ERROR, `選擇題「${choice.title}」至少要有 2 個選項。`);
      }
    }
    const optionIds = new Set(choices.flatMap(c => c.options.map(o => o.id)));

    const uploadedAttachments: NodeAttachment[] = [];
    for (const filePath of getFlags(parsed, 'attach')) {
      uploadedAttachments.push(await client.uploadProjectAsset(project.id, filePath, candidate ?? undefined));
    }
    for (const raw of getFlags(parsed, 'option-attach')) {
      const eq = raw.indexOf('=');
      const optionId = eq > 0 ? raw.slice(0, eq).trim().toUpperCase() : '';
      const filePath = eq > 0 ? raw.slice(eq + 1).trim() : '';
      if (!optionId || !filePath) {
        throw new CliError(EXIT_ERROR, `--option-attach 格式為 <選項代號>=<檔案>，收到：${raw}`);
      }
      if (!optionIds.has(optionId)) {
        throw new CliError(
          EXIT_ERROR,
          `--option-attach 的選項代號 ${optionId} 不在選項裡（${[...optionIds].join('、') || '沒有選項'}）`,
        );
      }
      uploadedAttachments.push(await client.uploadProjectAsset(project.id, filePath, optionId));
    }

    const artifacts = getFlags(parsed, 'artifact').map(parseArtifactArg);
    const dirty = hasFlag(parsed, 'dirty') || (gitInfo.inRepo ? isWorkingTreeDirty(gitInfo.cwd) : false);

    const submitted = await client.requestJson<{ proposal: NodeProposal; version: ProposalVersion }>(
      'POST',
      `/api/projects/${project.id}/nodes/${encodeURIComponent(ref)}/proposals`,
      {
        kind: proposalKind,
        proposalId: getFlag(parsed, 'proposal'),
        title: getFlag(parsed, 'title'),
        summary,
        content,
        evidence,
        commit: getFlag(parsed, 'commit') ?? gitInfo.head ?? '',
        dirty,
        candidate,
        ...(choices.length > 0 ? { choices } : {}),
        documents,
        attachments: uploadedAttachments,
        ...(artifacts.length > 0 ? { artifacts } : {}),
        ...(verification ? { verification } : {}),
        ...(getFlag(parsed, 'demo') ? { demoPublishId: getFlag(parsed, 'demo') } : {}),
        author: getFlag(parsed, 'author'),
        byAgent: true,
        git: toClientGitContext(gitInfo),
      },
    );

    if (hasFlag(parsed, 'wait')) {
      const timeoutRaw = Number(getFlag(parsed, 'timeout') ?? '90');
      const timeoutSec = Number.isFinite(timeoutRaw) && timeoutRaw > 0 ? timeoutRaw : 90;
      await waitForProposal(client, submitted.proposal.id, timeoutSec, submitted.version.version, jsonMode);
      return true;
    }

    if (jsonMode) {
      process.stdout.write(`${JSON.stringify(submitted, null, 2)}\n`);
    } else {
      process.stdout.write(
        `已提交${proposalKindNames[proposalKind]}「${submitted.proposal.title}」v${submitted.version.version}（提案 ID：\`${submitted.proposal.id}\`）。\n`,
      );
    }
    return true;
  }

  return false;
}
