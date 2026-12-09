/**
 * @file Pure copy-text formatters for copying Agent start commands, full node context and proposal decision feedback.
 */
import type { KumaNode } from './domain/node.ts';
import { nodeStatusNames } from './domain/node.ts';
import type { NodeProgress, NodeProposal, ProposalVersion } from './domain/writeback.ts';
import { progressKindNames, proposalKindNames, proposalStateNames } from './domain/writeback.ts';
import { formatSelectionLines } from './proposal-choices.ts';
import { normalizeProposalDisplay } from './proposal-format.ts';

/**
 * Formats the concise CLI entrypoint copied from the web UI and pasted into any external Agent client.
 */
export function formatAgentStartCommand(
  node: Pick<KumaNode, 'shortCode' | 'title'> & Partial<Pick<KumaNode, 'kind' | 'executor'>>,
  projectTitle?: string,
): string {
  const project = projectTitle ? `專案「${projectTitle}」` : '本專案';
  const start = `kn node start ${node.shortCode}`;
  if (node.kind === 'project') {
    return [
      `請擔任${project}的管理者。`,
      `先執行以下指令，取得管理職責、各里程碑進度與待處理事項：`,
      start,
      `每一輪盤點用 kn review submit 回報；根節點不用交付結案。派工、改範圍、花錢前先問我。`,
    ].join('\n');
  }
  if (node.kind === 'group') {
    return [
      `請管理${project}的「${node.title}」（${node.shortCode}）：拆解、追蹤、整合底下的子節點。`,
      `先執行以下指令，取得目標、完成條件與子節點狀況：`,
      start,
      `平時用 kn review submit 或 kn progress add 回報；子節點全部完成後才用 kn deliver 送驗收。派工、改範圍前先問我。`,
    ].join('\n');
  }
  return [
    `請執行${project}的任務「${node.title}」（${node.shortCode}）${node.executor ? `，指定執行者：${node.executor}` : ''}。`,
    `先執行以下指令，取得任務書、上層目標與前置成果：`,
    start,
    `有需要我決定的事才用 kn plan submit --wait 送計畫，把問題列成可點選的選項一次問完；沒有就直接開工（判斷標準見開工簡報「你的角色」）。完成後依任務書的驗收自測，再照任務書的結束點送審（沒寫就用 kn deliver --wait）。`,
  ].join('\n');
}

/**
 * Formats a proposal decision into the exact Markdown block shared by `kn wait` and the web fallback copy button.
 */
export function formatProposalDecisionFeedback(
  proposal: Pick<NodeProposal, 'id' | 'kind' | 'title'>,
  version: ProposalVersion,
  nodeShortCode: string,
  deciderName?: string,
): string {
  const kindLabel = proposalKindNames[proposal.kind];
  const stateLabel = proposalStateNames[version.state];
  const lines = [
    `# ${version.state === 'withdrawn' ? '撤回紀錄' : '審批決議'}：${kindLabel}「${proposal.title}」（${nodeShortCode} · v${version.version}）`,
    `- 提案 ID：${proposal.id}`,
    `- 決議結果：**${stateLabel}**（${version.state}）`,
    ...(deciderName ? [`- 決議者：${deciderName}`] : []),
    ...(version.decidedAt ? [`- 決議時間：${version.decidedAt}`] : []),
  ];
  const picks = formatSelectionLines(version);
  if (picks.length > 0) {
    lines.push('', '## 使用者點選的選項', ...picks);
  } else if (version.choices?.length) {
    lines.push('', '## 使用者點選的選項', '- （未點選）');
  }
  if (version.decision.trim()) {
    lines.push('', '## 決議說明', version.decision.trim());
  }
  lines.push('', '## 建議下一步');
  if (version.state === 'approved') {
    if (proposal.kind === 'delivery') {
      lines.push(
        '- 交付已驗收通過，節點已完成。接著做完「任務收尾」（通用規範 `rules/common/project-memory.md`，加上專案規範的專案指令）：',
        '  1. 程式任務：合併整合分支、推送，並從整合分支發佈 Demo（`kn demo publish <產物目錄> --node <根節點> --label "main <提交>"`）；有衝突或測試失敗就停下回報。',
        '  2. 這次新增或搬動了模組、資料表或素材目錄時，確認已更新專案規範「專案地圖」與工程 README 的目錄。',
        `  3. 寫狀態紀錄：做出了什麼、檔案位置、用法、沒測到的部分、整合分支提交與 Demo 代號（\`kn progress add ${nodeShortCode} --kind status --file <f>\`）。`,
        '  4. 計畫或審閱中使用者選定、但還沒寫成決議的內容，寫成完整句子的決議；影響全專案的，回報給主管理會話寫進「已定的關鍵決定」。',
        '  5. 刪除任務 worktree 與任務分支。',
      );
    } else {
      lines.push(
        '- 審批已通過，請繼續執行後續實作並於關鍵節點回報進展或提交交付。',
        `- 這份${kindLabel}裡使用者點選的選項、決議說明或留言裡的決定，先寫成完整句子的決議，不要只寫代號（\`kn progress add ${nodeShortCode} --kind decision --file <f>\`）。`,
      );
    }
  } else if (version.state === 'changes') {
    lines.push(
      `- 請依上述決議說明與留言進行調整，完成後執行以下命令追加新版本重交：`,
      `  kn ${proposal.kind === 'delivery' ? 'deliver' : `${proposal.kind} submit`} ${nodeShortCode} --proposal ${proposal.id} --summary "<本次修訂摘要>" --file <內容檔.md> --wait`,
    );
  } else if (version.state === 'rejected') {
    lines.push('- 提案已退回，請重新確認方向並視需要提交新的計畫或與使用者討論。');
  } else if (version.state === 'withdrawn') {
    lines.push('- 提案已由提交者撤回；需要時請不帶 --proposal 重新提交。');
  } else {
    lines.push(`- 仍在等待決議，請再次執行：kn wait ${proposal.id}`);
  }
  return lines.join('\n');
}

/**
 * Formats a self-contained Markdown snapshot of a node (suitable for pasting into any agent or chat client).
 */
export function formatFullNodeSnapshot(input: {
  projectTitle: string;
  node: KumaNode;
  ancestors: Pick<KumaNode, 'shortCode' | 'title'>[];
  children: Pick<KumaNode, 'shortCode' | 'title' | 'status'>[];
  proposals: NodeProposal[];
  progress: NodeProgress[];
  resolveAssetPath?: (storagePath: string) => string;
}): string {
  const { projectTitle, node, ancestors, children, proposals, progress, resolveAssetPath } = input;
  const breadcrumb = [...ancestors.map(a => a.title), node.title].join(' / ');
  const lines = [
    `# ${node.title}（${node.shortCode}）`,
    `- 專案：${projectTitle}`,
    `- 路徑：${breadcrumb}`,
    `- 狀態：${nodeStatusNames[node.status]} (${node.status})`,
    `- 啟動指令：\`kn node start ${node.shortCode}\``,
  ];

  if (node.details.trim()) {
    lines.push('', '## 說明', node.details.trim());
  }
  if (node.references.length > 0) {
    lines.push('', '## 參考資料', ...node.references.map(ref => `- ${ref}`));
  }
  const allMedia = [...node.images, ...node.attachments];
  if (allMedia.length > 0) {
    lines.push('', '## 附件與圖片');
    for (const file of allMedia) {
      const target = resolveAssetPath ? resolveAssetPath(file.storagePath) : `由 kn node show ${node.shortCode} 取得`;
      lines.push(`- ${file.name} (${file.mime}) → ${target}`);
    }
  }
  if (children.length > 0) {
    lines.push(
      '',
      '## 子節點',
      ...children.map(child => `- ${child.shortCode} [${nodeStatusNames[child.status]}] ${child.title}`),
    );
  }
  if (proposals.length > 0) {
    lines.push('', '## 提案紀錄（計畫 / 審閱 / 交付）');
    for (const proposal of proposals) {
      const latest = proposal.versions[proposal.versions.length - 1];
      if (!latest) continue;
      const summary = normalizeProposalDisplay(latest, proposal.title).singleLineSummary;
      lines.push(
        `- [${proposalKindNames[proposal.kind]}] ${proposal.title} (v${latest.version} · ${proposalStateNames[latest.state]}) — ${summary}`,
      );
    }
  }
  if (progress.length > 0) {
    lines.push('', '## 近期關鍵進展');
    for (const item of progress.filter(p => !p.supersededAt).slice(-8)) {
      const resolved = item.kind === 'blocker' && item.resolvedAt ? ' [已解除]' : '';
      lines.push(`- [${progressKindNames[item.kind]}${resolved}] ${item.text}`);
    }
  }
  return lines.join('\n');
}
